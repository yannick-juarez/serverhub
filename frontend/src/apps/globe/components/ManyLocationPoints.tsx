import { useEffect, useRef } from "react";
import { useCesium } from "resium";
import {
  BillboardCollection, Cartesian3, Color, LabelCollection, LabelStyle, PointPrimitiveCollection,
  ScreenSpaceEventHandler, ScreenSpaceEventType, type Viewer,
} from "cesium";
import type { Row } from "../../../api/graphs";
import { covers, groupLocations, isInArea, type Area, type LocationGroup } from "../location-groups";
import { areaInView, degreesFor, flyToGroup } from "../view-area";
import { CLUSTER_PIXEL_RANGE, IMAGE_OFFSET, LABEL_BACKGROUND, POINT_OFFSET, bubbleCanvas, locationColor } from "./location-style";

/** Names and images are drawn only when at most this many points are in view: more would be unreadable, and heavy. */
const MAX_DETAILED = 500;
/** Points are drawn again at most this often while the timeline or the camera moves. */
const REDRAW_MS = 120;
/** Ungrouped points are small and bare: by the thousand, white outlines would hide their colours. */
const DOT_SIZE = 5;

const isBubble = (id: unknown): id is { locationGroup: LocationGroup } => typeof id === "object" && id !== null && "locationGroup" in id;

/** Side of a grid cell: about a bubble's room on screen, rounded to a power of two so it only changes with a real zoom. */
function cellDegrees(viewer: Viewer): number {
  const degrees = degreesFor(viewer, CLUSTER_PIXEL_RANGE * 1.4);
  return Math.min(Math.max(2 ** Math.ceil(Math.log2(degrees)), 2 ** -16), 16);
}

const positionOf = ({ longitude, latitude, altitude }: { longitude: number; latitude: number; altitude: number }) => Cartesian3.fromDegrees(longitude, latitude, altitude);

/**
 * Draws tens of thousands of points: bare GPU points instead of one Cesium entity each, gathered on a grid (only the part
 * in view) instead of by Cesium's clustering, which projects every point again whenever the camera moves.
 */
export default function ManyLocationPoints({ rows, showLabels, grouped, interactive }: {
  /** With a finite position. */
  rows: Row[]; showLabels: boolean; grouped: boolean; interactive: boolean;
}) {
  const { viewer } = useCesium();
  const latest = useRef({ rows, showLabels, grouped });
  latest.current = { rows, showLabels, grouped };
  const redraw = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!viewer) return;
    const { scene, camera } = viewer;
    const points = scene.primitives.add(new PointPrimitiveCollection()) as PointPrimitiveCollection;
    const billboards = scene.primitives.add(new BillboardCollection({ scene })) as BillboardCollection;
    const labels = scene.primitives.add(new LabelCollection({ scene })) as LabelCollection;
    const colors = new Map<unknown, Color>();
    const colorOf = (value: unknown) => {
      let color = colors.get(value);
      if (!color) colors.set(value, color = locationColor(value));
      return color;
    };
    const addPoint = (position: Cartesian3, color: Color) => points.add({ position, pixelSize: 10, color, outlineColor: Color.WHITE, outlineWidth: 2 });

    /** What is drawn now, to tell whether a camera move or new props call for a redraw. */
    let drawn: { rows: Row[]; showLabels: boolean; grouped: boolean; area: Area; cell: number } | null = null;
    let timer = 0;
    let drawnAt = -Infinity;
    const draw = () => {
      timer = 0;
      if (viewer.isDestroyed()) return;
      const { rows, showLabels, grouped } = latest.current;
      const cell = grouped ? cellDegrees(viewer) : 0;
      const samePoints = drawn?.rows === rows && drawn.grouped === grouped;
      if (samePoints && drawn?.cell === cell && drawn.showLabels === showLabels && covers(drawn.area, areaInView(viewer, 0))) return;
      drawnAt = performance.now();
      const area = areaInView(viewer, 0.5);
      billboards.removeAll();
      labels.removeAll();
      const detailed: Row[] = [];
      if (grouped) {
        points.removeAll();
        for (const group of groupLocations(rows, area, cell)) {
          const color = colorOf(group.color);
          if (group.count > 1) {
            const { id, canvas } = bubbleCanvas(group.count, color);
            // Named, so the same bubble is sent to the GPU once.
            billboards.add({ position: positionOf(group), id: { locationGroup: group } }).setImage(id, canvas);
          } else { addPoint(positionOf(group), color); detailed.push(group.row); }
        }
      } else {
        // All of them at once: they do not depend on the view.
        if (!samePoints) {
          points.removeAll();
          for (const row of rows) points.add({ position: rowPosition(row), pixelSize: DOT_SIZE, color: colorOf(row.color) });
        }
        for (const row of rows) {
          if (!isInArea(area, row.longitude as number, row.latitude as number)) continue;
          detailed.push(row);
          if (detailed.length > MAX_DETAILED) break;
        }
      }
      if (detailed.length <= MAX_DETAILED) for (const row of detailed) {
        const position = rowPosition(row);
        if (typeof row.image === "string" && row.image) billboards.add({ position, image: row.image, width: 32, height: 32, pixelOffset: IMAGE_OFFSET });
        if (showLabels && typeof row.label === "string" && row.label) labels.add({
          position, text: row.label, font: "12px sans-serif", fillColor: colorOf(row.color), style: LabelStyle.FILL,
          showBackground: true, backgroundColor: LABEL_BACKGROUND, pixelOffset: POINT_OFFSET,
        });
      }
      drawn = { rows, showLabels, grouped, area, cell };
      scene.requestRender();
    };
    const schedule = () => { if (!timer) timer = window.setTimeout(draw, Math.max(drawnAt + REDRAW_MS - performance.now(), 0)); };
    redraw.current = schedule;
    schedule();
    const sensitivity = camera.percentageChanged;
    camera.percentageChanged = Math.min(sensitivity, 0.2);
    const stops = [camera.moveEnd.addEventListener(schedule), camera.changed.addEventListener(schedule), scene.morphComplete.addEventListener(schedule)];
    return () => {
      window.clearTimeout(timer);
      redraw.current = () => undefined;
      for (const stop of stops) stop();
      if (viewer.isDestroyed()) return;
      camera.percentageChanged = sensitivity;
      for (const collection of [points, billboards, labels]) scene.primitives.remove(collection);
    };
  }, [viewer]);

  useEffect(() => { redraw.current(); }, [rows, showLabels, grouped]);

  // Clicking a bubble zooms onto the points it gathers.
  useEffect(() => {
    if (!viewer || !grouped || !interactive) return;
    const handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((event: ScreenSpaceEventHandler.PositionedEvent) => {
      const id = (viewer.scene.pick(event.position) as { id?: unknown } | undefined)?.id;
      if (!isBubble(id)) return;
      flyToGroup(viewer, id.locationGroup);
    }, ScreenSpaceEventType.LEFT_CLICK);
    return () => handler.destroy();
  }, [viewer, grouped, interactive]);

  return null;
}

const rowPosition = (row: Row) => Cartesian3.fromDegrees(row.longitude as number, row.latitude as number, typeof row.altitude === "number" ? row.altitude : 0);
