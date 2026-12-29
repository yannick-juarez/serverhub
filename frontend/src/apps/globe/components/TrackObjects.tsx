import { memo, useEffect, useRef } from "react";
import { useCesium } from "resium";
import {
  ArcType, Billboard, BillboardCollection, BlendingState, Cartesian2, Cartesian3, Color, ColorGeometryInstanceAttribute, GeometryInstance, LabelCollection, Material, NearFarScalar,
  PolylineCollection, PolylineColorAppearance, PolylineGeometry, Primitive, ScreenSpaceEventHandler, ScreenSpaceEventType,
  type Label, type Polyline,
} from "cesium";
import type { TrailPoint } from "../../../api/graphs";
import type { OrbitPathMode } from "../orbits";
import { trackColor, trackPositionAt, wayAhead, type TrackItem, type TrackSymbol } from "../tracks";

/** Above this many objects, names are not drawn. */
const LABEL_LIMIT = 300;
/** Objects move this often; a large set less, each move rewriting every billboard. */
const MOVE_MS = 80;
const MOVE_MANY_MS = 500;
const MANY = 1000;
/** Seen from afar, a move shorter than a pixel is not worth drawing the globe again: from 100 km up, 4 moves a second; from 400 km, one. */
const FAR_MS = 1000;
const HEIGHT_PER_MS = 400;
/** The end of a trail joins its object. */
const TRAIL_MS = 1000;
const AHEAD_ALPHA = 0.4;
const SIZE = 64;
const SCALE = 0.42;
const SCALE_BY_DISTANCE = new NearFarScalar(5e5, 1, 2e7, 0.45);
const LABEL_BACKGROUND = Color.fromCssColorString("rgba(0,0,0,0.65)");
const LABEL_OFFSET = new Cartesian2(14, -14);

/** Seen from above, nose up, on a 64 px square; white, so that the billboard's colour tints it. */
const SHAPES: Record<TrackSymbol, string> = {
  plane: "M32 4c2.6 0 4 4 4 9v11l22 14v5l-22-6v12l6 5v4l-10-3-10 3v-4l6-5V37L6 43v-5l22-14V13c0-5 1.4-9 4-9z",
  ship: "M32 3c7 7 11 16 11 26v29H21V29C21 19 25 10 32 3z",
  arrow: "M32 6 52 56 32 45 12 56z",
};
const images = new Map<TrackSymbol, HTMLCanvasElement>();
function symbolImage(symbol: TrackSymbol): HTMLCanvasElement {
  let canvas = images.get(symbol);
  if (canvas) return canvas;
  canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const draw = canvas.getContext("2d");
  if (draw) {
    const shape = new Path2D(SHAPES[symbol]);
    draw.lineWidth = 5;
    draw.lineJoin = "round";
    draw.strokeStyle = "#000";
    draw.stroke(shape);
    draw.fillStyle = "#fff";
    draw.fill(shape);
  }
  images.set(symbol, canvas);
  return canvas;
}
const place = (item: TrackItem, now: number) => {
  const position = trackPositionAt(item.row, now - item.clockOffset);
  return position && Cartesian3.fromDegrees(position.longitude, position.latitude, position.altitude);
};

/**
 * Moving objects as billboards pointing where they go, moved along between two refreshes, with the trail they left.
 * They are live: the timeline does not move them.
 */
export default memo(function TrackObjects({ items, trails, destination, selectedId, showLabels, trailMode, trailLimit, onSelect }: {
  items: TrackItem[];
  trails: ReadonlyMap<string, TrailPoint[]>;
  /** Where the selected object is going (latitude, longitude): the way left is drawn see-through. */
  destination: [number, number] | null;
  selectedId: string | null;
  showLabels: boolean;
  /** none: no trail; active: the selected object's; all: every object's, up to trailLimit. */
  trailMode: OrbitPathMode;
  trailLimit: number;
  onSelect: (id: string) => void;
}) {
  const { viewer } = useCesium();
  const layers = useRef<{ billboards: BillboardCollection; labels: LabelCollection; lines: PolylineCollection } | null>(null);
  const drawn = useRef(new Map<string, { item: TrackItem; billboard: Billboard; label?: Label }>());
  const paths = useRef<{ item: TrackItem; line: Polyline; points: Cartesian3[] }[]>([]);
  const select = useRef(onSelect);
  select.current = onSelect;

  useEffect(() => {
    if (!viewer) return;
    const { scene } = viewer;
    const created = { billboards: new BillboardCollection({ scene }), labels: new LabelCollection({ scene }), lines: new PolylineCollection() };
    scene.primitives.add(created.lines);
    scene.primitives.add(created.billboards);
    scene.primitives.add(created.labels);
    layers.current = created;
    const registry = drawn.current;
    const handler = new ScreenSpaceEventHandler(scene.canvas);
    handler.setInputAction((event: ScreenSpaceEventHandler.PositionedEvent) => {
      const picked = scene.pick(event.position) as { collection?: unknown; id?: unknown } | undefined;
      if (picked?.collection === created.billboards && typeof picked.id === "string") select.current(picked.id);
    }, ScreenSpaceEventType.LEFT_CLICK);
    return () => {
      handler.destroy();
      registry.clear();
      paths.current = [];
      layers.current = null;
      if (!viewer.isDestroyed()) for (const layer of Object.values(created)) scene.primitives.remove(layer);
    };
  }, [viewer]);

  // The objects of a refresh: known ones are updated in place, so that nothing blinks.
  const withLabels = showLabels && items.length <= LABEL_LIMIT;
  useEffect(() => {
    const current = layers.current;
    if (!viewer || !current) return;
    const { billboards, labels } = current;
    const now = Date.now();
    const seen = new Set<string>();
    for (const item of items) {
      const position = place(item, now);
      if (!position) continue;
      seen.add(item.id);
      const selected = item.id === selectedId;
      const color = Color.fromCssColorString(trackColor(item.row)) ?? Color.WHITE;
      const existing = drawn.current.get(item.id);
      const billboard = existing?.billboard ?? billboards.add({ id: item.id, position, alignedAxis: Cartesian3.UNIT_Z, scaleByDistance: SCALE_BY_DISTANCE });
      if (existing?.item.symbol !== item.symbol) billboard.setImage(`track-${item.symbol}`, symbolImage(item.symbol));
      billboard.position = position;
      billboard.rotation = -(item.row.heading ?? 0) * Math.PI / 180;
      billboard.color = selected ? Color.WHITE : color;
      billboard.scale = selected ? SCALE * 1.5 : SCALE;
      let label = existing?.label;
      // The selected object keeps its name, however many there are.
      if (withLabels || selected) {
        label ??= labels.add({ position, font: "11px sans-serif", showBackground: true, backgroundColor: LABEL_BACKGROUND, pixelOffset: LABEL_OFFSET });
        label.text = item.row.label;
        label.fillColor = selected ? Color.WHITE : color;
        label.position = position;
      } else if (label) { labels.remove(label); label = undefined; }
      drawn.current.set(item.id, { item, billboard, label });
    }
    for (const [id, { billboard, label }] of drawn.current) if (!seen.has(id)) {
      billboards.remove(billboard);
      if (label) labels.remove(label);
      drawn.current.delete(id);
    }
    viewer.scene.requestRender();
  }, [viewer, items, selectedId, withLabels]);

  useEffect(() => {
    const lines = layers.current?.lines;
    if (!viewer || !lines) return;
    lines.removeAll();
    const now = Date.now();
    const shown = trailMode === "none" ? [] : trailMode === "active" ? items.filter((item) => item.id === selectedId)
      : [...items.filter((item) => item.id === selectedId), ...items.filter((item) => item.id !== selectedId)].slice(0, trailLimit);
    paths.current = shown.flatMap((item) => {
      const trail = trails.get(item.id);
      const end = place(item, now);
      if (!trail?.length || !end) return [];
      const points = trail.map(([, latitude, longitude, altitude]) => Cartesian3.fromDegrees(longitude, latitude, altitude));
      const selected = item.id === selectedId;
      const color = Color.fromCssColorString(trackColor(item.row)) ?? Color.WHITE;
      const line = lines.add({
        positions: [...points, end], width: selected ? 3 : 1.5,
        // Opaque: translucent lines are not drawn on this globe. The others are dimmed instead.
        material: Material.fromType("Color", { color: selected ? color : Color.lerp(color, Color.BLACK, 0.35, new Color()) }),
      });
      return [{ item, line, points }];
    });
    viewer.scene.requestRender();
  }, [viewer, items, trails, selectedId, trailMode, trailLimit]);

  const travelling = destination && trailMode !== "none" ? items.find((item) => item.id === selectedId) : undefined;
  useEffect(() => {
    if (!viewer || !travelling || !destination) return;
    const { primitives } = viewer.scene;
    const color = (Color.fromCssColorString(trackColor(travelling.row)) ?? Color.WHITE).withAlpha(AHEAD_ALPHA);
    let line: Primitive | null = null;
    const draw = () => {
      if (viewer.isDestroyed() || (line && document.hidden)) return;
      if (line) { primitives.remove(line); line = null; }
      const from = trackPositionAt(travelling.row, Date.now() - travelling.clockOffset);
      const points = from ? wayAhead(from, destination) : [];
      const geometry = points.length > 1 && PolylineGeometry.createGeometry(new PolylineGeometry({
        positions: points.map(([, latitude, longitude, altitude]) => Cartesian3.fromDegrees(longitude, latitude, altitude)),
        width: 3, arcType: ArcType.NONE, vertexFormat: PolylineColorAppearance.VERTEX_FORMAT,
      }));
      if (geometry) {
        line = primitives.add(new Primitive({
          asynchronous: false, allowPicking: false,
          geometryInstances: new GeometryInstance({ geometry, attributes: { color: ColorGeometryInstanceAttribute.fromColor(color) } }),
          // As annotations: a translucent PolylineCollection is not drawn on this globe, a primitive with its own render state is.
          appearance: new PolylineColorAppearance({ translucent: true, renderState: { depthTest: { enabled: true }, depthMask: false, blending: BlendingState.ALPHA_BLEND } }),
        })) as Primitive;
      }
      viewer.scene.requestRender();
    };
    draw();
    // Its start follows the object.
    const timer = window.setInterval(draw, TRAIL_MS);
    return () => { window.clearInterval(timer); if (line && !viewer.isDestroyed()) { primitives.remove(line); viewer.scene.requestRender(); } };
  }, [viewer, travelling, destination]);

  const any = items.length > 0;
  const many = items.length > MANY;
  useEffect(() => {
    if (!viewer || !any) return;
    let trailsAt = 0;
    let movedAt = 0;
    const timer = window.setInterval(() => {
      if (document.hidden || viewer.isDestroyed()) return;
      const now = Date.now();
      if (now - movedAt < Math.min(FAR_MS, viewer.camera.positionCartographic.height / HEIGHT_PER_MS)) return;
      movedAt = now;
      for (const { item, billboard, label } of drawn.current.values()) {
        const position = item.row.speedMps ? place(item, now) : null;
        if (!position) continue;
        billboard.position = position;
        if (label) label.position = position;
      }
      if (now - trailsAt >= TRAIL_MS) {
        trailsAt = now;
        for (const { item, line, points } of paths.current) {
          const end = place(item, now);
          if (end) line.positions = [...points, end];
        }
      }
      viewer.scene.requestRender();
    }, many ? MOVE_MANY_MS : MOVE_MS);
    return () => window.clearInterval(timer);
  }, [viewer, any, many]);

  return null;
});
