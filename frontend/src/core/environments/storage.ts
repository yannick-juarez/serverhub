import { getActiveEnvironmentId } from "./active";

/**
 * Browser storage of the active environment. What refers to an environment's data or to where the user was in it
 * (last folder, last mailbox, recent files, shown calendars…) goes here, so each environment reopens on its own
 * state. Pure display preferences (list or grid, panel sizes…) stay in plain localStorage, shared by all of them.
 */
const scopedKey = (key: string, environmentId: string | null) => `${key}:${environmentId ?? "none"}`;

export const environmentStorage = {
  getItem(key: string): string | null {
    const environmentId = getActiveEnvironmentId();
    const value = localStorage.getItem(scopedKey(key, environmentId));
    if (value !== null || !environmentId) return value;
    // Saved before states were kept per environment: it goes to the first environment that reads it, only.
    const legacy = localStorage.getItem(key);
    if (legacy !== null) environmentStorage.setItem(key, legacy);
    return legacy;
  },
  setItem(key: string, value: string): void {
    const environmentId = getActiveEnvironmentId();
    localStorage.setItem(scopedKey(key, environmentId), value);
    if (environmentId) localStorage.removeItem(key);
  },
  removeItem(key: string): void {
    localStorage.removeItem(scopedKey(key, getActiveEnvironmentId()));
    localStorage.removeItem(key);
  },
};

/**
 * Where to land when the environment changes under an open page: the same app or settings section, without the ids,
 * folders and filters of its URL, which belong to the environment being left.
 */
export function environmentNeutralPath(pathname: string): string {
  const segments = pathname.split("/").filter(Boolean);
  return `/${segments.slice(0, segments[0] === "settings" ? 2 : 1).join("/")}`;
}
