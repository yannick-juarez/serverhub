import { CallbackPositionProperty, Cartesian3, JulianDate, ReferenceFrame } from "cesium";
import type { OrbitRow } from "../../api/graphs";
import { positionAtMs } from "./orbits";

/** A Cesium time in ms, decimals kept (JulianDate.toDate drops them). */
const preciseMs = (time: JulianDate) => JulianDate.toDate(time).getTime() + JulianDate.toGregorianDate(time).millisecond % 1;

/** The position of a catalogue object at any time (SGP4), continuous enough for the tracking camera. */
export const orbitPositionProperty = (row: OrbitRow) => new CallbackPositionProperty((time, result) => {
  const point = time ? positionAtMs(row, preciseMs(time)) : null;
  return point ? Cartesian3.fromElements(point.x, point.y, point.z, result) : undefined;
}, false, ReferenceFrame.FIXED);
