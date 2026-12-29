/** Active environment selection, persisted per browser and shared with every API call. */
export const ACTIVE_ENVIRONMENT_STORAGE_KEY = "activeEnvironmentId";
export const ENVIRONMENT_HEADER = "X-Environment-Id";
export const ENVIRONMENT_ACCESS_LOST_EVENT = "environment-access-lost";
const LEGACY_WORKSPACE_STORAGE_KEY = "selectedWorkspaceId";

export function getActiveEnvironmentId(): string | null {
  if (typeof window === "undefined") return null;
  const current = localStorage.getItem(ACTIVE_ENVIRONMENT_STORAGE_KEY);
  if (current) return current;
  const legacy = localStorage.getItem(LEGACY_WORKSPACE_STORAGE_KEY);
  if (legacy) {
    localStorage.setItem(ACTIVE_ENVIRONMENT_STORAGE_KEY, legacy);
    localStorage.removeItem(LEGACY_WORKSPACE_STORAGE_KEY);
  }
  return legacy;
}

/** In shared links: the environment the file is in. */
export const LINKED_ENVIRONMENT_PARAM = "environment";

/** Makes the environment named by a shared link the active one, and takes it out of the address: a later switch must hold on reload. */
export function adoptLinkedEnvironment(): void {
  const url = new URL(window.location.href);
  const id = url.searchParams.get(LINKED_ENVIRONMENT_PARAM);
  if (!id) return;
  setActiveEnvironmentId(id);
  url.searchParams.delete(LINKED_ENVIRONMENT_PARAM);
  window.history.replaceState(window.history.state, "", url);
}

export function setActiveEnvironmentId(id: string | null): void {
  if (id) localStorage.setItem(ACTIVE_ENVIRONMENT_STORAGE_KEY, id);
  else localStorage.removeItem(ACTIVE_ENVIRONMENT_STORAGE_KEY);
}

export function environmentHeaders(): Record<string, string> {
  const id = getActiveEnvironmentId();
  return id ? { [ENVIRONMENT_HEADER]: id } : {};
}

export type EnvironmentSwitchNotice = { name: string; color: string };
