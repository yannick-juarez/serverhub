import { useEffect, useState, type ReactNode } from "react";
import { getPreferences } from "../api/settings";
import {
  DEFAULT_DISPLAY_SETTINGS,
  DISPLAY_SETTINGS_UPDATED_EVENT,
  getDisplaySettings,
  normalizeDisplaySettings,
  type DisplaySettings,
} from "./displaySettings";
import { DisplaySettingsContext } from "./displaySettingsContext";

export default function DisplaySettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState(DEFAULT_DISPLAY_SETTINGS);
  const [altPressed, setAltPressed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let updated = false;
    const onSettingsUpdated = (event: Event) => {
      const detail = (event as CustomEvent<DisplaySettings>).detail;
      if (detail) {
        updated = true;
        setSettings(normalizeDisplaySettings(detail));
      }
    };
    window.addEventListener(DISPLAY_SETTINGS_UPDATED_EVENT, onSettingsUpdated);
    getPreferences()
      .then((preferences) => {
        if (!cancelled && !updated) setSettings(getDisplaySettings(preferences));
      })
      .catch((error: unknown) => console.error("Unable to load display settings", error));
    return () => {
      cancelled = true;
      window.removeEventListener(DISPLAY_SETTINGS_UPDATED_EVENT, onSettingsUpdated);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => setAltPressed(event.altKey || event.key === "Alt");
    const onKeyUp = (event: KeyboardEvent) => setAltPressed(event.altKey && event.key !== "Alt");
    const resetAlt = () => setAltPressed(false);
    const onVisibilityChange = () => {
      if (document.hidden) resetAlt();
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", resetAlt);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", resetAlt);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  return (
    <DisplaySettingsContext.Provider value={{ settings, altPressed }}>
      {children}
    </DisplaySettingsContext.Provider>
  );
}
