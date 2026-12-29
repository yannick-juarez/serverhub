import { apiRequest } from "./http";

export type EnvironmentRole = "admin" | "member";

export type AppLevel = "none" | "read" | "write";
/** Parts of the environment's settings a group can be trusted with. The rest stays with administrators. */
export type SettingsArea = "general" | "banner" | "apps" | "members" | "sources";
/** What a member may do. `defaultLevel` is the level of the apps not listed in `apps`. */
export type Permissions = { defaultLevel: AppLevel; apps: Record<string, AppLevel>; settings: SettingsArea[] };
export type PermissionGroupInput = { name: string; description: string; color: string; permissions: Permissions };
export type PermissionGroup = PermissionGroupInput & {
  id: string;
  /** Given to whoever joins without a group of their own. */
  isDefault: boolean;
  memberCount: number;
};

/** `private`: members only. `public`: every account of the platform can find it and join it as a member. */
export type EnvironmentVisibility = "private" | "public";

export type EnvironmentBanner = {
  label: string;
  background: string;
  foreground: string;
};

export type Environment = {
  id: string;
  name: string;
  description: string;
  color: string;
  /** Address of its image (see `iconSrc`), or null for a plain color dot. */
  icon: string | null;
  visibility: EnvironmentVisibility;
  banner: EnvironmentBanner | null;
  /** Ordered list of enabled application ids; `null` enables every application. */
  apps: string[] | null;
  /** Can use this server itself: its files, monitoring and local addresses. */
  serverAccess: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  role: EnvironmentRole | null;
  /** Administrator of the environment or of the platform. For one part of the settings, use `canSet`. */
  canManage: boolean;
  /** What the signed-in user may do in it. */
  permissions: Permissions;
  group: { id: string; name: string } | null;
  memberCount: number;
};

export type EnvironmentInput = {
  name: string;
  description?: string;
  color?: string;
  /** A new image as a data URL; null removes the current one. */
  icon?: string | null;
  visibility?: EnvironmentVisibility;
  banner?: EnvironmentBanner | null;
  apps?: string[] | null;
  serverAccess?: boolean;
};

/** Creation only: afterwards the Apps page changes them. */
export type EnvironmentStart = {
  uninstalledApps?: string[]; hiddenApps?: string[];
  /** The first one is the default group. None: a single group with every app and no settings. */
  groups?: PermissionGroupInput[];
};

export type PublicEnvironment = Pick<Environment, "id" | "name" | "description" | "color" | "icon" | "memberCount">;

export type EnvironmentMember = {
  userId: string;
  username: string;
  displayName: string;
  title: string;
  avatarUrl: string | null;
  role: EnvironmentRole;
  /** Null for administrators, who need none. */
  groupId: string | null;
  isPlatformAdmin: boolean;
  joinedAt: string;
};

export type InvitableUser = { userId: string; username: string };

const base = (id: string) => `/environments/${encodeURIComponent(id)}`;

export const listEnvironments = (): Promise<Environment[]> => apiRequest("/environments");
export const createEnvironment = (input: EnvironmentInput & EnvironmentStart): Promise<Environment> =>
  apiRequest("/environments", { method: "POST", body: input });
export const updateEnvironment = (id: string, patch: Partial<EnvironmentInput>): Promise<Environment> =>
  apiRequest(base(id), { method: "PATCH", body: patch });
export const deleteEnvironment = (id: string): Promise<void> => apiRequest(base(id), { method: "DELETE" });

/** Public environments the user is not a member of yet. */
export const listPublicEnvironments = (): Promise<PublicEnvironment[]> => apiRequest("/public-environments");
export const joinPublicEnvironment = (id: string): Promise<Environment> =>
  apiRequest(`/public-environments/${encodeURIComponent(id)}/join`, { method: "POST", body: {} });

export const listEnvironmentMembers = (id: string): Promise<EnvironmentMember[]> => apiRequest(`${base(id)}/members`);
export const listInvitableUsers = (id: string): Promise<InvitableUser[]> => apiRequest(`${base(id)}/invitable-users`);
export const addEnvironmentMember = (id: string, username: string, role: EnvironmentRole, groupId: string | null): Promise<EnvironmentMember[]> =>
  apiRequest(`${base(id)}/members`, { method: "POST", body: { username, role, groupId } });
export const updateEnvironmentMember = (id: string, userId: string, patch: { role?: EnvironmentRole; groupId?: string | null }): Promise<EnvironmentMember[]> =>
  apiRequest(`${base(id)}/members/${encodeURIComponent(userId)}`, { method: "PATCH", body: patch });
export const removeEnvironmentMember = (id: string, userId: string): Promise<EnvironmentMember[]> =>
  apiRequest(`${base(id)}/members/${encodeURIComponent(userId)}`, { method: "DELETE" });

/** Every change answers with the whole list. */
export const listGroups = (id: string): Promise<PermissionGroup[]> => apiRequest(`${base(id)}/groups`);
export const createGroup = (id: string, input: PermissionGroupInput): Promise<PermissionGroup[]> =>
  apiRequest(`${base(id)}/groups`, { method: "POST", body: input });
export const updateGroup = (id: string, groupId: string, patch: Partial<PermissionGroupInput>): Promise<PermissionGroup[]> =>
  apiRequest(`${base(id)}/groups/${encodeURIComponent(groupId)}`, { method: "PATCH", body: patch });
export const deleteGroup = (id: string, groupId: string): Promise<PermissionGroup[]> =>
  apiRequest(`${base(id)}/groups/${encodeURIComponent(groupId)}`, { method: "DELETE" });
