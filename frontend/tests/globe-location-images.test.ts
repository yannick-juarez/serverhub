import assert from "node:assert/strict";
import { test } from "node:test";
import { groupLocations } from "../src/apps/globe/location-groups";
import { coverCrop, imageRows, isBeyondHorizon, isOnePlace, pickPictured, pictureSize, webLink } from "../src/apps/globe/location-images";
import { reducedImage } from "../src/api/graph-images";

const WORLD = { west: -180, south: -90, east: 180, north: 90 };
const row = (longitude: number, latitude: number, image = "", key = `${longitude},${latitude}`) => ({ key, longitude, latitude, altitude: null, image, color: "" });

test("only images signed by a graph are asked reduced", () => {
  assert.equal(reducedImage("/api/graph-photos/a.b", 256), "/api/graph-photos/a.b?w=256");
  assert.equal(reducedImage("data:image/png;base64,AA", 256), "data:image/png;base64,AA");
});

test("only web links open", () => {
  assert.equal(webLink("https://example.test/a"), "https://example.test/a");
  for (const value of ["javascript:alert(1)", "data:text/html,x", "nothing", "", null]) assert.equal(webLink(value), null);
});

test("an image fills its frame, cut on both sides", () => {
  assert.deepEqual(coverCrop({ width: 400, height: 100 }, { width: 100, height: 100 }), { x: 150, y: 0, width: 100, height: 100 });
  assert.deepEqual(coverCrop({ width: 100, height: 400 }, { width: 100, height: 100 }), { x: 0, y: 150, width: 100, height: 100 });
  assert.deepEqual(pictureSize({ shape: "circle", size: "small", caption: "none", withoutImage: "point" }), { width: 48, height: 48 });
});

test("a group shows an image as soon as one of its rows has one", () => {
  const rows = [row(2, 48), row(2.0001, 48, "/x"), row(20, 10), { ...row(1, 1, "/y"), latitude: Number.NaN }];
  assert.equal(imageRows(rows, "hide").length, 1);
  const shown = imageRows(rows, "point");
  assert.equal(shown.length, 3);
  const groups = groupLocations(shown, WORLD, 1);
  assert.deepEqual(groups.map((group) => [group.count, group.row.image]).sort(), [[1, ""], [2, "/x"]]);
});

test("past the limit, the largest groups keep their image", () => {
  const groups = groupLocations([row(0, 0, "/a", "1"), row(0, 0, "/a", "2"), row(40, 0, "/b"), row(80, 0)], WORLD, 1);
  assert.deepEqual([...pickPictured(groups, 1)].map((group) => group.row.image), ["/a"]);
  assert.equal(pickPictured(groups, 9).size, 2);
});

test("rows at one place are listed, others are zoomed on", () => {
  assert.equal(isOnePlace(groupLocations([row(2, 48, "", "a"), row(2, 48, "", "b")], WORLD, 1)[0]), true);
  assert.equal(isOnePlace(groupLocations([row(2, 48), row(2.01, 48)], WORLD, 1)[0]), false);
});

test("the globe hides its far side", () => {
  const camera = { x: 20_000_000, y: 0, z: 0 };
  assert.equal(isBeyondHorizon(camera, { x: 6378137, y: 0, z: 0 }), false);
  assert.equal(isBeyondHorizon(camera, { x: -6378137, y: 0, z: 0 }), true);
  assert.equal(isBeyondHorizon(camera, { x: 0, y: 6378137, z: 0 }), true);
});
