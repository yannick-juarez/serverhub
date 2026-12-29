import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CustomDataSource, Entity, useCesium } from "resium";
import {
  ArcType, BlendingState, CallbackProperty, Cartesian2, Cartesian3, Cartographic, Color, ColorGeometryInstanceAttribute, GeometryInstance,
  HorizontalOrigin, LabelStyle, Math as CesiumMath, PerInstanceColorAppearance, PolygonGeometry, PolygonHierarchy, PolylineColorAppearance, PolylineGeometry, Primitive,
  SceneMode, SceneTransforms, ScreenSpaceEventHandler, ScreenSpaceEventType, VerticalOrigin, type Entity as CesiumEntity, type Viewer,
} from "cesium";
import { distance, midpoint } from "../annotations/geodesy";
import {
  anchorOf, formatDistance, handlesOf, isZone, labelOf, moveHandle, ringOf, rotateBy, shapeFrom, translate,
  type Annotation, type AnnotationTool, type CoordinateFormat, type Handle, type LngLat,
} from "../annotations/model";
import type { MapAnnotations } from "../annotations/useMapAnnotations";

export type AnnotationMenuRequest = {
  /** Point of the viewport. */
  x: number; y: number;
  position: LngLat | null;
  annotationId: string | null;
  /** Vertex under the pointer, on the selected annotation. */
  vertex: number | null;
  drawing: boolean;
};
/** What the toolbar, the keyboard and the menu ask of the shape being drawn. */
export type DrawingControls = { count: () => number; start: (tool: AnnotationTool, at: LngLat) => void; finish: () => void; undoPoint: () => void; cancel: () => void };

const toCartesian = ([lng, lat]: LngLat) => Cartesian3.fromDegrees(lng, lat);
const LABEL_BACKGROUND = Color.fromCssColorString("rgba(0,0,0,0.7)");
/** Pixels under which two clicks are the same place: the second click of a double-click, or closing a polygon. */
const SAME_PLACE = 9;

/** Position on the ellipsoid under a point of the canvas, in 3D as in 2D. */
export function positionUnder(viewer: Viewer, point: Cartesian2): LngLat | null {
  const cartesian = viewer.camera.pickEllipsoid(point, viewer.scene.globe.ellipsoid);
  if (!cartesian) return null;
  const { longitude, latitude } = Cartographic.fromCartesian(cartesian);
  return [CesiumMath.toDegrees(longitude), CesiumMath.toDegrees(latitude)];
}

/** The shape being drawn, never picked. One id per kind: Cesium refuses two entities with the same id, even while one replaces the other. */
const DRAFT_ID = "~draft";

type Target = { annotationId: string } | { handle: Pick<Handle, "type" | "index"> } | { rotate: true };

/** The annotation drawn under a point of the canvas. One pick: Cesium's drillPick hides what it finds and is several times slower. */
function annotationAt(viewer: Viewer, point: Cartesian2): string | null {
  const id = (viewer.scene.pick(point, SAME_PLACE, SAME_PLACE) as { id?: unknown } | undefined)?.id;
  const text = typeof id === "string" ? id : (id as CesiumEntity | undefined)?.id;
  const match = typeof text === "string" ? /^annotation:(.*):[a-z]+\d*$/.exec(text) : null;
  return match && !match[1].startsWith(DRAFT_ID) ? match[1] : null;
}
/** How far around the corner of a rectangle, in pixels, dragging turns it. */
const ROTATE_REACH = 28;
const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none" stroke-linecap="round" stroke-linejoin="round"><g stroke="black" stroke-width="5"><path d="M20 12a8 8 0 1 1-2.5-5.8"/><path d="M20 3v5h-5"/></g><g stroke="white" stroke-width="2"><path d="M20 12a8 8 0 1 1-2.5-5.8"/><path d="M20 3v5h-5"/></g></svg>')}") 12 12, grab`;

/** Ground further than this from the camera is behind the globe. The flat map hides nothing. */
function horizonDistance({ scene, camera }: Viewer): number {
  if (scene.mode !== SceneMode.SCENE3D) return Number.POSITIVE_INFINITY;
  const height = Math.max(0, camera.positionCartographic.height), radius = scene.globe.ellipsoid.minimumRadius;
  return Math.max(1000, Math.sqrt(height * (2 * radius + height)));
}

/** Handles of the selected annotation win over the shapes around them, then the ring around the corners of a rectangle, then shapes. */
function targetAt(viewer: Viewer, point: Cartesian2, selected: Annotation | null): Target | null {
  if (selected) {
    const { scene } = viewer;
    const horizon = horizonDistance(viewer);
    const reach = handlesOf(selected).flatMap((handle) => {
      const position = toCartesian(handle.position);
      const place = Cartesian3.distance(scene.camera.positionWC, position) > horizon ? undefined : SceneTransforms.worldToWindowCoordinates(scene, position);
      return place ? [{ handle, place, gap: Cartesian2.distance(place, point) }] : [];
    });
    const [nearest] = reach.filter(({ gap }) => gap <= SAME_PLACE).sort((left, right) =>
      Number(left.handle.type === "midpoint") - Number(right.handle.type === "midpoint") || left.gap - right.gap);
    if (nearest) return { handle: nearest.handle };
    if (selected.kind === "rectangle" && reach.length === 4 && reach.some(({ gap }) => gap <= ROTATE_REACH)) {
      let inside = false;
      reach.forEach(({ place: from }, index) => {
        const to = reach[(index + 1) % 4].place;
        if (from.y > point.y !== to.y > point.y && point.x < (to.x - from.x) * (point.y - from.y) / (to.y - from.y) + from.x) inside = !inside;
      });
      if (!inside) return { rotate: true };
    }
  }
  const annotationId = annotationAt(viewer, point);
  return annotationId ? { annotationId } : null;
}

/**
 * Points and labels lie exactly on the globe and on the zones: a depth test would cut them at random. They are drawn on
 * top of everything up to the horizon, beyond which the globe hides them.
 */
const useOnTop = () => {
  const { viewer } = useCesium();
  return useMemo(() => new CallbackProperty(() => viewer ? horizonDistance(viewer) : Number.POSITIVE_INFINITY, false), [viewer]);
};

/** Outline and fill, rebuilt within the frame. As entities they would be prepared in the background, and vanish for a moment at each change. */
function Outline({ item, selected }: { item: Annotation; selected: boolean }) {
  const { viewer } = useCesium();
  useLayoutEffect(() => {
    if (!viewer) return;
    const { kind } = item;
    const zone = isZone(kind);
    const ring = ringOf(item).map(toCartesian);
    const color = Color.fromCssColorString(item.color);
    const arcType = kind === "rectangle" && !item.rotation ? ArcType.RHUMB : ArcType.GEODESIC;
    const id = `annotation:${item.id}:shape`;
    // Nothing is written to the depth buffer: shapes never hide one another.
    const renderState = { depthTest: { enabled: true }, depthMask: false, blending: BlendingState.ALPHA_BLEND };
    const primitives: Primitive[] = [];
    try {
      const fill = zone && PolygonGeometry.createGeometry(new PolygonGeometry({
        polygonHierarchy: new PolygonHierarchy(ring), height: 0, arcType, vertexFormat: PerInstanceColorAppearance.FLAT_VERTEX_FORMAT,
      }));
      if (fill) primitives.push(new Primitive({
        asynchronous: false,
        geometryInstances: new GeometryInstance({ id, geometry: fill, attributes: { color: ColorGeometryInstanceAttribute.fromColor(color.withAlpha(selected ? 0.14 : 0.08)) } }),
        appearance: new PerInstanceColorAppearance({ flat: true, translucent: true, renderState }),
      }));
      const line = PolylineGeometry.createGeometry(new PolylineGeometry({
        positions: zone ? [...ring, ring[0]] : ring, width: selected ? 2 : 1.25, arcType, vertexFormat: PolylineColorAppearance.VERTEX_FORMAT,
      }));
      if (line) primitives.push(new Primitive({
        asynchronous: false,
        geometryInstances: new GeometryInstance({ id, geometry: line, attributes: { color: ColorGeometryInstanceAttribute.fromColor(color) } }),
        appearance: new PolylineColorAppearance({ translucent: true, renderState }),
      }));
    } catch (error) { console.warn("Annotation not drawn", error); }
    primitives.forEach((primitive) => viewer.scene.primitives.add(primitive));
    return () => { if (!viewer.isDestroyed()) primitives.forEach((primitive) => viewer.scene.primitives.remove(primitive)); };
  }, [viewer, item, selected]);
  return null;
}

const Shape = memo(function Shape({ item, format, selected = false }: { item: Annotation; format: CoordinateFormat; selected?: boolean }) {
  const { kind } = item;
  const zone = isZone(kind);
  const onTop = useOnTop();
  const point = useMemo(() => kind === "point" ? {
    pixelSize: selected ? 14 : 10, color: Color.fromCssColorString(item.color), outlineColor: Color.WHITE, outlineWidth: selected ? 3 : 1.5, disableDepthTestDistance: onTop,
  } : undefined, [kind, selected, item.color, onTop]);
  const text = labelOf(item, format);
  const label = useMemo(() => text ? {
    text, font: "12px sans-serif", fillColor: Color.WHITE, style: LabelStyle.FILL, showBackground: true, backgroundColor: LABEL_BACKGROUND, disableDepthTestDistance: onTop,
    horizontalOrigin: zone ? HorizontalOrigin.CENTER : HorizontalOrigin.LEFT, verticalOrigin: zone ? VerticalOrigin.CENTER : VerticalOrigin.BOTTOM,
    // Under the centre of a circle, which is also the handle moving it.
    pixelOffset: kind === "circle" ? new Cartesian2(0, 22) : zone ? Cartesian2.ZERO : new Cartesian2(12, -8),
  } : undefined, [text, zone, kind, onTop]);
  // Each stretch of a measured path, the total being on the last point.
  const segments = useMemo(() => kind === "line" && item.details && item.points.length > 2
    ? item.points.slice(1).map((end, index) => ({ at: toCartesian(midpoint(item.points[index], end)), text: formatDistance(distance(item.points[index], end)) })) : [], [item, kind]);
  const anchor = useMemo(() => toCartesian(anchorOf(item)), [item]);
  return <>
    {kind !== "point" && <Outline item={item} selected={selected} />}
    <Entity id={`annotation:${item.id}:label`} position={anchor} point={point} label={label} />
    {segments.map((segment, index) => <Entity key={index} id={`annotation:${item.id}:segment${index}`} position={segment.at}
      label={{ text: segment.text, font: "11px sans-serif", fillColor: Color.WHITE, showBackground: true, backgroundColor: LABEL_BACKGROUND, verticalOrigin: VerticalOrigin.CENTER, disableDepthTestDistance: onTop }} />)}
  </>;
});

function Handles({ item }: { item: Annotation }) {
  const onTop = useOnTop();
  const color = Color.fromCssColorString(item.color);
  return <>{handlesOf(item).map((handle) => <Entity key={`${handle.type}${handle.index}`} id={`annotation-handle:${handle.type}:${handle.index}`}
    position={toCartesian(handle.position)}
    point={handle.type === "vertex" ? { pixelSize: 8, color: Color.WHITE, outlineColor: color, outlineWidth: 2, disableDepthTestDistance: onTop }
      : { pixelSize: 6, color: Color.WHITE.withAlpha(0.55), outlineColor: color.withAlpha(0.7), outlineWidth: 1, disableDepthTestDistance: onTop }} />)}</>;
}

/** Draws the annotations in the viewer and handles the pointer: drawing, selecting, moving and reshaping. */
export default memo(function AnnotationLayer({ map, controls, menuEnabled, onMenu, onDrawing }: {
  map: MapAnnotations;
  controls: React.RefObject<DrawingControls | null>;
  menuEnabled: boolean;
  onMenu: (request: AnnotationMenuRequest) => void;
  /** Number of points placed so far, for the hint. */
  onDrawing: (count: number) => void;
}) {
  const { viewer } = useCesium();
  const { annotations, selected, annotating, visible, tool, format, color } = map;
  const onTop = useOnTop();
  const [points, setPointsState] = useState<LngLat[]>([]);
  const [cursor, setCursor] = useState<LngLat | null>(null);
  const [dragged, setDragged] = useState<Annotation | null>(null);
  const pointsRef = useRef(points);
  const startedWith = useRef<AnnotationTool | null>(null);
  const latest = useRef({ map, onMenu, onDrawing });
  latest.current = { map, onMenu, onDrawing };

  const actions = useMemo(() => {
    const setPoints = (next: LngLat[]) => { if (next.length < 2) setCursor(null); pointsRef.current = next; setPointsState(next); latest.current.onDrawing(next.length); };
    const create = (drawing: LngLat[]) => {
      const { map: current } = latest.current;
      const shape = shapeFrom(current.tool, drawing);
      if (!shape) return false;
      setPoints([]);
      const id = current.tool === "coordinates" ? current.add(shape, { name: "", details: true }) : current.add(shape);
      // Points are often placed in a row; a finished shape goes back to Select, ready to be named and adjusted.
      if (shape.kind !== "point") current.openDetails(id, true);
      return true;
    };
    return {
      setPoints, create,
      count: () => pointsRef.current.length,
      start: (next: AnnotationTool, at: LngLat) => { startedWith.current = next; setPoints([at]); },
      finish: () => { create(pointsRef.current); },
      undoPoint: () => setPoints(pointsRef.current.slice(0, -1)),
      cancel: () => setPoints([]),
    };
  }, []);
  useEffect(() => {
    controls.current = actions;
    return () => { controls.current = null; };
  }, [actions, controls]);
  // Another tool drops the shape in progress, except the point the menu just started it with.
  useEffect(() => {
    if (startedWith.current !== tool && pointsRef.current.length) actions.cancel();
    startedWith.current = null;
  }, [tool, annotating, actions]);

  useEffect(() => {
    if (!viewer || !annotating) return;
    const { canvas } = viewer.scene;
    const controller = viewer.scene.screenSpaceCameraController;
    const handler = new ScreenSpaceEventHandler(canvas);
    // Double-clicking an entity makes Cesium's camera follow it: here a double-click ends a shape.
    const defaults = viewer.cesiumWidget.screenSpaceEventHandler;
    const follow = defaults.getInputAction(ScreenSpaceEventType.LEFT_DOUBLE_CLICK);
    defaults.removeInputAction(ScreenSpaceEventType.LEFT_DOUBLE_CLICK);
    let drag: { item: Annotation; target: Target; from: LngLat; origin: Cartesian2; result: Annotation | null; inputs: boolean } | null = null;

    const near = (point: Cartesian2, place: LngLat) => {
      const window = SceneTransforms.worldToWindowCoordinates(viewer.scene, toCartesian(place));
      return !!window && Cartesian2.distance(window, point) < SAME_PLACE;
    };
    const place = (screen: Cartesian2) => {
      const position = positionUnder(viewer, screen);
      const { tool: active } = latest.current.map;
      if (!position) return;
      const drawn = pointsRef.current;
      if (active === "point" || active === "coordinates") { actions.create([position]); return; }
      if (active === "circle" || active === "rectangle") {
        if (!drawn.length) actions.setPoints([position]);
        else if (!near(screen, drawn[0])) actions.create([drawn[0], position]);
        return;
      }
      if (drawn.length && near(screen, drawn[drawn.length - 1])) { actions.create(drawn); return; }
      if (active === "polygon" && drawn.length > 2 && near(screen, drawn[0])) { actions.create(drawn); return; }
      actions.setPoints([...drawn, position]);
    };

    handler.setInputAction((event: ScreenSpaceEventHandler.PositionedEvent) => {
      if (latest.current.map.tool !== "select") { place(event.position); return; }
      const { map: current } = latest.current;
      const target = targetAt(viewer, event.position, current.selected);
      if (!target) current.select(null);
      else if ("annotationId" in target) current.openDetails(target.annotationId);
    }, ScreenSpaceEventType.LEFT_CLICK);
    handler.setInputAction((event: ScreenSpaceEventHandler.PositionedEvent) => {
      const id = latest.current.map.tool === "select" && annotationAt(viewer, event.position);
      if (id) latest.current.map.openDetails(id, true);
    }, ScreenSpaceEventType.LEFT_DOUBLE_CLICK);

    handler.setInputAction((event: ScreenSpaceEventHandler.PositionedEvent) => {
      const { selected: item, tool: active } = latest.current.map;
      if (active !== "select" || !item) return;
      const target = targetAt(viewer, event.position, item);
      const from = positionUnder(viewer, event.position);
      if (!target || !from || ("annotationId" in target && target.annotationId !== item.id)) return;
      drag = { item, target, from, origin: Cartesian2.clone(event.position), result: null, inputs: controller.enableInputs };
      controller.enableInputs = false;
    }, ScreenSpaceEventType.LEFT_DOWN);

    handler.setInputAction((event: ScreenSpaceEventHandler.MotionEvent) => {
      const { tool: active } = latest.current.map;
      if (drag) {
        if (!drag.result && Cartesian2.distance(drag.origin, event.endPosition) < 4) return;
        const to = positionUnder(viewer, event.endPosition);
        if (!to) return;
        const { item, target, from } = drag;
        drag.result = "handle" in target ? moveHandle(item, target.handle, to) : "rotate" in target ? rotateBy(item, from, to) : translate(item, from, to);
        setDragged(drag.result);
        return;
      }
      if (active !== "select") {
        canvas.style.cursor = "crosshair";
        if (pointsRef.current.length) setCursor(positionUnder(viewer, event.endPosition));
        return;
      }
      const target = targetAt(viewer, event.endPosition, latest.current.map.selected);
      canvas.style.cursor = !target ? "" : "rotate" in target ? ROTATE_CURSOR : "handle" in target || target.annotationId === latest.current.map.selected?.id ? "move" : "pointer";
    }, ScreenSpaceEventType.MOUSE_MOVE);

    // On the window: the button may be released outside the canvas.
    const drop = () => {
      if (!drag) return;
      const { result, inputs } = drag;
      drag = null;
      controller.enableInputs = inputs;
      if (result) latest.current.map.update(result);
      setDragged(null);
    };
    window.addEventListener("pointerup", drop);
    window.addEventListener("pointercancel", drop);
    return () => {
      window.removeEventListener("pointerup", drop);
      window.removeEventListener("pointercancel", drop);
      if (drag) controller.enableInputs = drag.inputs;
      drag = null;
      setDragged(null);
      canvas.style.cursor = "";
      if (!handler.isDestroyed()) handler.destroy();
      if (follow && !viewer.isDestroyed()) defaults.setInputAction(follow, ScreenSpaceEventType.LEFT_DOUBLE_CLICK);
    };
  }, [viewer, annotating, actions]);
  useEffect(() => {
    if (viewer && annotating) viewer.scene.canvas.style.cursor = tool === "select" ? "" : "crosshair";
  }, [viewer, annotating, tool]);

  useEffect(() => {
    if (!viewer || !menuEnabled) return;
    const handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
    let timer = 0;
    handler.setInputAction((event: ScreenSpaceEventHandler.PositionedEvent) => {
      const bounds = viewer.scene.canvas.getBoundingClientRect();
      const { map: current } = latest.current;
      const target = targetAt(viewer, event.position, current.annotating ? current.selected : null);
      const vertex = target && "handle" in target && target.handle.type === "vertex" ? target.handle.index : null;
      const request: AnnotationMenuRequest = {
        x: bounds.left + event.position.x, y: bounds.top + event.position.y, position: positionUnder(viewer, event.position),
        annotationId: !target ? null : "annotationId" in target ? target.annotationId : current.selected?.id ?? null,
        vertex, drawing: pointsRef.current.length > 0,
      };
      // On Windows the browser's own contextmenu event follows this one, and would close the menu as it opens.
      timer = window.setTimeout(() => latest.current.onMenu(request), 30);
    }, ScreenSpaceEventType.RIGHT_CLICK);
    return () => { window.clearTimeout(timer); if (!handler.isDestroyed()) handler.destroy(); };
  }, [viewer, menuEnabled]);

  // Outside of the annotation tools, clicking an annotation opens it.
  useEffect(() => {
    if (!viewer || !menuEnabled || annotating) return;
    const handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((event: ScreenSpaceEventHandler.PositionedEvent) => {
      const id = annotationAt(viewer, event.position);
      if (id) latest.current.map.openDetails(id);
    }, ScreenSpaceEventType.LEFT_CLICK);
    return () => { if (!handler.isDestroyed()) handler.destroy(); };
  }, [viewer, menuEnabled, annotating]);

  const draft = useMemo((): Annotation | null => {
    if (!points.length) return null;
    const drawn = cursor ? [...points, cursor] : points;
    const base = { id: DRAFT_ID, name: "", note: "", color, details: true, hidden: false };
    const shape = shapeFrom(tool, drawn);
    // A polygon starts as a line, until its third point.
    const drafted: Annotation | null = shape ? { ...base, ...shape } : tool === "polygon" && drawn.length === 2 ? { ...base, kind: "line", points: drawn } : null;
    return drafted && { ...drafted, id: `${DRAFT_ID}-${drafted.kind}` };
  }, [points, cursor, tool, color]);

  return <CustomDataSource name="annotations">
    {visible && annotations.map((item) => {
      const isSelected = annotating && item.id === selected?.id;
      const shown = isSelected && dragged?.id === item.id ? dragged : item;
      return item.hidden && !isSelected ? null : <Shape key={item.id} item={shown} format={format} selected={isSelected} />;
    })}
    {visible && annotating && tool === "select" && selected && <Handles item={dragged?.id === selected.id ? dragged : selected} />}
    {draft && <Shape key={draft.id} item={draft} format={format} />}
    {points.map((point, index) => <Entity key={`draft-${index}`} id={`annotation:${DRAFT_ID}:point${index}`} position={toCartesian(point)}
      point={{ pixelSize: 8, color: Color.WHITE, outlineColor: Color.fromCssColorString(color), outlineWidth: 2, disableDepthTestDistance: onTop }} />)}
  </CustomDataSource>;
});
