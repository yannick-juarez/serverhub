/**
 * What a member may do in an environment. Administrators can do everything; every other member belongs to one group
 * (the default one unless told otherwise), which gives a level per app and the settings areas it may change.
 */
export type AppLevel = 'none' | 'read' | 'write';
export const APP_LEVELS: readonly AppLevel[] = ['none', 'read', 'write'];

/** Parts of the environment's settings a group can be trusted with. Deleting it and editing groups stay with administrators. */
export const SETTINGS_AREAS = ['general', 'banner', 'apps', 'members', 'sources'] as const;
export type SettingsArea = (typeof SETTINGS_AREAS)[number];

export type Permissions = {
  /** Level of the apps not listed below, including the ones added to the platform later. */
  defaultLevel: AppLevel;
  apps: Record<string, AppLevel>;
  settings: SettingsArea[];
};

export const FULL_ACCESS: Permissions = { defaultLevel: 'write', apps: {}, settings: [...SETTINGS_AREAS] };
/** What members could do before groups existed. */
export const MEMBER_ACCESS: Permissions = { defaultLevel: 'write', apps: {}, settings: [] };

/** Apps that show this server itself, whatever the environment: its processes, services, disks and logs. Files only shows Assets and Sources. */
export const SERVER_APPS: readonly string[] = ['monitoring'];
/** Apps that come with every environment: they cannot be uninstalled or hidden. Rights still apply. */
const NATIVE_APPS = ['graph', 'folders', 'sources'];
export const withNativeApps = (apps: string[]): string[] => [...apps, ...NATIVE_APPS.filter((id) => !apps.includes(id))];

/** Every app with an API. Only needed to say "all but the server's" where a list of apps is expected. */
const APP_IDS = [
  'calendar', 'contacts', 'desktop', 'feeds', 'folders', 'globe', 'graph', 'inventary', 'map', 'mail', 'messages', 'monitoring', 'notes',
  'notes-graph', 'orders', 'sat', 'situations', 'sources', 'stats', 'table', 'tasks', 'ui-library',
];

type AppScope = { apps: string[] | null; serverAccess?: boolean };

/** The apps of an environment as the server runs them (`null` = all), without the server's own when it has no access to it. */
export function effectiveApps({ apps, serverAccess = true }: AppScope): string[] | null {
  return serverAccess ? apps : (apps ?? APP_IDS).filter((id) => !SERVER_APPS.includes(id));
}

/** Built into the shell: an environment cannot uninstall them, but a group can be refused them. */
const BUILT_IN = ['copilot'];

export function isAppEnabled(environment: AppScope, appId: string): boolean {
  if (BUILT_IN.includes(appId)) return true;
  if (environment.serverAccess === false && SERVER_APPS.includes(appId)) return false;
  return environment.apps === null || environment.apps.includes(appId);
}

/** Own keys only: an app id is user input, and "constructor" is not a level. */
const levelIn = (permissions: Permissions, appId: string): AppLevel =>
  Object.prototype.hasOwnProperty.call(permissions.apps, appId) ? permissions.apps[appId] : permissions.defaultLevel;

export function appLevel(access: AppScope & { permissions: Permissions }, appId: string): AppLevel {
  return isAppEnabled(access, appId) ? levelIn(access.permissions, appId) : 'none';
}

/** The apps someone's work done by graphs may read and write; `null` = all. */
export function appScope(access: AppScope & { permissions: Permissions }): { apps: string[] | null; writableApps: string[] | null } {
  const apps = effectiveApps(access);
  const { defaultLevel, apps: levels } = access.permissions;
  if (defaultLevel === 'write' && Object.values(levels).every((level) => level === 'write')) return { apps, writableApps: apps };
  const list = apps ?? APP_IDS;
  return {
    apps: list.filter((id) => levelIn(access.permissions, id) !== 'none'),
    writableApps: list.filter((id) => levelIn(access.permissions, id) === 'write'),
  };
}

const rank = (level: AppLevel): number => APP_LEVELS.indexOf(level);
export const levelAllows = (level: AppLevel, needed: AppLevel): boolean => rank(level) >= rank(needed);

/** True when `inner` gives nothing `outer` does not: nobody hands out more than they have. */
export function isWithin(inner: Permissions, outer: Permissions): boolean {
  const apps = new Set([...Object.keys(inner.apps), ...Object.keys(outer.apps)]);
  return levelAllows(outer.defaultLevel, inner.defaultLevel)
    && [...apps].every((id) => levelAllows(levelIn(outer, id), levelIn(inner, id)))
    && inner.settings.every((area) => outer.settings.includes(area));
}

const APP_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

export function parsePermissions(value: unknown): Permissions | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { defaultLevel, apps, settings } = value as Record<string, unknown>;
  const isLevel = (item: unknown): item is AppLevel => APP_LEVELS.includes(item as AppLevel);
  if (!isLevel(defaultLevel) || !apps || typeof apps !== 'object' || Array.isArray(apps) || !Array.isArray(settings)) return null;
  const entries = Object.entries(apps);
  if (entries.length > 100 || entries.some(([id, level]) => !APP_ID.test(id) || !isLevel(level))) return null;
  if (settings.some((area) => !SETTINGS_AREAS.includes(area as SettingsArea))) return null;
  return { defaultLevel, apps: Object.fromEntries(entries) as Record<string, AppLevel>, settings: SETTINGS_AREAS.filter((area) => settings.includes(area)) };
}
