import type { FilePickerProps } from "../../ui/FilePicker";
import { readRecentFiles } from "../../ui/filePickerRecent";

/**
 * Recent files of the apps with a file picker, for the dock's context menu. The picker only exists while its app
 * is open, so the header copies the app's recent files (with their names) here, per environment; the dock reads
 * them and asks the app to open one through `requestDockOpen`, which the header hands to the picker once loaded.
 */
export const DOCK_RECENTS_MAX = 5;
const PENDING_TTL_MS = 15_000;

export type DockRecentFile = { id: string; name: string; color?: string };
type Store = Pick<Storage, "getItem" | "setItem">;
const defaultStore = (): Store | undefined => (typeof localStorage === "undefined" ? undefined : localStorage);

const storageKey = (environmentId: string | null | undefined, appId: string) =>
  `polarstar.dock.recents.${environmentId ?? "default"}.${appId}`;

/** The picker's recent files that still exist, most recent first; its open files, then the latest changed, if it has no history. */
export function pickerRecentFiles(
  picker: Pick<FilePickerProps, "items" | "selected" | "recentKey">,
  store?: Store,
): DockRecentFile[] {
  const byId = new Map(picker.items.map((item) => [item.id, item]));
  const byDate = picker.items.filter((item) => item.updatedAt)
    .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))
    .map((item) => item.id);
  const ids = [...new Set([...readRecentFiles(picker.recentKey, store), ...picker.selected, ...byDate])];
  return ids.flatMap((id) => {
    const item = byId.get(id);
    return item ? [{ id, name: item.name, ...(item.color ? { color: item.color } : {}) }] : [];
  }).slice(0, DOCK_RECENTS_MAX);
}

export function readDockRecents(environmentId: string | null | undefined, appId: string, store: Store | undefined = defaultStore()): DockRecentFile[] {
  if (!store) return [];
  try {
    const value = JSON.parse(store.getItem(storageKey(environmentId, appId)) ?? "[]") as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter((entry): entry is DockRecentFile =>
      !!entry && typeof entry === "object" && typeof entry.id === "string" && typeof entry.name === "string");
  } catch { return []; }
}

export function saveDockRecents(environmentId: string | null | undefined, appId: string, files: DockRecentFile[], store: Store | undefined = defaultStore()): void {
  if (!store) return;
  const key = storageKey(environmentId, appId);
  const value = JSON.stringify(files.slice(0, DOCK_RECENTS_MAX));
  try { if (store.getItem(key) !== value) store.setItem(key, value); }
  catch { /* storage full or disabled: the dock simply shows no recent files */ }
}

export type DockOpenRequest = { appId: string; fileId: string; at: number };

let pending: DockOpenRequest | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

/** Asks `appId` to open `fileId` as soon as its picker lists it; forgotten after a few seconds if it never does. */
export function requestDockOpen(appId: string, fileId: string, now = Date.now()): void {
  pending = { appId, fileId, at: now };
  notify();
}

export function getDockOpenRequest(now = Date.now()): DockOpenRequest | null {
  if (pending && now - pending.at > PENDING_TTL_MS) pending = null;
  return pending;
}

export function clearDockOpenRequest(): void {
  if (!pending) return;
  pending = null;
  notify();
}

export function subscribeDockOpenRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
