import { environmentStorage } from "../core/environments/storage";

/** Files a FilePicker opened last, most recent first, kept per picker and environment. */
export const RECENT_FILES_MAX = 12;
type Store = Pick<Storage, 'getItem' | 'setItem'>;
const defaultStore = (): Store | undefined => (typeof localStorage === 'undefined' ? undefined : environmentStorage);

export const readRecentFiles = (key?: string, store: Store | undefined = defaultStore()): string[] => {
  if (!key || !store) return [];
  try {
    const value = JSON.parse(store.getItem(key) ?? '[]') as unknown;
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  } catch { return []; }
};

/** Records a file as opened: apps call it too when a file is opened elsewhere than the picker (a link, a "New"…). */
export const pushRecentFile = (key: string | undefined, id: string, store: Store | undefined = defaultStore()): void => {
  if (!key || !store) return;
  try { store.setItem(key, JSON.stringify([id, ...readRecentFiles(key, store).filter((item) => item !== id)].slice(0, RECENT_FILES_MAX))); }
  catch { /* storage full or disabled: Recent simply stays as it was */ }
};
