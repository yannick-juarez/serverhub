import type { PreferencesResponse } from "../../api/settings";
import { getActiveEnvironmentId } from "../environments/active";
import { isNativeApp } from "./native";

export const APP_VISIBILITY_PREF_KEY = "appVisibilityById";
export const APP_ENABLED_PREF_KEY = "appEnabledById";

export type AppFlagMap = Record<string, boolean>;

/** Former app id → current id. */
export const RENAMED_APPS: Record<string, string> = { database: "table" };

function readBooleanMap(value: unknown): AppFlagMap {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }

  const entries = Object.entries(value).filter((entry): entry is [string, boolean] => {
    const [, flag] = entry;
    return typeof flag === "boolean";
  });

  const map: AppFlagMap = Object.fromEntries(entries);
  // Apps renamed since the flags were saved keep their installed / hidden state.
  for (const [legacy, current] of Object.entries(RENAMED_APPS)) {
    if (legacy in map && !(current in map)) map[current] = map[legacy];
  }
  return map;
}

export function getAppVisibilityMap(preferences: PreferencesResponse | null | undefined): AppFlagMap {
  return readBooleanMap(preferences?.[APP_VISIBILITY_PREF_KEY]);
}

export function getAppEnabledMap(preferences: PreferencesResponse | null | undefined): AppFlagMap {
  return readBooleanMap(preferences?.[APP_ENABLED_PREF_KEY]);
}

export function isAppVisible(appId: string, visibilityMap: AppFlagMap): boolean {
  return isNativeApp(appId) || visibilityMap[appId] !== false;
}

export function isAppEnabled(appId: string, enabledMap: AppFlagMap): boolean {
  return isNativeApp(appId) || enabledMap[appId] !== false;
}

/** Fired with the saved preferences whenever apps are installed, uninstalled, shown or hidden, so the dock and routes follow. */
export const APP_PREFERENCES_UPDATED_EVENT = "app-preferences-updated";

/** `environmentId` is the environment they were saved in: ignored if the user switched to another one meanwhile. */
export function announceAppPreferences(preferences: PreferencesResponse, environmentId?: string): void {
  if (environmentId && environmentId !== getActiveEnvironmentId()) return;
  window.dispatchEvent(new CustomEvent<PreferencesResponse>(APP_PREFERENCES_UPDATED_EVENT, { detail: preferences }));
}
