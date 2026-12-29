import assert from "node:assert/strict";
import test from "node:test";
import { CallbackPositionProperty, Cartesian3, JulianDate, Matrix3, Quaternion, ReferenceFrame, VelocityOrientationProperty } from "cesium";
import type { TrajectoryRow } from "../src/api/graphs";
import { attitudeAt, headingText, pitchText } from "../src/apps/globe/attitude";
import { trajectoryPositionAt } from "../src/apps/globe/trajectories";

const START = JulianDate.fromIso8601("2026-01-15T14:00:00Z");
const at = (seconds: number) => JulianDate.addSeconds(START, seconds, new JulianDate());
const property = (path: TrajectoryRow["path"]) => new CallbackPositionProperty((time) => {
  const point = trajectoryPositionAt({ path, start: null, durationSeconds: path[path.length - 1][0], loop: false }, JulianDate.secondsDifference(time!, START) * 1000);
  return point ? Cartesian3.fromDegrees(point.longitude, point.latitude, point.altitude) : undefined;
}, false, ReferenceFrame.FIXED);
const close = (actual: number, expected: number, tolerance: number) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

test("the heading is clockwise from north, the pitch above the horizon", () => {
  for (const [latitude, longitude, heading] of [[0.01, 0, 0], [0, 0.01, 90], [-0.01, 0, 180], [0, -0.01, 270]]) {
    const attitude = attitudeAt(property([[0, 0, 0, 1000], [10, latitude, longitude, 1000]]), at(5))!;
    close(Math.abs(((attitude.heading - heading + 540) % 360) - 180), 0, 0.1);
    close(attitude.pitch, 0, 0.1);
  }
  close(attitudeAt(property([[0, 45, 5, 0], [10, 45, 5, 100]]), at(5))!.pitch, 90, 0.1);
  assert.ok(attitudeAt(property([[0, 0, 0, 1000], [10, 0.01, 0, 500]]), at(5))!.pitch < -20);
});

test("it is where the model points on the globe", () => {
  const position = property([[0, 34.6, -115, 1000], [20, 34.61, -114.99, 1400], [40, 34.6, -114.97, 1200]]);
  for (const seconds of [5, 18, 31]) {
    const { heading, pitch } = attitudeAt(position, at(seconds))!;
    const nose = Matrix3.getColumn(Matrix3.fromQuaternion(new VelocityOrientationProperty(position).getValue(at(seconds)) as Quaternion), 0, new Cartesian3());
    const origin = position.getValue(at(seconds))!;
    const ahead = attitudeAt({ getValue: (time: JulianDate) => Cartesian3.add(origin, Cartesian3.multiplyByScalar(nose, JulianDate.secondsDifference(time, at(seconds)), new Cartesian3()), new Cartesian3()) } as never, at(seconds))!;
    close(heading, ahead.heading, 0.2); close(pitch, ahead.pitch, 0.2);
  }
});

test("no attitude when it hovers or outside its dates, one at the first and last instants", () => {
  const position = property([[0, 10, 10, 50], [10, 10.001, 10, 50]]);
  assert.ok(attitudeAt(position, at(0)));
  assert.ok(attitudeAt(position, at(10)));
  assert.equal(attitudeAt(position, at(20)), null);
  assert.equal(attitudeAt(property([[0, 10, 10, 50], [10, 10, 10, 50]]), at(5)), null);
});

test("readouts", () => {
  assert.equal(headingText(4.6), "005° N");
  assert.equal(headingText(359.7), "000° N");
  assert.equal(headingText(225), "225° SW");
  assert.equal(pitchText(3.2), "+3°");
  assert.equal(pitchText(-12), "−12°");
  assert.equal(pitchText(-0.2), "0°");
});
