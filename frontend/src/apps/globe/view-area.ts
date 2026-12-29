import { Cartesian3, Math as CesiumMath, PerspectiveFrustum, Rectangle, SceneMode, type Viewer } from "cesium";
import type { Area, LocationGroup } from "./location-groups";

export const METERS_PER_DEGREE = 111_320;
export const WORLD: Area = { west: -180, south: -90, east: 180, north: 90 };

/** The part of the globe in view and as much around it as `padding` (a share of its size): small moves need no redraw. */
export function areaInView(viewer: Viewer, padding: number): Area {
  const view = viewer.camera.computeViewRectangle();
  if (!view) return WORLD;
  const width = CesiumMath.toDegrees(Rectangle.computeWidth(view));
  const south = CesiumMath.toDegrees(view.south);
  const north = CesiumMath.toDegrees(view.north);
  const padY = (north - south) * padding;
  const vertical = { south: Math.max(south - padY, -90), north: Math.min(north + padY, 90) };
  if (width * (1 + padding * 2) >= 360) return { ...WORLD, ...vertical };
  const wrap = (longitude: number) => (longitude + 540) % 360 - 180;
  return { ...vertical, west: wrap(CesiumMath.toDegrees(view.west) - width * padding), east: wrap(CesiumMath.toDegrees(view.east) + width * padding) };
}

/** Degrees of latitude that `pixels` cover at the centre of the view. */
export function degreesFor(viewer: Viewer, pixels: number): number {
  const { camera, scene } = viewer;
  const height = Math.max(scene.canvas.clientHeight, 1);
  const metersPerPixel = scene.mode === SceneMode.SCENE2D ? camera.getMagnitude() / Math.max(scene.canvas.clientWidth, height)
    : 2 * Math.max(camera.positionCartographic.height, 1) * Math.tan((camera.frustum instanceof PerspectiveFrustum ? camera.frustum.fovy ?? 1 : 1) / 2) / height;
  return metersPerPixel * pixels / METERS_PER_DEGREE;
}

/** Zooms onto the points a group gathers: from far enough to frame them, and always from closer than now. */
export function flyToGroup(viewer: Viewer, { bounds, longitude, latitude }: LocationGroup): void {
  const spread = Math.max(bounds.north - bounds.south, (bounds.east - bounds.west) * Math.cos(CesiumMath.toRadians(latitude)));
  const height = Math.min(Math.max(spread * METERS_PER_DEGREE * 1.6, 300), viewer.camera.positionCartographic.height / 2);
  const middle = spread > 0 ? { longitude: (bounds.west + bounds.east) / 2, latitude: (bounds.south + bounds.north) / 2 } : { longitude, latitude };
  viewer.camera.flyTo({ destination: Cartesian3.fromDegrees(middle.longitude, middle.latitude, height), duration: 0.8 });
}
