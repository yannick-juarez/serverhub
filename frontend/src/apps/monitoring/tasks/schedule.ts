/** Cron schedule helpers shared by the Tasks manager and its Overview widget. */

export type ScheduleMode = "hourly" | "daily" | "weekly" | "monthly" | "custom";

export type ScheduleFormState = {
  mode: ScheduleMode;
  minute: string;
  hour: string;
  weekday: string;
  dayOfMonth: string;
  customPattern: string;
};

export const weekdayOptions = [
  { value: "0", label: "Sunday" },
  { value: "1", label: "Monday" },
  { value: "2", label: "Tuesday" },
  { value: "3", label: "Wednesday" },
  { value: "4", label: "Thursday" },
  { value: "5", label: "Friday" },
  { value: "6", label: "Saturday" },
];

export function createScheduleState(mode: ScheduleMode = "hourly"): ScheduleFormState {
  return {
    mode,
    minute: "0",
    hour: "0",
    weekday: "1",
    dayOfMonth: "1",
    customPattern: "",
  };
}

export function parseScheduleState(schedule: string): ScheduleFormState {
  const normalized = schedule.trim().replace(/\s+/g, " ");

  if (normalized === "@hourly") {
    return createScheduleState("hourly");
  }

  if (normalized === "@daily") {
    return createScheduleState("daily");
  }

  if (normalized === "@weekly") {
    return { ...createScheduleState("weekly"), weekday: "0" };
  }

  if (normalized === "@monthly") {
    return createScheduleState("monthly");
  }

  const hourly = normalized.match(/^(\d{1,2}) \* \* \* \*$/);
  if (hourly) {
    return {
      ...createScheduleState("hourly"),
      minute: hourly[1],
    };
  }

  const daily = normalized.match(/^(\d{1,2}) (\d{1,2}) \* \* \*$/);
  if (daily) {
    return {
      ...createScheduleState("daily"),
      minute: daily[1],
      hour: daily[2],
    };
  }

  const weekly = normalized.match(/^(\d{1,2}) (\d{1,2}) \* \* ([0-7])$/);
  if (weekly) {
    return {
      ...createScheduleState("weekly"),
      minute: weekly[1],
      hour: weekly[2],
      weekday: weekly[3] === "7" ? "0" : weekly[3],
    };
  }

  const monthly = normalized.match(/^(\d{1,2}) (\d{1,2}) (\d{1,2}) \* \*$/);
  if (monthly) {
    return {
      ...createScheduleState("monthly"),
      minute: monthly[1],
      hour: monthly[2],
      dayOfMonth: monthly[3],
    };
  }

  return {
    ...createScheduleState("custom"),
    customPattern: schedule.trim(),
  };
}

export function formatClock(hour: string, minute: string): string {
  return `${hour.trim().padStart(2, "0")}:${minute.trim().padStart(2, "0")}`;
}

export function humanizeSchedule(schedule: string): string | null {
  const parsed = parseScheduleState(schedule);

  switch (parsed.mode) {
    case "hourly":
      return `Hourly at :${parsed.minute.trim().padStart(2, "0")}`;
    case "daily":
      return `Daily at ${formatClock(parsed.hour, parsed.minute)}`;
    case "weekly": {
      const weekday = weekdayOptions.find((option) => option.value === parsed.weekday)?.label.slice(0, 3) ?? "Mon";
      return `${weekday} at ${formatClock(parsed.hour, parsed.minute)}`;
    }
    case "monthly":
      return `Monthly, day ${parsed.dayOfMonth} at ${formatClock(parsed.hour, parsed.minute)}`;
    default:
      return null;
  }
}
