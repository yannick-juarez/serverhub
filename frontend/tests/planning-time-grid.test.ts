import assert from "node:assert/strict";
import test from "node:test";
import { clipToDay, DAY_HEIGHT, itemBox } from "../src/apps/calendar/time-grid.ts";

const at = (day: number, hour: number, minute = 0) => new Date(2026, 5, day, hour, minute).toISOString();
const boxes = (start: string, end: string, day: number) =>
  clipToDay([{ start, end }], new Date(2026, 5, day)).map(itemBox);

test("a multi-day event is cut at midnight on each day", () => {
  assert.deepEqual(boxes(at(10, 22), at(13, 6), 10), [{ top: 1320, height: 120 }]);
  assert.deepEqual(boxes(at(10, 22), at(13, 6), 11), [{ top: 0, height: DAY_HEIGHT }]);
  assert.deepEqual(boxes(at(10, 22), at(13, 6), 13), [{ top: 0, height: 360 }]);
});

test("an event ending at midnight does not appear on the next day", () => {
  assert.deepEqual(boxes(at(10, 22), at(11, 0), 10), [{ top: 1320, height: 120 }]);
  assert.deepEqual(boxes(at(10, 22), at(11, 0), 11), []);
});

test("a short event late in the evening stays inside the day", () => {
  assert.deepEqual(boxes(at(10, 23, 50), at(10, 23, 55), 10), [{ top: DAY_HEIGHT - 30, height: 30 }]);
});

test("labels keep the real bounds", () => {
  const [item] = clipToDay([{ start: at(10, 22), end: at(13, 6) }], new Date(2026, 5, 11));
  assert.equal(item.from, at(10, 22));
  assert.equal(item.to, at(13, 6));
});
