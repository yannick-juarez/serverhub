import assert from "node:assert/strict";
import test from "node:test";
import { trajectoryColor, trajectoryEvents, trajectoryPositionAt, trajectorySummary } from "../src/apps/globe/trajectories";
import type { TrajectoryRow } from "../src/api/graphs";

const START = Date.parse("2026-01-15T14:00:00Z");
const row = (path: TrajectoryRow["path"], extra: Partial<TrajectoryRow> = {}): TrajectoryRow => {
  const durationSeconds = path[path.length - 1][0];
  return { key: "a", label: "A", category: "Drone", description: "", color: "", start: new Date(START).toISOString(), end: new Date(START + durationSeconds * 1000).toISOString(),
    durationSeconds, distanceKm: 12.5, maxAltitudeM: 100, positions: path.length, path, loop: false, ...extra };
};
const close = (actual: number, expected: number, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

test("a trajectory goes through its positions, and evenly along a straight line sampled unevenly", () => {
  const flight = row([[0, 0, 0, 0], [10, 1, 2, 100], [40, 4, 8, 100]]);
  for (const [seconds, latitude, longitude, altitude] of flight.path) assert.deepEqual(trajectoryPositionAt(flight, START + seconds * 1000), { latitude, longitude, altitude });
  for (const seconds of [3, 17, 33]) {
    const point = trajectoryPositionAt(flight, START + seconds * 1000)!;
    close(point.latitude, seconds / 10); close(point.longitude, seconds / 5);
  }
});

test("outside its dates it is nowhere, unless it repeats", () => {
  const flight = row([[0, 0, 0, 0], [10, 1, 1, 0]]);
  assert.equal(trajectoryPositionAt(flight, START - 1), null);
  assert.equal(trajectoryPositionAt(flight, START + 10_001), null);
  const loop = { ...flight, loop: true };
  close(trajectoryPositionAt(loop, START + 25_000)!.latitude, 0.5);
  close(trajectoryPositionAt(loop, START - 5_000)!.latitude, 0.5);
  close(trajectoryPositionAt({ ...loop, start: null }, 1_000_005_000)!.latitude, 0.5);
});

test("it crosses the antimeridian the short way and never dives below its positions", () => {
  const point = trajectoryPositionAt(row([[0, 0, 179, 0], [10, 0, -179, 0]]), START + 7500)!;
  close(point.longitude, -179.5);
  const takeOff = row([[0, 0, 0, 0], [10, 0, 1, 0], [20, 0, 2, 500], [30, 0, 3, 500]]);
  for (let second = 0; second <= 30; second++) {
    const { altitude } = trajectoryPositionAt(takeOff, START + second * 1000)!;
    assert.ok(altitude >= 0 && altitude <= 500);
  }
});

test("only dated trajectories are events; summary and colour", () => {
  const flight = row([[0, 0, 0, 0], [3900, 1, 1, 0]], { color: "#38bdf8" });
  assert.deepEqual(trajectoryEvents([{ id: "g:o|a", row: flight }, { id: "g:o|b", row: { ...flight, loop: true } }]),
    [{ id: "trajectory:g:o|a", label: "A", color: "#38bdf8", start: START, end: START + 3_900_000 }]);
  assert.equal(trajectorySummary({ ...flight, loop: true }), "Drone · 1 h 5 min · 12.5 km · repeated");
  assert.equal(trajectoryColor({ color: "url(x)" }), "#f97316");
});
