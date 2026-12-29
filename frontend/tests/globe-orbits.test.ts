import assert from "node:assert/strict";
import test from "node:test";
import { behindEarth, pickNearest, readOrbitPathLimit } from "../src/apps/globe/orbits";

const at = (id: string, closeness: number) => ({ id, closeness });

test("the nearest objects get their orbit", () => {
  assert.deepEqual([...pickNearest([at("far", 0.1), at("near", 0.9), at("mid", 0.5)], 2, new Set())].sort(), ["mid", "near"]);
  assert.equal(pickNearest([at("a", 1)], 300, new Set()).size, 1);
});

test("orbits drawn stay while just past the limit, and go beyond", () => {
  const objects = Array.from({ length: 20 }, (_, rank) => at(`o${rank}`, 1 - rank / 100));
  const picked = pickNearest(objects, 10, new Set(["o11", "o12"]));
  assert.equal(picked.size, 10);
  assert.ok(picked.has("o11"), "rank 12 of 10 + 20 %");
  assert.ok(!picked.has("o12"));
  assert.ok(!picked.has("o9"), "leaves its place to the one already drawn");
});

test("objects on the other side of the Earth are not seen", () => {
  const eye = { x: 2e7, y: 0, z: 0 };
  assert.equal(behindEarth(eye, { x: 6.9e6, y: 0, z: 0 }), false, "in front");
  assert.equal(behindEarth(eye, { x: -6.9e6, y: 0, z: 0 }), true, "behind");
  assert.equal(behindEarth(eye, { x: 0, y: 6.9e6, z: 0 }), false, "at the edge, above the horizon");
  assert.equal(behindEarth({ x: 7e6, y: 0, z: 0 }, { x: 8e6, y: 0, z: 0 }), false, "above a low camera");
});

test("an unknown saved limit falls back to the first one", () => {
  assert.equal(readOrbitPathLimit({ getItem: () => "3000" }), 3000);
  assert.equal(readOrbitPathLimit({ getItem: () => "999" }), 300);
  assert.equal(readOrbitPathLimit(undefined), 300);
});
