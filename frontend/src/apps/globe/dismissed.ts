import { useSyncExternalStore } from "react";

/** Warnings hidden by the user, kept for the browser tab: a new tab, or a different warning, shows again. */
const STORAGE_KEY = "globeDismissedWarnings";
const listeners = new Set<() => void>();
const read = (): ReadonlySet<string> => {
  try {
    const stored: unknown = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? "[]");
    return new Set(Array.isArray(stored) ? stored.filter((item): item is string => typeof item === "string") : []);
  } catch { return new Set(); }
};
let dismissed: ReadonlySet<string> | undefined;
const snapshot = () => dismissed ??= read();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function dismissWarnings(keys: string[]) {
  dismissed = new Set([...snapshot(), ...keys]);
  // Storage may be blocked: the warnings are then hidden until the page is reloaded.
  try { window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify([...dismissed].slice(-500))); } catch { /* kept in memory */ }
  for (const listener of listeners) listener();
}

/** A warning of a source, whatever its numbers: counts change at each refresh, the warning stays the same. */
export const warningKey = (source: string, warning: string) => `${source}|${warning.replace(/\d+(?:[.,]\d+)*/g, "#")}`;

const NONE: ReadonlySet<string> = new Set();
export const useDismissedWarnings = () => useSyncExternalStore(subscribe, snapshot, () => NONE);
