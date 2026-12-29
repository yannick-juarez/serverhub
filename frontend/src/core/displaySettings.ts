export const DISPLAY_SETTINGS_PREFERENCE_KEY = "displaySettings";
export const DISPLAY_SETTINGS_UPDATED_EVENT = "display-settings-updated";

export type ClockVisibility = "always" | "never" | "fullscreen";
export type ShortcutVisibility = "always" | "never" | "alt";
/** `app`: colored app tiles. `icon`: the bare icons. */
export type DockStyle = "app" | "icon";
export type ClockFormat = "compact" | "numeric" | "long"
  | "compact-no-seconds" | "numeric-no-seconds" | "long-no-seconds";

export type DisplaySettings = {
  clockVisibility: ClockVisibility;
  clockFormat: ClockFormat;
  shortcutVisibility: ShortcutVisibility;
  dockStyle: DockStyle;
};

export const DEFAULT_DISPLAY_SETTINGS: DisplaySettings = {
  clockVisibility: "always",
  clockFormat: "compact",
  shortcutVisibility: "always",
  dockStyle: "app",
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export function normalizeDisplaySettings(value: unknown): DisplaySettings {
  const record = asRecord(value);
  return {
    dockStyle: record?.dockStyle === "icon" ? "icon" : DEFAULT_DISPLAY_SETTINGS.dockStyle,
    shortcutVisibility:
      record?.shortcutVisibility === "never" || record?.shortcutVisibility === "alt"
        ? record.shortcutVisibility
        : DEFAULT_DISPLAY_SETTINGS.shortcutVisibility,
    clockVisibility:
      record?.clockVisibility === "never" || record?.clockVisibility === "fullscreen"
        ? record.clockVisibility
        : DEFAULT_DISPLAY_SETTINGS.clockVisibility,
    clockFormat:
      record?.clockFormat === "numeric" || record?.clockFormat === "long"
        || record?.clockFormat === "compact-no-seconds"
        || record?.clockFormat === "numeric-no-seconds"
        || record?.clockFormat === "long-no-seconds"
        ? record.clockFormat
        : DEFAULT_DISPLAY_SETTINGS.clockFormat,
  };
}

export function getDisplaySettings(preferences: unknown): DisplaySettings {
  const record = asRecord(preferences);
  return normalizeDisplaySettings(record?.[DISPLAY_SETTINGS_PREFERENCE_KEY]);
}

export function formatDisplayClock(now: Date, format: ClockFormat): string {
  const time = now.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: format.endsWith("-no-seconds") ? undefined : "2-digit",
    hourCycle: "h23",
  });

  if (format === "numeric" || format === "numeric-no-seconds") {
    const date = now.toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
    return `${date} ${time}`;
  }

  if (format === "long" || format === "long-no-seconds") {
    const date = now.toLocaleDateString("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).replace(",", "");
    return `${date} ${time}`;
  }

  const weekday = now.toLocaleDateString("en-GB", { weekday: "short" });
  const month = now.toLocaleDateString("en-GB", { month: "short" }).toLowerCase();
  return `${weekday}. ${now.getDate()} ${month}. ${time}`;
}
