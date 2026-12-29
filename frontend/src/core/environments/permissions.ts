import type { AppLevel, Environment, Permissions, PermissionGroupInput, SettingsArea } from "../../api/environments";

/** Same rules as the server (backend/src/modules/environments/permissions.ts), which enforces them: here they only shape the interface. */

/** Apps that show this server itself. An environment without server access never has them. */
export const SERVER_APPS: readonly string[] = ["monitoring"];
/** Built into the shell: not installed or removed, but a group can be refused them. */
const BUILT_IN: readonly string[] = ["copilot"];

export const SETTINGS_AREAS: { value: SettingsArea; label: string; description: string }[] = [
  { value: "general", label: "Identity", description: "Name, description, color, icon and who can find it" },
  { value: "banner", label: "Banner", description: "The message at the top of every page" },
  { value: "apps", label: "Apps", description: "Which apps are installed, shown in the dock, their order and settings" },
  { value: "members", label: "People", description: "Invite, remove and move people, in groups with no more access than their own" },
  { value: "sources", label: "Sources", description: "Connect databases, stores, mailboxes, APIs and AI agents" },
];

export const LEVELS: { value: AppLevel; label: string }[] = [
  { value: "none", label: "No access" },
  { value: "read", label: "Read only" },
  { value: "write", label: "Full access" },
];

type Access = Pick<Environment, "apps" | "serverAccess" | "permissions">;

export function inEnvironment(environment: Pick<Environment, "apps" | "serverAccess">, appId: string): boolean {
  if (BUILT_IN.includes(appId)) return true;
  if (!environment.serverAccess && SERVER_APPS.includes(appId)) return false;
  return environment.apps === null || environment.apps.includes(appId);
}

export const levelOf = (permissions: Permissions, appId: string): AppLevel =>
  Object.prototype.hasOwnProperty.call(permissions.apps, appId) ? permissions.apps[appId] : permissions.defaultLevel;

/** What the signed-in user may do in an app of this environment. */
export const appAccess = (environment: Access | null, appId: string): AppLevel =>
  !environment ? "write"
    // Whoever may change the connections can open the app that lists them.
    : appId === "sources" && canSet(environment, "sources") ? "write"
    : inEnvironment(environment, appId) ? levelOf(environment.permissions, appId) : "none";

export const canSet = (environment: Pick<Environment, "permissions"> | null, area: SettingsArea): boolean =>
  environment?.permissions.settings.includes(area) ?? false;

const RANK: Record<AppLevel, number> = { none: 0, read: 1, write: 2 };
/** True when `inner` gives nothing `outer` does not: nobody hands out more than they have. */
export function isWithin(inner: Permissions, outer: Permissions): boolean {
  return RANK[inner.defaultLevel] <= RANK[outer.defaultLevel]
    && [...Object.keys(inner.apps), ...Object.keys(outer.apps)].every((id) => RANK[levelOf(inner, id)] <= RANK[levelOf(outer, id)])
    && inner.settings.every((area) => outer.settings.includes(area));
}

/** Sets one app. Levels equal to the default are not stored, so the app follows the default if it changes. */
export function withAppLevel(permissions: Permissions, appId: string, level: AppLevel): Permissions {
  const apps = Object.fromEntries(Object.entries(permissions.apps).filter(([id]) => id !== appId));
  return { ...permissions, apps: level === permissions.defaultLevel ? apps : { ...apps, [appId]: level } };
}

/** Changes the default; apps set apart keep their level. */
export const withDefaultLevel = (permissions: Permissions, defaultLevel: AppLevel): Permissions =>
  ({ ...permissions, defaultLevel, apps: Object.fromEntries(Object.entries(permissions.apps).filter(([, level]) => level !== defaultLevel)) });

export type GroupTemplate = PermissionGroupInput & { id: string };

/** Starting points, all editable. Ids the environment does not have are harmless. */
export const GROUP_TEMPLATES: GroupTemplate[] = [
  { id: "members", name: "Members", description: "Every app, no settings", color: "#3b82f6", permissions: { defaultLevel: "write", apps: {}, settings: [] } },
  { id: "no-graphs", name: "Contributors", description: "Every app but Graph and the server's own, no settings", color: "#14b8a6",
    permissions: { defaultLevel: "write", apps: { graph: "none", folders: "none", monitoring: "none" }, settings: [] } },
  { id: "readers", name: "Readers", description: "Sees the apps, changes nothing", color: "#6b7280", permissions: { defaultLevel: "read", apps: { folders: "none", monitoring: "none", copilot: "none" }, settings: [] } },
  { id: "interns", name: "Interns", description: "Messages, tasks, notes and calendar only", color: "#f59e0b",
    permissions: { defaultLevel: "none", apps: { messages: "write", tasks: "write", notes: "write", calendar: "write", contacts: "read" }, settings: [] } },
  { id: "it", name: "IT", description: "Every app and the sources and monitoring included", color: "#ef4444",
    permissions: { defaultLevel: "write", apps: {}, settings: ["apps", "sources"] } },
  { id: "managers", name: "Managers", description: "Every app, and invites people", color: "#a855f7", permissions: { defaultLevel: "write", apps: {}, settings: ["banner", "members"] } },
];

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** "Full access to 12 apps, read only on 2, settings: Banner". */
export function describePermissions(permissions: Permissions, appIds: string[]): string {
  const count = (level: AppLevel) => appIds.filter((id) => levelOf(permissions, id) === level).length;
  const [write, read] = [count("write"), count("read")];
  const apps = write === appIds.length ? "Full access to every app" : read === appIds.length ? "Read only on every app"
    : [write ? `Full access to ${plural(write, "app")}` : "", read ? `${write ? "read" : "Read"} only on ${plural(read, "app")}` : ""].filter(Boolean).join(", ") || "No app";
  const areas = SETTINGS_AREAS.filter((area) => permissions.settings.includes(area.value)).map((area) => area.label.toLowerCase());
  return areas.length ? `${apps}. Can change: ${areas.join(", ")}` : apps;
}
