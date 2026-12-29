import type { LocationImageStyle, Row } from "../../api/graphs";
import type { LocationGroup } from "./location-groups";

export const imageOf = (row: Row): string => typeof row.image === "string" ? row.image : "";

/** Only web links open: a row could hold `javascript:`. */
export function webLink(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch { return null; }
}

/** Width and height of the picture itself, in CSS pixels. */
const DIMENSIONS: Record<LocationImageStyle["size"], [width: number, height: number]> = { small: [64, 48], medium: [96, 72], large: [144, 108] };
export function pictureSize({ shape, size }: LocationImageStyle): { width: number; height: number } {
  const [width, height] = DIMENSIONS[size];
  return shape === "card" ? { width, height } : { width: height, height };
}

/** The part of an image that fills a frame, cut evenly on both sides. */
export function coverCrop(image: { width: number; height: number }, frame: { width: number; height: number }): { x: number; y: number; width: number; height: number } {
  const scale = Math.min(image.width / frame.width, image.height / frame.height);
  const width = frame.width * scale;
  const height = frame.height * scale;
  return { x: (image.width - width) / 2, y: (image.height - height) / 2, width, height };
}

/** The rows drawn, those with an image first: a group shows its first row, so it shows an image as soon as it has one. */
export function imageRows(rows: Row[], withoutImage: LocationImageStyle["withoutImage"]): Row[] {
  const located = rows.filter((row) => Number.isFinite(row.latitude) && Number.isFinite(row.longitude));
  const withImage = located.filter(imageOf);
  return withoutImage === "hide" || withImage.length === located.length ? withImage : [...withImage, ...located.filter((row) => !imageOf(row))];
}

/** Which groups get their image, the others being points: the largest first, `limit` at most. */
export function pickPictured(groups: LocationGroup[], limit: number): Set<LocationGroup> {
  const pictured = groups.filter((group) => imageOf(group.row));
  return new Set(pictured.length <= limit ? pictured : pictured.sort((a, b) => b.count - a.count).slice(0, limit));
}

/** Rows this close (in degrees, about 10 m) stay together however near the camera comes: a click lists them instead of zooming. */
const SAME_PLACE_DEGREES = 0.0001;
export const isOnePlace = ({ bounds }: LocationGroup): boolean => bounds.north - bounds.south <= SAME_PLACE_DEGREES && bounds.east - bounds.west <= SAME_PLACE_DEGREES;

type Point = { x: number; y: number; z: number };
const EARTH: Point = { x: 6378137, y: 6378137, z: 6356752.314245179 };
/** Whether the globe itself hides a point from the camera (Earth-fixed metres), in the space where the ellipsoid is a unit sphere. */
export function isBeyondHorizon(camera: Point, point: Point): boolean {
  const eye = { x: camera.x / EARTH.x, y: camera.y / EARTH.y, z: camera.z / EARTH.z };
  const ray = { x: point.x / EARTH.x - eye.x, y: point.y / EARTH.y - eye.y, z: point.z / EARTH.z - eye.z };
  const horizon = eye.x ** 2 + eye.y ** 2 + eye.z ** 2 - 1;
  const towards = -(ray.x * eye.x + ray.y * eye.y + ray.z * eye.z);
  // A camera on or under the ground sees what is around it.
  if (horizon <= 0) return towards > 0;
  return towards > horizon && towards ** 2 / (ray.x ** 2 + ray.y ** 2 + ray.z ** 2) > horizon;
}
