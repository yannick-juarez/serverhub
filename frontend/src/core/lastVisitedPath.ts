import { environmentStorage } from "./environments/storage";

const STORAGE_PREFIX = "last-visited-path:";

function isRestorablePath(path: string): boolean {
  if (
    !path.startsWith("/") ||
    path.startsWith("//") ||
    path.includes("\\") ||
    Array.from(path).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
  ) {
    return false;
  }

  const pathname = new URL(path, "https://local.invalid").pathname.replace(/\/+$/, "").toLowerCase();
  return pathname !== "" && pathname !== "/login" && pathname !== "/updating";
}

export function saveLastVisitedPath(username: string, path: string, storage?: Storage): void {
  if (!username || !isRestorablePath(path)) return;
  try {
    (storage ?? environmentStorage).setItem(STORAGE_PREFIX + username, path);
  } catch (error) {
    console.error("Unable to save the last visited page", error);
  }
}

export function getLastVisitedPath(username: string, storage?: Storage): string | null {
  if (!username) return null;
  try {
    const path = (storage ?? environmentStorage).getItem(STORAGE_PREFIX + username);
    return path && isRestorablePath(path) ? path : null;
  } catch (error) {
    console.error("Unable to restore the last visited page", error);
    return null;
  }
}
