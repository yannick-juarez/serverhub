import type { Mask, TaskStatus } from "../../api/calendar";

export const PRESET_COLORS = [
  "#3b82f6", "#22c55e", "#f97316", "#ef4444",
  "#a855f7", "#ec4899", "#14b8a6", "#eab308",
  "#6366f1", "#64748b",
];

export const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  done: "Completed",
  failed: "Failed",
};

/** Dots of the statuses, on column headers and in lists. */
export const STATUS_DOTS: Record<TaskStatus, string> = { todo: "#9ca3af", in_progress: "#7dd3fc", done: "#6ee7b7", failed: "#fda4af" };

export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const RECURRENCE_DAYS = [
  { label: "M", day: 1 },
  { label: "T", day: 2 },
  { label: "W", day: 3 },
  { label: "T", day: 4 },
  { label: "F", day: 5 },
  { label: "S", day: 6 },
  { label: "S", day: 0 },
];

const NATIVE_MASK_NAMES: Record<string, string> = {
  "native-morning": "Morning",
  "native-noon": "Midday",
  "native-afternoon": "Afternoon",
  "native-dinner": "Dinner",
  "native-evening": "Evening",
  "native-night": "Night",
  "native-day": "Daytime",
  "native-week": "Weekdays",
  "native-weekend": "Weekend",
};

/** Built-in masks are stored with French names: the interface shows them in English. */
export function withMaskNames(masks: Mask[]): Mask[] {
  return masks.map((mask) => mask.type === "native" ? { ...mask, name: NATIVE_MASK_NAMES[mask.mask_id] ?? mask.name } : mask);
}
