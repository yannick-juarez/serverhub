import { memo, useEffect, useMemo, useRef } from "react";
import { useCesium } from "resium";
import {
  BillboardCollection, Cartesian3, Color, PointPrimitiveCollection, SceneMode,
  ScreenSpaceEventHandler, ScreenSpaceEventType, VerticalOrigin,
} from "cesium";
import type { LocationImageStyle, Row } from "../../../api/graphs";
import { covers, groupLocations, isInArea, type Area, type LocationGroup } from "../location-groups";
import { imageOf, imageRows, isBeyondHorizon, isOnePlace, pickPictured, pictureSize } from "../location-images";
import { reducedImage } from "../../../api/graph-images";
import { areaInView, degreesFor, flyToGroup } from "../view-area";
import { bubbleCanvas, locationColor } from "./location-style";
import { cardScale, imageCard } from "./location-image-card";

/** Images drawn at once per source: past it, the smallest groups are points. */
const MAX_IMAGES = 150;
const MAX_LOADING = 8;
const MAX_LOADED = 500;
const REDRAW_MS = 120;
/** Cesium never takes an image out of a collection's texture: past this many, the collection is replaced. */
const MAX_UPLOADED = 500;
/** An image that failed (webcam offline) is asked again after this. */
const RETRY_MS = 60_000;

type Loaded = { image: HTMLImageElement | null; at: number };
type ImageGroup = { imageGroup: LocationGroup; owner: object };

/** Draws one source as framed images, gathered or not. Images load a few at a time, only for what is in view. */
export default memo(function LocationImages({ rows, style, grouped, interactive, onSelect }: {
  rows: Row[]; style: LocationImageStyle; grouped: boolean; interactive: boolean;
  /** Every row at the place clicked. */
  onSelect: (rows: Row[]) => void;
}) {
  const { viewer } = useCesium();
  const { shape, size, caption, withoutImage } = style;
  const drawnRows = useMemo(() => imageRows(rows, withoutImage), [rows, withoutImage]);
  const latest = useRef({ rows: drawnRows, style, grouped, interactive, onSelect });
  latest.current = { rows: drawnRows, style, grouped, interactive, onSelect };
  const redraw = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!viewer) return;
    const { scene, camera } = viewer;
    const owner = {};
    const points = scene.primitives.add(new PointPrimitiveCollection()) as PointPrimitiveCollection;
    let billboards = scene.primitives.add(new BillboardCollection({ scene })) as BillboardCollection;
    const uploaded = new Set<string>();
    const images = new Map<string, Loaded>();
    const loading = new Map<string, HTMLImageElement>();
    let groups: { rows: Row[]; grouped: boolean; cell: number; area: Area; list: LocationGroup[] } | null = null;
    let drawn = "";
    let hovered: Row | null = null;
    let timer = 0;
    let drawnAt = -Infinity;

    const load = (url: string) => {
      const image = new Image();
      loading.set(url, image);
      const done = (result: HTMLImageElement | null) => {
        loading.delete(url);
        if (images.size >= MAX_LOADED) images.delete(images.keys().next().value!);
        images.set(url, { image: result, at: performance.now() });
        schedule();
      };
      image.onload = () => done(image);
      image.onerror = () => done(null);
      image.src = url;
    };

    const currentGroups = (): LocationGroup[] => {
      const { rows, grouped, style } = latest.current;
      const cell = grouped ? Math.min(Math.max(2 ** Math.ceil(Math.log2(degreesFor(viewer, pictureSize(style).width))), 2 ** -18), 32) : 0;
      if (groups && groups.rows === rows && groups.grouped === grouped && groups.cell === cell && covers(groups.area, areaInView(viewer, 0))) return groups.list;
      const area = areaInView(viewer, 0.5);
      const list = grouped ? groupLocations(rows, area, cell) : rows.flatMap((row): LocationGroup[] => {
        const [longitude, latitude] = [row.longitude as number, row.latitude as number];
        return isInArea(area, longitude, latitude) ? [{ count: 1, longitude, latitude, altitude: typeof row.altitude === "number" ? row.altitude : 0,
          color: row.color, row, bounds: { west: longitude, east: longitude, south: latitude, north: latitude } }] : [];
      });
      groups = { rows, grouped, cell, area, list };
      return list;
    };

    const draw = () => {
      timer = 0;
      if (viewer.isDestroyed()) return;
      drawnAt = performance.now();
      const { style } = latest.current;
      // Images ignore the depth, or the globe would cut them: those behind it are left out here.
      const eye = scene.mode === SceneMode.SCENE3D ? camera.positionWC : null;
      const placed = currentGroups().map((group) => ({ group, position: Cartesian3.fromDegrees(group.longitude, group.latitude, group.altitude) }))
        .filter(({ position }) => !eye || !isBeyondHorizon(eye, position))
        // The nearest to the viewer (south) last, over the others.
        .sort((a, b) => b.group.latitude - a.group.latitude);
      const pictured = pickPictured(placed.map(({ group }) => group), MAX_IMAGES);
      const width = pictureSize(style).width * cardScale() > 256 ? 512 : 256;
      const items = placed.map(({ group, position }) => {
        if (!pictured.has(group)) return { group, position, card: null };
        const url = reducedImage(imageOf(group.row), width);
        const loaded = images.get(url);
        const failed = loaded && !loaded.image && performance.now() - loaded.at > RETRY_MS;
        if ((!loaded || failed) && !loading.has(url) && loading.size < MAX_LOADING) load(url);
        if (!loaded?.image) return { group, position, card: null };
        // Last used, last dropped.
        images.delete(url);
        images.set(url, loaded);
        const named = style.caption === "below" || style.caption === "hover" && hovered === group.row;
        const label = named && typeof group.row.label === "string" ? group.row.label : "";
        return { group, position, card: imageCard(url, loaded.image, style, group.count, label) };
      });
      const hoveredItem = items.findIndex(({ group }) => group.row === hovered);
      if (hoveredItem >= 0) items.push(...items.splice(hoveredItem, 1));

      const signature = JSON.stringify(items.map(({ group, card }) => [card?.id ?? String(group.color), group.count, group.longitude, group.latitude, group.altitude]));
      if (signature === drawn) return;
      drawn = signature;
      if (uploaded.size > MAX_UPLOADED) {
        scene.primitives.remove(billboards);
        billboards = scene.primitives.add(new BillboardCollection({ scene })) as BillboardCollection;
        uploaded.clear();
      }
      points.removeAll();
      billboards.removeAll();
      for (const { group, position, card } of items) {
        const id: ImageGroup = { imageGroup: group, owner };
        const color = locationColor(group.color);
        if (card) {
          uploaded.add(card.id);
          billboards.add({ position, id, width: card.width, height: card.height, verticalOrigin: VerticalOrigin.BOTTOM, disableDepthTestDistance: Number.POSITIVE_INFINITY })
            .setImage(card.id, card.canvas);
        } else if (group.count > 1) {
          const bubble = bubbleCanvas(group.count, color);
          uploaded.add(bubble.id);
          billboards.add({ position, id, disableDepthTestDistance: Number.POSITIVE_INFINITY }).setImage(bubble.id, bubble.canvas);
        } else points.add({ position, id, pixelSize: 10, color, outlineColor: Color.WHITE, outlineWidth: 2 });
      }
      scene.requestRender();
    };
    const schedule = () => { if (!timer) timer = window.setTimeout(draw, Math.max(drawnAt + REDRAW_MS - performance.now(), 0)); };
    redraw.current = schedule;
    schedule();

    const groupAt = (position: ScreenSpaceEventHandler.PositionedEvent["position"]): LocationGroup | null => {
      const id = (scene.pick(position) as { id?: Partial<ImageGroup> } | undefined)?.id;
      return id && id.owner === owner && id.imageGroup ? id.imageGroup : null;
    };
    const handler = new ScreenSpaceEventHandler(scene.canvas);
    handler.setInputAction((event: ScreenSpaceEventHandler.PositionedEvent) => {
      if (!latest.current.interactive) return;
      const group = groupAt(event.position);
      if (!group) return;
      if (group.count === 1) latest.current.onSelect([group.row]);
      else if (isOnePlace(group)) latest.current.onSelect(latest.current.rows.filter((row) => isInArea(group.bounds, row.longitude as number, row.latitude as number)));
      else flyToGroup(viewer, group);
    }, ScreenSpaceEventType.LEFT_CLICK);
    let hoverTimer = 0;
    handler.setInputAction((event: ScreenSpaceEventHandler.MotionEvent) => {
      if (latest.current.style.caption !== "hover") return;
      const position = event.endPosition.clone();
      // Picking draws the scene again: not at every move of the mouse.
      window.clearTimeout(hoverTimer);
      hoverTimer = window.setTimeout(() => {
        if (viewer.isDestroyed()) return;
        const row = groupAt(position)?.row ?? null;
        if (row !== hovered) { hovered = row; schedule(); }
      }, 60);
    }, ScreenSpaceEventType.MOUSE_MOVE);

    const sensitivity = camera.percentageChanged;
    camera.percentageChanged = Math.min(sensitivity, 0.2);
    const stops = [camera.moveEnd.addEventListener(schedule), camera.changed.addEventListener(schedule), scene.morphComplete.addEventListener(schedule)];
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(hoverTimer);
      redraw.current = () => undefined;
      for (const image of loading.values()) { image.onload = image.onerror = null; image.src = ""; }
      for (const stop of stops) stop();
      handler.destroy();
      if (viewer.isDestroyed()) return;
      camera.percentageChanged = sensitivity;
      scene.primitives.remove(points);
      scene.primitives.remove(billboards);
    };
  }, [viewer]);

  useEffect(() => { redraw.current(); }, [drawnRows, shape, size, caption, grouped]);
  return null;
});
