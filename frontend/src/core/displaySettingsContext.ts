import { createContext, useContext } from "react";
import { DEFAULT_DISPLAY_SETTINGS, type DisplaySettings } from "./displaySettings";

export const DisplaySettingsContext = createContext<{
  settings: DisplaySettings;
  altPressed: boolean;
}>({ settings: DEFAULT_DISPLAY_SETTINGS, altPressed: false });

export const useDisplaySettings = () => useContext(DisplaySettingsContext);
