import { memo, useEffect, useRef } from "react";
import { useCesium } from "resium";
import {
  BillboardCollection, Cartesian3, Color, Event, GeographicTilingScheme, ImageryLayer, Math as CesiumMath, Rectangle, SceneMode,
  type ImageryProvider,
} from "cesium";
import { isInArea } from "../location-groups";
import { ARROW_SPACING, arrowSize, arrowSpacing, layerBounds, layerLevel, layerMoment, layerPalette, layerStep, paintLayer, sampleLayer, type GlobeLayer } from "../layers";
import { layerDisplay, type LayerDisplay } from "../layer-display";
import { areaInView, degreesFor } from "../view-area";

/** Pixels painted per cell of the grid at most; the GPU smooths the rest. */
const PIXELS_PER_CELL = 8;
const MAX_WIDTH = 1440;
const MAX_HEIGHT = 720;
/** A new picture replaces the previous one once loaded, or after this long while the map itself is still loading. */
const SWAP_MS = 1000;
/** How often arrows may be placed again while the timeline or the camera moves. */
const REDRAW_MS = 80;
/** Arrows would crowd at the poles, where the grid's columns meet. */
const LAST_LATITUDE = 86;

/** A single picture over `rectangle`, given as a canvas: nothing to encode or download, unlike SingleTileImageryProvider. */
function canvasProvider(canvas: HTMLCanvasElement, rectangle: Rectangle): ImageryProvider {
  return {
    rectangle, tileWidth: canvas.width, tileHeight: canvas.height, minimumLevel: 0, maximumLevel: 0, hasAlphaChannel: true,
    tilingScheme: new GeographicTilingScheme({ rectangle, numberOfLevelZeroTilesX: 1, numberOfLevelZeroTilesY: 1 }),
    errorEvent: new Event(), credit: undefined, proxy: undefined, tileDiscardPolicy: undefined,
    getTileCredits: () => [], requestImage: () => Promise.resolve(canvas), pickFeatures: () => undefined,
  } as unknown as ImageryProvider;
}

/** The layer as a heat map laid on the ground, under the points and labels. */
function LayerHeatmap({ layer, step }: { layer: GlobeLayer; step: number | null }) {
  const { viewer } = useCesium();
  const latest = useRef(step);
  latest.current = step;
  const redraw = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!viewer) return;
    const { imageryLayers, scene } = viewer;
    const { nx, ny } = layer.grid;
    const width = Math.min(nx * PIXELS_PER_CELL, MAX_WIDTH);
    const height = Math.min(ny * PIXELS_PER_CELL, MAX_HEIGHT);
    const bounds = layerBounds(layer.grid);
    const rectangle = Rectangle.fromDegrees(bounds.west, bounds.south, bounds.east, bounds.north);
    const palette = layerPalette(layer.style);
    let shown: { picture: ImageryLayer; step: number } | null = null;
    let loading: { picture: ImageryLayer; step: number; stop: () => void } | null = null;
    const remove = (picture: ImageryLayer) => { if (!viewer.isDestroyed()) imageryLayers.remove(picture, true); };
    const update = () => {
      if (viewer.isDestroyed()) return;
      const wanted = latest.current;
      if (wanted === null) {
        if (loading) { loading.stop(); remove(loading.picture); loading = null; }
        if (shown) { remove(shown.picture); shown = null; }
        scene.requestRender();
        return;
      }
      // One at a time: the time reached meanwhile is drawn next.
      if (loading || shown?.step === wanted) return;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) return;
      const image = context.createImageData(width, height);
      paintLayer(layer, layerMoment(layer, wanted), palette, width, height, image.data);
      context.putImageData(image, 0, 0);
      // Loaded unseen, then swapped in one frame: no blink, and never two of them on top of each other.
      const picture = new ImageryLayer(canvasProvider(canvas, rectangle), { alpha: 0 });
      imageryLayers.add(picture);
      let frames = 0;
      const addedAt = performance.now();
      const stop = scene.postRender.addEventListener(() => {
        frames++;
        if (frames < 2 || (!scene.globe.tilesLoaded && performance.now() - addedAt < SWAP_MS)) { scene.requestRender(); return; }
        stop();
        loading = null;
        picture.alpha = layer.style.opacity;
        if (shown) remove(shown.picture);
        shown = { picture, step: wanted };
        scene.requestRender();
        update();
      });
      loading = { picture, step: wanted, stop };
      scene.requestRender();
    };
    redraw.current = update;
    update();
    return () => {
      redraw.current = () => undefined;
      loading?.stop();
      if (loading) remove(loading.picture);
      if (shown) remove(shown.picture);
    };
  }, [viewer, layer]);

  useEffect(() => { redraw.current(); }, [step]);
  return null;
}

/** A white arrow pointing up, tinted by each billboard; its dark edge keeps it readable on light ground. */
let arrow: HTMLCanvasElement | null = null;
function arrowCanvas(): HTMLCanvasElement {
  if (arrow) return arrow;
  arrow = document.createElement("canvas");
  arrow.width = arrow.height = 64;
  const context = arrow.getContext("2d");
  if (!context) return arrow;
  const draw = (color: string, extra: number) => {
    context.strokeStyle = color;
    context.lineWidth = 6 + extra;
    context.beginPath();
    context.moveTo(32, 58);
    context.lineTo(32, 10);
    context.moveTo(18, 25);
    context.lineTo(32, 8);
    context.lineTo(46, 25);
    context.stroke();
  };
  context.lineCap = context.lineJoin = "round";
  draw("rgba(0,0,0,0.55)", 5);
  draw("#fff", 0);
  return arrow;
}

/** The layer as arrows, as many as fit on screen at any zoom, longer and further up the gradient with the speed. */
function LayerArrows({ layer, step, white }: { layer: GlobeLayer; step: number | null; /** Over the heat map, which already gives the speed: the same colours would not show. */ white: boolean }) {
  const { viewer } = useCesium();
  const latest = useRef(step);
  latest.current = step;
  const redraw = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!viewer) return;
    const { scene, camera } = viewer;
    const arrows = scene.primitives.add(new BillboardCollection({ scene })) as BillboardCollection;
    const palette = layerPalette({ ...layer.style, fade: false });
    const colors = Array.from({ length: 256 }, (_, index) => white ? Color.WHITE : Color.fromBytes(palette[index * 4], palette[index * 4 + 1], palette[index * 4 + 2], Math.round(layer.style.opacity * 255)));
    let timer = 0;
    let drawnAt = -Infinity;
    const draw = () => {
      timer = 0;
      if (viewer.isDestroyed()) return;
      drawnAt = performance.now();
      arrows.removeAll();
      scene.requestRender();
      const time = latest.current;
      if (time === null) return;
      const moment = layerMoment(layer, time);
      const area = areaInView(viewer, 0.2);
      const spacing = arrowSpacing(degreesFor(viewer, ARROW_SPACING), layer.style.density);
      const is3D = scene.mode === SceneMode.SCENE3D;
      for (let row = Math.ceil(Math.max(area.south, -LAST_LATITUDE) / spacing); row * spacing <= Math.min(area.north, LAST_LATITUDE); row++) {
        const latitude = row * spacing;
        const cos = Math.cos(CesiumMath.toRadians(latitude));
        const sin = Math.sin(CesiumMath.toRadians(latitude));
        const around = Math.max(Math.round(360 * cos / spacing), 4);
        const place = (longitude: number) => {
          const u = sampleLayer(layer, moment, 0, longitude, latitude);
          const v = sampleLayer(layer, moment, 1, longitude, latitude);
          const speed = Math.hypot(u, v);
          if (!(speed > 0) || speed < layer.style.min) return;
          const level = layerLevel(layer.style, speed);
          const lambda = CesiumMath.toRadians(longitude);
          const size = arrowSize(level, layer.style.density);
          arrows.add({
            position: Cartesian3.fromDegrees(longitude, latitude),
            color: colors[Math.round(level * 255)], width: size, height: size,
            // On the globe, the arrow follows its real direction in space; on a map, an angle from north.
            ...(is3D ? { alignedAxis: Cartesian3.normalize(new Cartesian3(
              -Math.sin(lambda) * u - sin * Math.cos(lambda) * v, Math.cos(lambda) * u - sin * Math.sin(lambda) * v, cos * v,
            ), new Cartesian3()) } : { rotation: camera.heading - Math.atan2(u, v) }),
          }).setImage("globe-layer-arrow", arrowCanvas());
        };
        // Only the columns in view: zoomed in, going around the Earth would take millions.
        const width = area.west <= area.east ? area.east - area.west : area.east + 360 - area.west;
        const first = Math.ceil((area.west + 180) / 360 * around);
        const count = Math.min(Math.floor(width / 360 * around) + 1, around);
        for (let index = first; index < first + count; index++) {
          const longitude = -180 + (index % around) * 360 / around;
          if (isInArea(area, longitude, latitude)) place(longitude);
        }
      }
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
      scene.primitives.remove(arrows);
    };
  }, [viewer, layer, white]);

  useEffect(() => { redraw.current(); }, [step]);
  return null;
}

/** A Globe layer output at the time of the timeline; nothing outside the period it covers. */
export default memo(function LayerOnGlobe({ layer, cursorMs, chosen }: { layer: GlobeLayer; cursorMs: number; /** Chosen in Globe; else as its graph says. */ chosen?: LayerDisplay }) {
  const step = layerStep(layer, cursorMs);
  const display = layerDisplay(layer, chosen);
  return <>
    {display !== "vectors" && <LayerHeatmap layer={layer} step={step} />}
    {display !== "heatmap" && <LayerArrows layer={layer} step={step} white={display === "both"} />}
  </>;
});
