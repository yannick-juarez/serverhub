import { CallbackPositionProperty, Cartesian3, JulianDate, ReferenceFrame } from "cesium";
import type { TrajectoryRow } from "../../api/graphs";
import { trajectoryPositionAt } from "./trajectories";

const UNIX_EPOCH = JulianDate.fromDate(new Date(0));

/** The position of a trajectory at any time, decimals of a millisecond kept: its speed and heading are measured between close instants. */
export const trajectoryPositionProperty = (row: TrajectoryRow) => new CallbackPositionProperty((time, result) => {
  const point = time ? trajectoryPositionAt(row, JulianDate.secondsDifference(time, UNIX_EPOCH) * 1000) : null;
  return point ? Cartesian3.fromDegrees(point.longitude, point.latitude, point.altitude, undefined, result) : undefined;
}, false, ReferenceFrame.FIXED);

export const trajectoryPathPositions = (row: TrajectoryRow) =>
  Cartesian3.fromDegreesArrayHeights(row.path.flatMap(([, latitude, longitude, altitude]) => [longitude, latitude, altitude]));
