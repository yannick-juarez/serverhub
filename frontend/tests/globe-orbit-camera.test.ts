import assert from "node:assert/strict";
import test from "node:test";
import { Cartesian3, JulianDate } from "cesium";
import type { OrbitRow } from "../src/api/graphs";
import { orbitPositionProperty } from "../src/apps/globe/orbit-position";
import { positionAt } from "../src/apps/globe/orbits";

const iss = {
  key: "25544", name: "ISS", noradId: "25544", cosparId: "1998-067A", epoch: "2026-12-20T12:00:00.123456", orbitClass: "LEO",
  meanMotion: 15.5, eccentricity: 0.0005, inclination: 51.64, raan: 120, argOfPericenter: 80, meanAnomaly: 45,
  bstar: 0.0001, meanMotionDot: 0.0001, meanMotionDdot: 0, periodMinutes: 92.9, apogeeKm: 420, perigeeKm: 410,
} as unknown as OrbitRow;

const PERIOD_S = 5400;
/**
 * The speeds (m/s) Cesium's EntityView measures from positions 1 ms apart, on the page's live clock: it follows Date.now(),
 * so each frame falls on a whole ms, give or take a floating-point error.
 */
function speeds(at: (time: JulianDate) => Cartesian3) {
  const start = JulianDate.fromDate(new Date("2026-12-22T09:00:00.417Z"));
  let low = Infinity, high = 0;
  for (let ms = 0; ms < 60_000; ms += 17) {
    const time = JulianDate.addSeconds(start, PERIOD_S * (ms / 1000 / PERIOD_S), new JulianDate());
    const speed = Cartesian3.distance(at(time), at(JulianDate.addSeconds(time, 0.001, new JulianDate()))) * 1000;
    low = Math.min(low, speed); high = Math.max(high, speed);
  }
  return { low, high };
}

test("the speed the tracking camera derives from an orbit is steady", () => {
  const property = orbitPositionProperty(iss);
  const { low, high } = speeds((time) => property.getValue(time)!);
  assert.ok(low > 7000 && high < 7700 && high - low < 100, `${low} to ${high}`);
});

test("times rounded to 1 ms would make it jump", () => {
  const { low, high } = speeds((time) => { const p = positionAt(iss, JulianDate.toDate(time))!; return new Cartesian3(p.x, p.y, p.z); });
  assert.ok(low < 1000 || high > 14000, `${low} to ${high}`);
});

test("the precise position agrees with the catalogue's", () => {
  const time = JulianDate.fromIso8601("2026-12-22T09:00:00Z");
  const p = positionAt(iss, JulianDate.toDate(time))!;
  assert.ok(Cartesian3.distance(orbitPositionProperty(iss).getValue(time)!, new Cartesian3(p.x, p.y, p.z)) < 5);
});
