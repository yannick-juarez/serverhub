import { Cartesian3, Ellipsoid, JulianDate, Math as CesiumMath, type PositionProperty } from "cesium";

/** Where an object points, in degrees: `heading` clockwise from true north (0–360), `pitch` above the horizon. */
export type Attitude = { heading: number; pitch: number };

const HALF_STEP_SECONDS = 0.05;
/** Slower than this (m/s) it hovers: its movement no longer says where it points. */
const MIN_SPEED = 0.05;

/**
 * The attitude along its movement, as its model is turned on the globe (VelocityOrientationProperty). Null when it does
 * not move or is outside its dates. The roll is not known: positions alone do not tell it.
 */
export function attitudeAt(position: PositionProperty, time: JulianDate): Attitude | null {
  const at = (seconds: number) => position.getValue(JulianDate.addSeconds(time, seconds, new JulianDate()), new Cartesian3());
  const now = at(0);
  if (!now) return null;
  // At the first and last instants of a flight there is one side only.
  const before = at(-HALF_STEP_SECONDS), after = at(HALF_STEP_SECONDS);
  if (!before && !after) return null;
  const move = Cartesian3.subtract(after ?? now, before ?? now, new Cartesian3());
  const seconds = before && after ? 2 * HALF_STEP_SECONDS : HALF_STEP_SECONDS;
  const distance = Cartesian3.magnitude(move);
  if (distance / seconds < MIN_SPEED) return null;
  const up = Ellipsoid.WGS84.geodeticSurfaceNormal(now, new Cartesian3());
  const east = Cartesian3.normalize(Cartesian3.cross(Cartesian3.UNIT_Z, up, new Cartesian3()), new Cartesian3());
  const north = Cartesian3.cross(up, east, new Cartesian3());
  return {
    heading: CesiumMath.toDegrees(CesiumMath.zeroToTwoPi(Math.atan2(Cartesian3.dot(move, east), Cartesian3.dot(move, north)))),
    pitch: CesiumMath.toDegrees(Math.asin(CesiumMath.clamp(Cartesian3.dot(move, up) / distance, -1, 1))),
  };
}

const POINTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
/** "072° E": three digits, as on a compass. */
export const headingText = (heading: number) =>
  `${String(Math.round(heading) % 360).padStart(3, "0")}° ${POINTS[Math.round(heading / 45) % 8]}`;
export const pitchText = (pitch: number) => {
  const degrees = Math.round(pitch);
  return `${degrees > 0 ? "+" : degrees < 0 ? "−" : ""}${Math.abs(degrees)}°`;
};
