import assert from "node:assert/strict";
import { test } from "node:test";
import { circleArea, destination, distance, ringArea, wrapLongitude, type LngLat } from "../src/apps/globe/annotations/geodesy";
import {
  areaOf, formatArea, formatCoordinates, formatDistance, handlesOf, labelOf, lengthOf, mapName, moveHandle, nextName, parseCoordinates, parseMap,
  removeVertex, ringOf, rotateBy, setRotation, serializeMap, shapeFrom, translate, type Annotation,
} from "../src/apps/globe/annotations/model";

const make = (shape: Partial<Annotation> & Pick<Annotation, "kind" | "points">): Annotation =>
  ({ id: "a", name: "A", note: "", color: "#ef4444", details: true, hidden: false, ...shape });
const close = (actual: number, expected: number, tolerance: number) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected} ± ${tolerance}`);

test("distances follow the ellipsoid", () => {
  // Published WGS84 lengths: a degree of latitude at the equator, a degree of longitude on it.
  close(distance([0, 0], [0, 1]), 110574.4, 1);
  close(distance([0, 0], [1, 0]), 111319.5, 1);
  close(distance([179.5, 0], [-179.5, 0]), 111319.5, 1);
  assert.equal(distance([2, 48], [2, 48]), 0);
  close(distance([0, 0], [180, 0]), 20_015_000, 30_000);
});

test("a destination is at the distance asked, in every direction", () => {
  for (const origin of [[2.35, 48.85], [179.9, -20], [0, 0], [10, 85]] as LngLat[]) {
    for (const bearing of [0, 45, 90, 200, 315]) {
      for (const metres of [5, 1000, 900_000]) close(distance(origin, destination(origin, bearing, metres)), metres, 0.01);
    }
  }
});

test("areas, also across 180° and around a pole", () => {
  const box: LngLat[] = [[0, 0], [1, 0], [1, 1], [0, 1]];
  // Published WGS84 area of the degree square on the equator.
  close(ringArea(box) / 1e6, 12308.8, 2);
  close(ringArea([...box].reverse()), ringArea(box), 1);
  close(ringArea(box.map(([lng, lat]) => [wrapLongitude(lng + 179.5), lat])), ringArea(box), 1);
  const cap = Array.from({ length: 360 }, (_, lng): LngLat => [lng - 180, 80]);
  close(ringArea(cap) / circleArea(distance([0, 80], [0, 90])), 1, 0.005);
  const circle = make({ kind: "circle", points: [[2, 48]], radius: 1000 });
  close(areaOf(circle), Math.PI * 1e6, 100);
  close(ringArea(ringOf(circle)) / areaOf(circle), 1, 0.01);
  close(lengthOf(circle) / (2 * Math.PI * 1000), 1, 0.01);
});

test("drawing gives a shape once it has a size", () => {
  assert.equal(shapeFrom("circle", [[0, 0]]), null);
  assert.equal(shapeFrom("circle", [[0, 0], [0, 0]]), null);
  assert.equal(shapeFrom("rectangle", [[0, 0], [0, 5]]), null);
  assert.equal(shapeFrom("polygon", [[0, 0], [1, 0]]), null);
  assert.equal(shapeFrom("measure", [[0, 0], [1, 0]])?.kind, "line");
  assert.deepEqual(shapeFrom("rectangle", [[179, 0], [-179, 2]])?.points, [[179, 0], [181, 2]]);
});

test("handles resize, add and remove vertices", () => {
  const rectangle = make({ kind: "rectangle", points: [[0, 0], [4, 2]] });
  assert.equal(handlesOf(rectangle).length, 4);
  // Any corner dragged leaves the opposite one in place.
  for (const [index, fixed] of [[4, 2], [0, 2], [0, 0], [4, 0]].entries()) {
    assert.deepEqual(ringOf(moveHandle(rectangle, { type: "vertex", index }, [1, 1]))[0], fixed);
  }
  const circle = make({ kind: "circle", points: [[0, 0]], radius: 10 });
  close(moveHandle(circle, { type: "vertex", index: 1 }, [0, 1]).radius!, 110574.4, 1);
  const line = make({ kind: "line", points: [[0, 0], [2, 0]] });
  const longer = moveHandle(line, { type: "midpoint", index: 0 }, [1, 1]);
  assert.deepEqual(longer.points, [[0, 0], [1, 1], [2, 0]]);
  assert.deepEqual(removeVertex(longer, 1).points, line.points);
  assert.equal(removeVertex(line, 0), line);
});

test("moving keeps sizes", () => {
  const triangle = make({ kind: "polygon", points: [[0, 0], [1, 0], [0, 1]] });
  const moved = translate(triangle, [0, 0], [100, 60]);
  close(areaOf(moved) / areaOf(triangle), 1, 0.005);
  const rectangle = translate(make({ kind: "rectangle", points: [[170, 80], [175, 85]] }), [170, 80], [-175, 89]);
  assert.ok(rectangle.points.every(([, lat]) => lat <= 89.9));
  close(rectangle.points[1][0] - rectangle.points[0][0], 5, 1e-9);
});

test("rectangles turn around their centre, and keep their size and angle when reshaped or moved", () => {
  const rectangle = make({ kind: "rectangle", points: [[2, 48], [2.02, 48.01]] });
  const turned = setRotation(rectangle, 30);
  assert.equal(turned.rotation, 30);
  close(areaOf(turned) / areaOf(rectangle), 1, 0.001);
  close(lengthOf(turned) / lengthOf(rectangle), 1, 0.001);
  const side = (item: Annotation) => distance(ringOf(item)[0], ringOf(item)[1]);
  close(side(turned) / side(rectangle), 1, 0.001);
  // Clockwise: the east side now looks 30° further south.
  close(rotateBy(rectangle, [2.03, 48.005], destination([2.01, 48.005], 120, 1000)).rotation!, 30, 0.1);
  const back = setRotation(turned, 0);
  assert.equal(back.rotation, undefined);
  back.points.flat().forEach((value, index) => close(value, rectangle.points.flat()[index], 1e-5));
  const target = destination(ringOf(turned)[2], 80, 500);
  const reshaped = moveHandle(turned, { type: "vertex", index: 2 }, target);
  assert.deepEqual(ringOf(reshaped)[0], ringOf(turned)[0]);
  assert.deepEqual(ringOf(reshaped)[2], target);
  assert.equal(reshaped.rotation, 30);
  const [a, b, , d] = ringOf(moveHandle(turned, { type: "vertex", index: 1 }, target));
  close(distance(a, b) ** 2 + distance(a, d) ** 2, distance(b, d) ** 2, 5000);
  const moved = translate(turned, [2, 48], [10, 60]);
  close(side(moved) / side(turned), 1, 0.001);
  close(areaOf(moved) / areaOf(turned), 1, 0.01);
  const parsed = parseMap(serializeMap({ annotations: [turned], unsupported: [] })).annotations[0];
  assert.equal(parsed.rotation, 30);
  ringOf(parsed).flat().forEach((value, index) => close(value, ringOf(turned).flat()[index], 1e-6));
});

test("a map file comes back the same, with what the app does not know", () => {
  const annotations = [
    make({ id: "p", kind: "point", points: [[2.3522, 48.8566]], note: "x" }),
    make({ id: "l", kind: "line", points: [[0, 0], [1, 1], [2, 0]], hidden: true }),
    make({ id: "c", kind: "circle", points: [[2, 48]], radius: 1234.5, details: false }),
    make({ id: "r", kind: "rectangle", points: [[179, 0], [181, 2]], other: { source: "survey" } }),
    make({ id: "g", kind: "polygon", points: [[0, 0], [1, 0], [0, 1]] }),
  ];
  const unsupported = [{ type: "Feature", properties: null, geometry: { type: "MultiPoint", coordinates: [[0, 0]] } }];
  const text = serializeMap({ annotations, unsupported });
  assert.deepEqual(parseMap(text), { annotations, unsupported });
  assert.equal(serializeMap(parseMap(text)), text);
});

test("plain GeoJSON opens, other files are refused", () => {
  const feature = { type: "Feature", properties: { title: "t" }, geometry: { type: "Point", coordinates: [1, 2] } };
  const { annotations } = parseMap(JSON.stringify({ type: "FeatureCollection", features: [feature, feature] }));
  assert.deepEqual(annotations.map((item) => [item.kind, item.points, item.other]), [["point", [[1, 2]], { title: "t" }], ["point", [[1, 2]], { title: "t" }]]);
  assert.notEqual(annotations[0].id, annotations[1].id);
  assert.throws(() => parseMap("{"), /valid JSON/);
  assert.throws(() => parseMap("[]"), /not a map/);
});

test("texts", () => {
  assert.equal(formatDistance(999), "999 m");
  assert.equal(formatDistance(12_345), "12.35 km");
  assert.equal(formatArea(25_000), "2.5 ha");
  assert.equal(formatCoordinates([2.3522, 48.8566]), "48.85660, 2.35220");
  assert.equal(formatCoordinates([-2.3522, -48.8566], "dms"), "48°51′23.8″S 2°21′07.9″W");
  assert.equal(formatCoordinates([0, 1.9999999], "dms"), "2°00′00.0″N 0°00′00.0″E");
  assert.deepEqual(parseCoordinates("48.8566, 2.3522"), [2.3522, 48.8566]);
  assert.equal(parseCoordinates("95, 2"), null);
  assert.equal(parseCoordinates("Paris"), null);
  assert.equal(mapName("/srv/Maps/Port.map.json"), "Port");
  assert.equal(nextName([make({ kind: "point", points: [[0, 0]], name: "Point 1" })], "point"), "Point 2");
  assert.equal(labelOf(make({ kind: "point", points: [[1, 2]] }), "decimal"), "A\n2.00000, 1.00000");
});
