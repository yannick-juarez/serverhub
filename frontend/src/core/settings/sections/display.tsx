import { useEffect, useState } from "react";
import { HiOutlineEye } from "react-icons/hi2";
import { getPreferences, patchPreferences } from "../../../api/settings";
import SegmentedControl from "../../../ui/SegmentedControl";
import {
  DISPLAY_SETTINGS_PREFERENCE_KEY,
  DISPLAY_SETTINGS_UPDATED_EVENT,
  formatDisplayClock,
  getDisplaySettings,
  normalizeDisplaySettings,
  type DisplaySettings,
} from "../../displaySettings";
import type { SettingsSectionDefinition } from "../types";
import { useToaster } from "../../../ui/toaster-context";

const DisplaySettingsSection = () => {
  const toaster = useToaster();
  const [settings, setSettings] = useState<DisplaySettings | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const preferences = await getPreferences();
        if (!cancelled) setSettings(getDisplaySettings(preferences));
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Unable to load display settings");
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const intervalId = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(intervalId);
  }, []);

  const save = async (nextSettings: DisplaySettings) => {
    const previousSettings = settings;
    setSettings(nextSettings);
    try {
      setSaving(true);
      setError(null);
      const preferences = await patchPreferences({
        [DISPLAY_SETTINGS_PREFERENCE_KEY]: nextSettings,
      });
      const savedSettings = getDisplaySettings(preferences);
      setSettings(savedSettings);
      window.dispatchEvent(new CustomEvent<DisplaySettings>(DISPLAY_SETTINGS_UPDATED_EVENT, {
        detail: savedSettings,
      }));
    } catch (err) {
      if (previousSettings) setSettings(previousSettings);
      const message = err instanceof Error ? err.message : "Unable to save display settings";
      setError(message);
      toaster.error("Display settings not saved", { description: message });
    } finally {
      setSaving(false);
    }
  };

  if (!settings) {
    return error
      ? <div className="rounded-xl border border-red-300/30 bg-red-500/10 p-4 text-sm text-red-200">{error}</div>
      : <div className="rounded-xl border border-white/10 bg-black/30 p-4 text-sm text-gray-300">Loading display settings...</div>;
  }

  const selectClassName = "mt-1 w-full rounded-lg border border-white/15 bg-zinc-950 px-2 py-1.5 text-xs text-white outline-none focus:border-white/40 disabled:opacity-60";

  return (
    <>
      <h2 className="text-lg font-semibold">Display</h2>
      <p className="mt-1 text-xs text-gray-400">
        Configure the dock, the top bar clock and keyboard shortcut hints.
      </p>

      <div className="mt-3 max-w-md space-y-3 rounded-xl border border-white/10 bg-black/30 p-3">
        <SegmentedControl
          label="Dock icons"
          value={settings.dockStyle}
          options={[
            { value: "app", label: "App icons", disabled: saving },
            { value: "icon", label: "Icons only", disabled: saving },
          ]}
          onChange={(dockStyle) => {
            if (dockStyle !== settings.dockStyle) {
              void save({ ...settings, dockStyle });
            }
          }}
        />
        <SegmentedControl
          label="Keyboard shortcuts in buttons"
          value={settings.shortcutVisibility}
          options={[
            { value: "always", label: "Always", disabled: saving },
            { value: "never", label: "Never", disabled: saving },
            { value: "alt", label: "While holding Alt", disabled: saving },
          ]}
          onChange={(shortcutVisibility) => {
            if (shortcutVisibility !== settings.shortcutVisibility) {
              void save({ ...settings, shortcutVisibility });
            }
          }}
        />
        <p className="text-xs text-gray-400">
          Applies across all apps and menus. Shortcuts remain active when their hints are hidden.
        </p>
        <SegmentedControl
          label="Top bar clock"
          value={settings.clockVisibility}
          options={[
            { value: "always", label: "Always", disabled: saving },
            { value: "never", label: "Never", disabled: saving },
            { value: "fullscreen", label: "Fullscreen only", disabled: saving },
          ]}
          onChange={(clockVisibility) => {
            if (clockVisibility !== settings.clockVisibility) {
              void save({ ...settings, clockVisibility });
            }
          }}
        />

        <label className="block text-xs font-medium text-gray-200">
          Date and time format
          <select
            className={selectClassName}
            value={settings.clockFormat}
            disabled={saving}
            onChange={(event) => {
              const nextSettings = normalizeDisplaySettings({
                ...settings,
                clockFormat: event.target.value,
              });
              void save(nextSettings);
            }}
          >
            <option value="compact">Fri. 4 dec. 18:18:40</option>
            <option value="compact-no-seconds">Fri. 4 dec. 18:18</option>
            <option value="numeric">04/12/2026 18:18:40</option>
            <option value="numeric-no-seconds">04/12/2026 18:18</option>
            <option value="long">Friday 4 December 2026 18:18:40</option>
            <option value="long-no-seconds">Friday 4 December 2026 18:18</option>
          </select>
        </label>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/5 px-2 py-1.5">
          <p className="text-xs text-gray-400">Preview</p>
          <p className="text-xs tabular-nums text-white">
            {formatDisplayClock(now, settings.clockFormat)}
          </p>
        </div>

        <p className="text-xs text-gray-400" role="status" aria-live="polite">
          {saving ? "Saving..." : error ? "Changes were not saved." : "Settings are saved automatically."}
        </p>
      </div>
    </>
  );
};

export const settingsSection: SettingsSectionDefinition = {
  available: ({ isPlatformAdmin }) => isPlatformAdmin,
  parameters: [
    { label: "Dock icons", keywords: "dock apps icon only tile color style" },
    { label: "Keyboard shortcuts in buttons", keywords: "shortcut hints keys alt" },
    { label: "Top bar clock", keywords: "clock time header fullscreen" },
    { label: "Date and time format", keywords: "clock date time seconds numeric long compact" },
  ],
  key: "display",
  label: "Display",
  description: "Dock icons, clock format and keyboard shortcut visibility",
  component: DisplaySettingsSection,
  icon: HiOutlineEye,
  order: 5,
};
