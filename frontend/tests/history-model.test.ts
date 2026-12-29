import assert from "node:assert/strict";
import test from "node:test";
import type { HistoryEvent } from "../src/api/history";
import { byDay, describeEvent, eventMatches, eventNote, eventTime, inHistoryView } from "../src/core/history/model";

const event = (part: Partial<HistoryEvent>): HistoryEvent => ({
  id: 1, action: "edited", detail: {}, since: "2026-12-29T10:00:00", at: "2026-12-29T10:00:00", actor: { id: "u1", displayName: "J. Reese", username: "j.reese", avatarUrl: null }, ...part,
});

test("each change reads as a sentence, without what changed in the file", () => {
  assert.equal(describeEvent(event({ action: "created" })), "created");
  assert.equal(describeEvent(event({})), "edited");
  const renamed = event({ action: "renamed", detail: { from: "A", to: "B" } });
  assert.deepEqual([describeEvent(renamed), eventNote(renamed)], ["renamed it to “B”", "Was “A”"]);
  const shared = event({ action: "shared", detail: { targetType: "user", targetId: "u2", target: "S. Shaw", role: "viewer" } });
  assert.deepEqual([describeEvent(shared), eventNote(shared)], ["shared it with S. Shaw", "Can view"]);
  assert.equal(describeEvent(event({ action: "unshared", detail: { targetType: "user", targetId: "u1", target: "J. Reese" } })), "gave up their access");
  assert.equal(describeEvent(event({ action: "access", detail: { access: "restricted" } })), "closed it to the environment");
});

test("the history is filtered by kind, person and words, and grouped by day", () => {
  const events = [event({ id: 3 }), event({ id: 2, action: "renamed", detail: { to: "Plan" }, at: "2026-12-28T09:00:00", actor: null }), event({ id: 1, action: "created", at: "2025-01-02T09:00:00" })];
  assert.deepEqual(events.filter((item) => inHistoryView(item, "person:u1")).map((item) => item.id), [3, 1]);
  assert.deepEqual(events.filter((item) => inHistoryView(item, "names")).map((item) => item.id), [2]);
  assert.deepEqual(events.filter((item) => eventMatches(item, "reese created")).map((item) => item.id), [1]);
  const days = byDay(events, new Date("2026-12-29T12:00:00"));
  assert.deepEqual(days.slice(0, 2).map((day) => day.label), ["Today", "Yesterday"]);
  assert.match(days[2].label, /2025/);
  assert.match(eventTime(event({ at: "2026-12-29T10:30:00" })), / – /);
  assert.doesNotMatch(eventTime(event({})), /–/);
});
