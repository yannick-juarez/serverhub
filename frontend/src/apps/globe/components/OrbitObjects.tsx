import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Entity, useCesium } from "resium";
import {
  BoundingSphere, Cartesian2, Cartesian3, Color, ColorGeometryInstanceAttribute, ComponentDatatype, Geometry, GeometryAttribute,
  GeometryAttributes, GeometryInstance, Intersect, LabelCollection, Material, Matrix3, Matrix4, NearFarScalar, PerInstanceColorAppearance, PointPrimitiveCollection,
  PolylineCollection, Entity as CesiumEntity, Primitive, PrimitiveCollection, PrimitiveType, SceneMode, ScreenSpaceEventHandler, ScreenSpaceEventType, type PointPrimitive, type Label,
  type Viewer,
} from "cesium";
import { gstime } from "satellite.js";
import type { OrbitRow } from "../../../api/graphs";
import { behindEarth, inertialPath, ORBIT_PATH_LIMITS, orbitColor, orbitPath, pickNearest, positionAt, type OrbitFrame, type OrbitPathMode } from "../orbits";

export type OrbitItem = { id: string; row: OrbitRow };
/** A tracked object: its point, label and model are the page's entity, on the same clock as the camera; only its orbit is drawn here. */
export type TrackedOrbit = OrbitItem & { showPath: boolean };

/** Above this many objects, names are not drawn (a label per object would swamp the view and the GPU). */
const LABEL_LIMIT = 300;
/** While the timeline is dragged, positions are recomputed at most this often. */
const PROPAGATE_DELAY_MS = 60;
const LABEL_BACKGROUND = Color.fromCssColorString("rgba(0,0,0,0.65)");
const LABEL_OFFSET = new Cartesian2(10, -12);
/** Points shrink with distance so a full catalogue stays readable from far away. */
const POINT_SCALE = new NearFarScalar(1.5e6, 1.6, 4e7, 0.7);

const colorCache = new Map<string, Color>();
function cesiumColor(css: string): Color {
  let color = colorCache.get(css);
  if (!color) {
    try { color = Color.fromCssColorString(css) ?? Color.LIGHTGRAY; } catch { color = Color.LIGHTGRAY; }
    colorCache.set(css, color);
  }
  return color;
}
const toCartesian = (point: { x: number; y: number; z: number }) => new Cartesian3(point.x, point.y, point.z);
/** Orbit lines are opaque: translucent polylines are not drawn on this globe. Others' orbits are dimmed instead. */
const dimmed = (color: Color, amount: number) => Color.lerp(color, Color.BLACK, amount, new Color());
/** Paths are recomputed when the timeline moves by this much, not at every tick (an orbit barely changes in minutes). */
const PATH_STEP_MS = 5 * 60_000;
/** While the timeline plays, the nearest orbits are chosen again at most this often. */
const PICK_DELAY_MS = 2000;
/** … and redrawn only when this share of them changed. */
const PICK_CHANGE = 0.1;
const NO_IDS: ReadonlySet<string> = new Set();

/**
 * Orbits as one-pixel lines, grouped by colour in a single primitive. A PolylineCollection rebuilds every vertex when its
 * matrix changes, which absolute orbits do at every frame (they turn with the Earth); here only a uniform changes.
 */
function pathsPrimitive(lines: { positions: Cartesian3[]; color: Color }[]): Primitive {
  const byColor = new Map<string, { color: Color; lines: Cartesian3[][] }>();
  for (const { positions, color } of lines) {
    const key = color.toCssColorString();
    const group = byColor.get(key);
    if (group) group.lines.push(positions); else byColor.set(key, { color, lines: [positions] });
  }
  const geometryInstances = [...byColor.values()].map((group) => {
    const count = group.lines.reduce((sum, line) => sum + line.length, 0);
    const values = new Float64Array(count * 3);
    const indices = new Uint32Array((count - group.lines.length) * 2);
    let vertex = 0, index = 0;
    for (const line of group.lines) line.forEach((point, position) => {
      Cartesian3.pack(point, values as unknown as number[], vertex * 3);
      if (position > 0) { indices[index++] = vertex - 1; indices[index++] = vertex; }
      vertex++;
    });
    const attributes = new GeometryAttributes();
    attributes.position = new GeometryAttribute({ componentDatatype: ComponentDatatype.DOUBLE, componentsPerAttribute: 3, values });
    return new GeometryInstance({
      geometry: new Geometry({ attributes, indices, primitiveType: PrimitiveType.LINES, boundingSphere: BoundingSphere.fromVertices(values as unknown as number[]) }),
      attributes: { color: ColorGeometryInstanceAttribute.fromColor(group.color) },
    });
  });
  return new Primitive({
    geometryInstances, asynchronous: false, allowPicking: false,
    appearance: new PerInstanceColorAppearance({ flat: true, translucent: false }),
  });
}

/** How close to the centre of the view each object is; those off screen or behind the Earth are left out. */
function closenessInView(viewer: Viewer, entries: Iterable<[string, { point: PointPrimitive }]>) {
  const { camera, scene } = viewer;
  const flat = scene.mode !== SceneMode.SCENE3D;
  const canvas = scene.canvas;
  const centre = flat ? undefined : camera.pickEllipsoid(new Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2));
  // The Earth is not at the centre of the screen: the ground under the camera.
  const focus = Cartesian3.normalize(centre ?? Cartesian3.fromRadians(camera.positionCartographic.longitude, camera.positionCartographic.latitude), new Cartesian3());
  const volume = camera.frustum.computeCullingVolume(camera.positionWC, camera.directionWC, camera.upWC);
  const sphere = new BoundingSphere();
  const result: { id: string; closeness: number }[] = [];
  for (const [id, { point }] of entries) {
    if (!point.show) continue;
    const { position } = point;
    if (!flat) {
      if (behindEarth(camera.positionWC, position)) continue;
      sphere.center = position;
      if (volume.computeVisibility(sphere) === Intersect.OUTSIDE) continue;
    }
    result.push({ id, closeness: Cartesian3.dot(position, focus) / Cartesian3.magnitude(position) });
  }
  return result;
}
/** Inertial (ECI) to Earth-fixed at a sidereal angle: what turns an absolute orbit with the Earth. */
const earthRotation = (gmst: number, result: Matrix4) => Matrix4.fromRotation(Matrix3.fromRotationZ(-gmst), result);

/**
 * Objects in orbit as GPU points (one collection, so tens of thousands stay smooth), propagated with SGP4 at the
 * timeline's date. Kept apart from location points: no gathering, no heat map, which assume fixed ground positions.
 */
export default memo(function OrbitObjects({ items, tracked, date, selectedId, showLabels, pathMode, pathLimit, frame, onSelect }: {
  items: OrbitItem[];
  /** May hold objects the filters leave out of `items`. */
  tracked: TrackedOrbit[];
  date: Date;
  selectedId: string | null;
  showLabels: boolean;
  /** none: no orbit; active: the selected object's; all: every object shown (past pathLimit, the nearest in view). */
  pathMode: OrbitPathMode;
  pathLimit: number;
  /** relative: Earth-fixed tracks; absolute: closed ellipses in the inertial frame, turned with the Earth at each date. */
  frame: OrbitFrame;
  onSelect: (id: string | null) => void;
}) {
  const { viewer } = useCesium();
  const points = useRef<PointPrimitiveCollection | null>(null);
  const paths = useRef<PrimitiveCollection | null>(null);
  const selectedPath = useRef<PolylineCollection | null>(null);
  const labels = useRef<LabelCollection | null>(null);
  const byId = useRef(new Map<string, { point: PointPrimitive; label?: Label; row: OrbitRow }>());
  const trackedIds = useMemo(() => new Set(tracked.map(({ id }) => id)), [tracked]);
  const select = useRef(onSelect);
  select.current = onSelect;

  // Collections live as long as the component, on the viewer's scene.
  useEffect(() => {
    if (!viewer) return;
    const pointCollection = new PointPrimitiveCollection();
    const labelCollection = new LabelCollection();
    const pathCollection = new PrimitiveCollection();
    const selectedCollection = new PolylineCollection();
    viewer.scene.primitives.add(pathCollection);
    viewer.scene.primitives.add(selectedCollection);
    viewer.scene.primitives.add(pointCollection);
    viewer.scene.primitives.add(labelCollection);
    points.current = pointCollection;
    labels.current = labelCollection;
    paths.current = pathCollection;
    selectedPath.current = selectedCollection;
    const registry = byId.current;
    // A primitive may only be turned in 3D: hidden from the moment the view flattens until Earth-fixed orbits replace it.
    const stopGuard = viewer.scene.preUpdate.addEventListener(() => {
      const first = pathCollection.length ? pathCollection.get(0) as Primitive : null;
      pathCollection.show = !first || viewer.scene.mode === SceneMode.SCENE3D || Matrix4.equals(first.modelMatrix, Matrix4.IDENTITY);
    });
    const handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((event: ScreenSpaceEventHandler.PositionedEvent) => {
      const picked = viewer.scene.pick(event.position) as { collection?: unknown; id?: unknown } | undefined;
      if (picked?.collection === pointCollection && typeof picked.id === "string") select.current(picked.id);
      else if (picked?.id instanceof CesiumEntity && picked.id.id.startsWith("orbit:")) select.current(picked.id.id.slice("orbit:".length));
    }, ScreenSpaceEventType.LEFT_CLICK);
    return () => {
      handler.destroy();
      stopGuard();
      registry.clear();
      points.current = null;
      labels.current = null;
      paths.current = null;
      selectedPath.current = null;
      if (!viewer.isDestroyed()) {
        viewer.scene.primitives.remove(pointCollection);
        viewer.scene.primitives.remove(labelCollection);
        viewer.scene.primitives.remove(pathCollection);
        viewer.scene.primitives.remove(selectedCollection);
      }
    };
  }, [viewer]);

  // The set of objects (or their look) changed: rebuild the points, then place them.
  const withLabels = showLabels && items.length <= LABEL_LIMIT;
  useEffect(() => {
    const pointCollection = points.current;
    const labelCollection = labels.current;
    if (!pointCollection || !labelCollection) return;
    pointCollection.removeAll();
    labelCollection.removeAll();
    byId.current.clear();
    for (const { id, row } of items) {
      if (trackedIds.has(id)) continue;
      const color = cesiumColor(orbitColor(row));
      const point = pointCollection.add({
        id, show: false, pixelSize: id === selectedId ? 9 : 5, color,
        outlineColor: id === selectedId ? Color.WHITE : Color.BLACK.withAlpha(0.6), outlineWidth: id === selectedId ? 2 : 1,
        scaleByDistance: POINT_SCALE,
      });
      const label = withLabels ? labelCollection.add({
        show: false, position: Cartesian3.ZERO, text: row.name, font: "11px sans-serif", fillColor: color, showBackground: true,
        backgroundColor: LABEL_BACKGROUND, pixelOffset: LABEL_OFFSET,
      }) : undefined;
      byId.current.set(id, { point, label, row });
    }
  }, [items, trackedIds, selectedId, withLabels]);

  // More objects than orbits drawn: those nearest to the centre of the view get theirs, the other points are dimmed.
  const over = pathMode === "all" && items.length > pathLimit;
  const [picked, setPicked] = useState<ReadonlySet<string>>(NO_IDS);
  const pick = useRef({ needed: true, at: 0, ids: NO_IDS });
  const pickPaths = useCallback((moved: boolean) => {
    if (!viewer || viewer.isDestroyed()) return;
    const state = pick.current;
    const next = pickNearest(closenessInView(viewer, byId.current), pathLimit, state.ids);
    state.needed = false;
    state.at = performance.now();
    let changed = Math.max(0, state.ids.size - next.size);
    for (const id of next) if (!state.ids.has(id)) changed++;
    if (moved ? changed === 0 : changed <= next.size * PICK_CHANGE) return;
    state.ids = next;
    setPicked(next);
  }, [viewer, pathLimit]);
  const pickLatest = useRef<((moved: boolean) => void) | null>(null);
  pickLatest.current = over ? pickPaths : null;
  // Before the propagation below, which then chooses once the new points are placed.
  useEffect(() => { pick.current.needed = true; }, [items, over, pathLimit]);
  useEffect(() => {
    if (!viewer || !over) return;
    return viewer.camera.moveEnd.addEventListener(() => pickLatest.current?.(true));
  }, [viewer, over]);
  useEffect(() => {
    for (const [id, { point, row }] of byId.current) {
      if (id === selectedId) continue;
      const dim = over && !picked.has(id);
      const color = cesiumColor(orbitColor(row));
      point.color = dim ? dimmed(color, 0.6) : color;
      point.pixelSize = dim ? 3 : 5;
    }
    if (viewer && !viewer.isDestroyed()) viewer.scene.requestRender();
  }, [items, trackedIds, selectedId, withLabels, over, picked, viewer]);

  // Propagate everything at the timeline's date. Throttled, not debounced: a playing timeline changes the date at every
  // frame, and a debounce would then never fire (labels moved, points stayed). The timer reads the latest date when it runs.
  const time = date.getTime();
  const latest = useRef({ time, frame });
  latest.current = { time, frame };
  const pending = useRef<number | null>(null);
  const lastRun = useRef({ at: 0, cost: 0 });
  useEffect(() => {
    if (pending.current !== null) return;
    const run = () => {
      pending.current = null;
      if (!points.current) return;
      const started = performance.now();
      const at = new Date(latest.current.time);
      const gmst = gstime(at);
      const turn = (target: { modelMatrix: Matrix4 }) => {
        target.modelMatrix = latest.current.frame === "absolute" ? earthRotation(gmst, target.modelMatrix) : Matrix4.clone(Matrix4.IDENTITY, target.modelMatrix);
      };
      if (selectedPath.current) turn(selectedPath.current);
      for (let index = 0; index < (paths.current?.length ?? 0); index++) turn(paths.current!.get(index));
      for (const { point, label, row } of byId.current.values()) {
        const position = positionAt(row, at, gmst);
        point.show = position !== null;
        if (position) point.position = toCartesian(position);
        if (label) {
          label.show = position !== null;
          if (position) label.position = point.position;
        }
      }
      if (pick.current.needed || performance.now() - pick.current.at > PICK_DELAY_MS) pickLatest.current?.(pick.current.needed);
      lastRun.current = { at: performance.now(), cost: performance.now() - started };
      if (viewer && !viewer.isDestroyed()) viewer.scene.requestRender();
    };
    // Small sets follow every frame; big catalogues at most every PROPAGATE_DELAY_MS, or twice what a pass costs.
    const interval = byId.current.size > 2000 ? Math.max(PROPAGATE_DELAY_MS, lastRun.current.cost * 2) : 0;
    const wait = Math.max(0, interval - (performance.now() - lastRun.current.at));
    pending.current = window.setTimeout(run, wait);
  }, [time, items, trackedIds, selectedId, withLabels, frame, viewer, over, pathLimit]);
  useEffect(() => () => { if (pending.current !== null) window.clearTimeout(pending.current); pending.current = null; }, []);

  // "All": one revolution per object shown (or picked, past the limit), dimmed, recomputed every PATH_STEP_MS of timeline.
  const pathTime = Math.floor(time / PATH_STEP_MS) * PATH_STEP_MS;
  useEffect(() => {
    const collection = paths.current;
    if (!collection) return;
    if (pathMode !== "all" || !viewer) { collection.removeAll(); if (viewer && !viewer.isDestroyed()) viewer.scene.requestRender(); return; }
    const timer = window.setTimeout(() => {
      if (viewer.isDestroyed()) return;
      const at = new Date(pathTime);
      const lines: { positions: Cartesian3[]; color: Color }[] = [];
      // Coarser lines past the first limit: 4 km off at most, unseen at the distance where so many orbits are drawn.
      const steps = Math.min(items.length, pathLimit) > ORBIT_PATH_LIMITS[0] ? 90 : 180;
      for (const { id, row } of items) {
        if (id === selectedId || trackedIds.has(id) || (over && !picked.has(id))) continue;
        const positions = (frame === "absolute" ? inertialPath(row, at, steps) : orbitPath(row, at, steps)).map(toCartesian);
        if (positions.length > 1) lines.push({ positions, color: dimmed(cesiumColor(orbitColor(row)), 0.45) });
      }
      // Replaced at once: the previous orbits stay until the new ones are ready.
      collection.removeAll();
      if (lines.length) {
        const primitive = pathsPrimitive(lines);
        if (frame === "absolute") earthRotation(gstime(new Date(latest.current.time)), primitive.modelMatrix);
        collection.add(primitive);
      }
      viewer.scene.requestRender();
    }, PROPAGATE_DELAY_MS * 2);
    return () => window.clearTimeout(timer);
  }, [items, pathTime, pathMode, pathLimit, over, picked, frame, selectedId, trackedIds, viewer]);

  const showPath = pathMode !== "none";
  /** The selected object, unless it is tracked (then drawn as such). */
  const selected = useMemo(() => trackedIds.has(selectedId ?? "") ? undefined : items.find((item) => item.id === selectedId)?.row, [items, trackedIds, selectedId]);
  const selectedPosition = useMemo(() => {
    if (!selected) return undefined;
    const position = positionAt(selected, new Date(time));
    return position ? toCartesian(position) : undefined;
  }, [selected, time]);
  const color = selected ? cesiumColor(orbitColor(selected)) : Color.WHITE;
  // The orbits of the selected and tracked objects, full colour, in their own collection (turned with the Earth like the others).
  useEffect(() => {
    const collection = selectedPath.current;
    if (!collection) return;
    collection.removeAll();
    if (showPath) {
      const at = new Date(pathTime);
      const rows = tracked.filter((item) => item.showPath).map((item) => item.row);
      if (selected) rows.push(selected);
      // Followed up close, 360 straight segments pass up to 260 m under a low orbit; 1440, 16 m.
      const steps = rows.length > 5 ? 360 : 1440;
      for (const row of rows) {
        const positions = (frame === "absolute" ? inertialPath(row, at, steps) : orbitPath(row, at, steps)).map(toCartesian);
        if (positions.length > 1) collection.add({ positions, width: 2, material: Material.fromType("Color", { color: cesiumColor(orbitColor(row)) }) });
      }
    }
    if (viewer && !viewer.isDestroyed()) viewer.scene.requestRender();
  }, [selected, tracked, showPath, pathTime, frame, viewer]);

  if (!selected) return null;
  return <>
    {selectedPosition && <Entity id={`orbit-selected-${selectedId}`} name={selected.name} position={selectedPosition}
      label={{ text: selected.name, font: "12px sans-serif", fillColor: color, showBackground: true, backgroundColor: LABEL_BACKGROUND, pixelOffset: new Cartesian2(12, -16) }} />}
  </>;
});
