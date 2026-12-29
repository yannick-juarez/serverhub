import assert from "node:assert/strict";
import { test } from "node:test";
import { buildEventTimeline, fromWall, isNearLive, jumpReference, locationsAt, locationsDuring, neighbourStart, periodBetween, rangeOf, rangeTicks, stretchOf, stretchOfPeriod, toWall } from "../src/apps/globe/event-timeline";

const at = (hour: number) => Date.UTC(2026, 5, 14, hour);
const event = (label: string, from: number, to: number) => ({ label, start: new Date(at(from)).toISOString(), end: new Date(at(to)).toISOString() });
const locations = { a: [event("Rock", 14, 18), event("Jazz", 17, 20), { label: "Museum", start: null }], hidden: [event("Other", 1, 2)] };
const timeline = buildEventTimeline(locations, ["a"]);
const shown = (time: number) => locationsAt(locations, stretchOf(timeline, time)).a.map((row) => row.label);

test("the cursor shows the events taking place, and undated locations always", () => {
  assert.equal(timeline.total, 2, "only visible sources count");
  assert.deepEqual(shown(at(13)), ["Museum"]);
  assert.deepEqual(shown(at(14)), ["Rock", "Museum"], "the start is included");
  assert.deepEqual(shown(at(15)), ["Rock", "Museum"]);
  assert.deepEqual(shown(at(17.5)), ["Rock", "Jazz", "Museum"]);
  assert.deepEqual(shown(at(18)), ["Jazz", "Museum"], "the end is excluded");
  assert.deepEqual(shown(at(21)), ["Museum"]);
  assert.equal(stretchOf(timeline, at(15)), stretchOf(timeline, at(16)), "nothing to recompute between two boundaries");
});

test("a period shows every event taking place during it", () => {
  const during = (from: number, to: number) => {
    const { start, end } = stretchOfPeriod(timeline, { start: at(from), end: at(to) });
    return locationsDuring(locations, start, end).a.map((row) => row.label);
  };
  assert.deepEqual(during(10, 14), ["Museum"], "the end of the period is excluded");
  assert.deepEqual(during(10, 15), ["Rock", "Museum"]);
  assert.deepEqual(during(15, 16), ["Rock", "Museum"], "within an event");
  assert.deepEqual(during(10, 22), ["Rock", "Jazz", "Museum"]);
  assert.deepEqual(during(18, 22), ["Jazz", "Museum"], "the end of an event is excluded");
  assert.deepEqual(during(20, 22), ["Museum"]);
  assert.deepEqual(stretchOfPeriod(timeline, { start: at(15), end: at(19) }), stretchOfPeriod(timeline, { start: at(16), end: at(20) }), "nothing to recompute between two boundaries");
});

test("a side of the period can cross the other, and never gets too close", () => {
  assert.deepEqual(periodBetween(100, 200, 10), { start: 100, end: 200 });
  assert.deepEqual(periodBetween(100, 40, 10), { start: 40, end: 100 });
  assert.deepEqual(periodBetween(100, 103, 10), { start: 100, end: 110 });
  assert.deepEqual(periodBetween(100, 98, 10), { start: 90, end: 100 });
});

test("overlapping events take separate rows, the rest is counted", () => {
  assert.deepEqual(timeline.lanes.map((lane) => lane.map((item) => item.label)), [["Rock"], ["Jazz"]]);
  const busy = buildEventTimeline({ a: Array.from({ length: 5 }, (_, index) => event(String(index), 10, 12)) }, ["a"]);
  assert.deepEqual([busy.lanes.length, busy.hidden], [3, 2]);
});

test("previous and next event", () => {
  assert.equal(neighbourStart(timeline, at(15), 1), at(17));
  assert.equal(neighbourStart(timeline, at(15), -1), at(14));
  assert.equal(neighbourStart(timeline, at(14), -1), undefined);
  assert.equal(neighbourStart(timeline, at(17), 1), undefined);
});

test("wall-clock time converts back", () => assert.equal(fromWall(toWall(at(15))), at(15)));

test("the range covers every event, however long the first ones last", () => {
  assert.deepEqual(rangeOf(timeline), { start: at(14), end: at(20) });
  assert.deepEqual(rangeOf(buildEventTimeline({ a: [event("Long", 1, 23), event("Short", 5, 6)] }, ["a"])), { start: at(1), end: at(23) });
  assert.equal(rangeOf(buildEventTimeline({}, [])), null);
});

test("range ticks stay readable from minutes to decades", () => {
  const width = 1300;
  const from = new Date(2023, 2, 1).getTime();
  for (const start of [undefined, from]) for (const days of [0.01, 0.2, 1, 5, 30, 190, 900, 4000, 40000]) {
    const span = days * 86_400_000;
    const ticks = rangeTicks(from, from + span, span / width, start);
    const majors = ticks.filter((tick) => tick.isMajor);
    assert.ok(majors.length >= 1 && majors.length <= 20, `${days} days: ${majors.length} labels`);
    assert.ok(ticks.length <= 260, `${days} days: ${ticks.length} ticks`);
    assert.equal(new Set(ticks.map((tick) => tick.time)).size, ticks.length);
  }
  const months = rangeTicks(from, new Date(2023, 8, 30).getTime(), 213 * 86_400_000 / width).filter((tick) => tick.isMajor);
  assert.deepEqual(months.map(({ time }) => new Date(time).getMonth()), [2, 3, 4, 5, 6, 7, 8]);
});

test("previous leaves the event just jumped to, even once playback moved past its start", () => {
  const three = buildEventTimeline({ a: [event("A", 1, 9), event("B", 5, 6), event("C", 12, 13)] }, ["a"]);
  const previous = (cursor: number, jumpedTo: number | null) => neighbourStart(three, jumpReference(three, cursor, jumpedTo), -1);
  assert.equal(previous(at(5) + 3000, at(5)), at(1));
  assert.equal(previous(at(5) + 3000, null), at(5), "without a jump, back to the start of the current event");
  assert.equal(previous(at(12) + 3000, at(5)), at(12), "playback reached another event");
  assert.equal(neighbourStart(three, jumpReference(three, at(5) - 0.4, at(5)), 1), at(12), "rounding does not repeat the same event");
});

test("Go Live appears past 2 s of gap and does not blink around it", () => {
  assert.equal(isNearLive(-1900, true), true);
  assert.equal(isNearLive(-2100, true), false);
  assert.equal(isNearLive(-1900, false), false, "stays shown until well within the gap");
  assert.equal(isNearLive(900, false), true);
});
