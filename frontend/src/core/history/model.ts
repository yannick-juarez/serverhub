import type { HistoryAction, HistoryEvent } from "../../api/history";
import { matches } from "../sharing/model";

/** Left column of the panel: a kind of change, or one person (`person:<id>`). */
export type HistoryView = "all" | "edits" | "names" | "runs" | "sharing" | `person:${string}`;
const GROUPS: Record<"edits" | "names" | "runs" | "sharing", HistoryAction[]> = {
  edits: ["created", "edited"], names: ["renamed"], runs: ["ran"], sharing: ["shared", "unshared", "access", "owner", "published", "unpublished"],
};
export const UNKNOWN_ACTOR = "Someone";
export const actorName = (event: HistoryEvent): string => event.actor?.displayName ?? UNKNOWN_ACTOR;

export const inHistoryView = (event: HistoryEvent, view: HistoryView): boolean =>
  view === "all" || (view in GROUPS ? GROUPS[view as keyof typeof GROUPS].includes(event.action) : view === `person:${event.actor?.id}`);

/** What was done, after the name of whoever did it: "edited", "renamed it to “Plan”". */
export function describeEvent({ action, detail, actor }: HistoryEvent): string {
  switch (action) {
    case "created": return "created";
    case "edited": return "edited";
    case "ran": return "ran it";
    case "renamed": return `renamed it to “${detail.to ?? ""}”`;
    case "shared": return `shared it with ${detail.target ?? "someone"}`;
    case "unshared": return detail.targetType === "user" && detail.targetId === actor?.id ? "gave up their access" : `stopped sharing it with ${detail.target ?? "someone"}`;
    case "access": return detail.access === "restricted" ? "closed it to the environment" : "opened it to the environment";
    case "published": return "published it for everyone on the platform";
    case "unpublished": return "unpublished it";
    case "owner": return `made ${detail.target ?? "someone"} the owner`;
  }
}
/** Second line, when there is more to say. */
export function eventNote({ action, detail }: HistoryEvent): string | null {
  if (action === "renamed" && detail.from) return `Was “${detail.from}”`;
  const role = action === "shared" ? detail.role : action === "access" ? detail.access : undefined;
  return role === "editor" ? "Can edit" : role === "viewer" ? "Can view" : null;
}
export const eventMatches = (event: HistoryEvent, query: string): boolean =>
  matches(query, actorName(event), event.actor?.username ?? null, describeEvent(event), eventNote(event));

const dayOf = (iso: string): string => new Date(iso).toDateString();
export const timeOf = (iso: string): string => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
/** "15:04", or "14:50 – 15:04" for work done in a row. */
export function eventTime({ since, at }: HistoryEvent): string {
  if (timeOf(since) === timeOf(at) && dayOf(since) === dayOf(at)) return timeOf(at);
  const start = dayOf(since) === dayOf(at) ? timeOf(since) : new Date(since).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return `${start} – ${timeOf(at)}`;
}
export function dayLabel(iso: string, now = new Date()): string {
  const day = dayOf(iso);
  if (day === now.toDateString()) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (day === yesterday.toDateString()) return "Yesterday";
  const date = new Date(iso);
  return date.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}
export function byDay(events: HistoryEvent[], now = new Date()): { label: string; events: HistoryEvent[] }[] {
  const days: { label: string; events: HistoryEvent[] }[] = [];
  for (const event of events) {
    const label = dayLabel(event.at, now);
    if (days[days.length - 1]?.label === label) days[days.length - 1].events.push(event);
    else days.push({ label, events: [event] });
  }
  return days;
}
