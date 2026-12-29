import { getDb } from '../storage/db';
import { newId } from '../storage/ids';
import { assertAdmin, EnvironmentError, getEnvironmentAccess, type EnvironmentActor } from './environments.service';
import { appLevel, isWithin, MEMBER_ACCESS, type AppLevel, type Permissions } from './permissions';

export type PermissionGroup = {
  id: string; name: string; description: string; color: string;
  /** Given to whoever joins without a group of their own: public join, invitation without one, deleted group. */
  isDefault: boolean; permissions: Permissions; memberCount: number;
};
export type GroupInput = Pick<PermissionGroup, 'name' | 'description' | 'color' | 'permissions'>;
type Row = { id: string; environment_id: string; name: string; description: string; color: string; is_default: number; permissions_json: string };

const MAX_GROUPS = 30;

/** Raw reads: callers have checked access, and the environments module has created the tables. */
function rows(environmentId: string): Row[] {
  return getDb().prepare('SELECT * FROM environment_groups WHERE environment_id = ? ORDER BY is_default DESC, created_at, rowid').all(environmentId) as Row[];
}

function insert(environmentId: string, input: GroupInput, isDefault: boolean): string {
  const id = newId();
  getDb().prepare(`INSERT INTO environment_groups (id, environment_id, name, description, color, is_default, permissions_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, environmentId, input.name, input.description, input.color, isDefault ? 1 : 0,
    JSON.stringify(input.permissions), new Date().toISOString());
  return id;
}

/** The first group is the default one. Environments created before groups get theirs the first time it matters. */
export function createInitialGroups(environmentId: string, groups: GroupInput[]): void {
  if (groups.length > MAX_GROUPS) throw new EnvironmentError(`At most ${MAX_GROUPS} groups.`);
  assertDistinct(groups.map((group) => group.name));
  const list = groups.length ? groups : [{ name: 'Members', description: '', color: '#6b7280', permissions: MEMBER_ACCESS }];
  list.forEach((group, index) => insert(environmentId, group, index === 0));
}

function ensureDefault(environmentId: string): Row[] {
  const found = rows(environmentId);
  if (found.some((row) => row.is_default)) return found;
  createInitialGroups(environmentId, []);
  return rows(environmentId);
}

function assertDistinct(names: string[]): void {
  if (new Set(names.map((name) => name.toLowerCase())).size !== names.length) throw new EnvironmentError('Two groups cannot have the same name.', 409);
}

/** The group of a member, or null when they have the default one implicitly and none was ever set up. */
export function groupOf(environmentId: string, groupId: string | null): { id: string; name: string; permissions: Permissions } | null {
  const row = (groupId ? getDb().prepare('SELECT * FROM environment_groups WHERE id = ? AND environment_id = ?').get(groupId, environmentId) : undefined)
    ?? getDb().prepare('SELECT * FROM environment_groups WHERE environment_id = ? AND is_default = 1').get(environmentId);
  if (!row) return null;
  const { id, name, permissions_json } = row as Row;
  return { id, name, permissions: JSON.parse(permissions_json) as Permissions };
}

export function listGroups(actor: EnvironmentActor, environmentId: string): PermissionGroup[] {
  const access = getEnvironmentAccess(actor, environmentId);
  if (!access.permissions.settings.includes('members')) throw new EnvironmentError('You cannot see the groups of this environment.', 403, 'ENVIRONMENT_PERMISSION');
  return readGroups(environmentId);
}

/** The groups with what each may do in one app (no access check; callers must have validated access). */
export const groupsOf = (environmentId: string, appId: string): (PermissionGroup & { appLevel: AppLevel })[] =>
  readGroups(environmentId).map((group) => ({ ...group, appLevel: appLevel({ apps: null, permissions: group.permissions }, appId) }));

function readGroups(environmentId: string): PermissionGroup[] {
  const list = ensureDefault(environmentId);
  const counts = getDb().prepare(`SELECT group_id, COUNT(*) AS count FROM environment_members WHERE environment_id = ? AND role <> 'admin' GROUP BY group_id`)
    .all(environmentId) as { group_id: string | null; count: number }[];
  const known = new Set(list.map((row) => row.id));
  return list.map((row) => ({
    id: row.id, name: row.name, description: row.description, color: row.color, isDefault: Boolean(row.is_default),
    permissions: JSON.parse(row.permissions_json) as Permissions,
    memberCount: counts.filter((item) => item.group_id === row.id || (row.is_default && !known.has(item.group_id ?? ''))).reduce((sum, item) => sum + item.count, 0),
  }));
}

export function createGroup(actor: EnvironmentActor, environmentId: string, input: GroupInput): PermissionGroup[] {
  assertAdmin(actor, environmentId);
  const current = ensureDefault(environmentId);
  if (current.length >= MAX_GROUPS) throw new EnvironmentError(`At most ${MAX_GROUPS} groups.`);
  assertDistinct([...current.map((row) => row.name), input.name]);
  insert(environmentId, input, false);
  return listGroups(actor, environmentId);
}

function requireGroup(environmentId: string, id: string): Row {
  const row = rows(environmentId).find((item) => item.id === id);
  if (!row) throw new EnvironmentError('Group not found.', 404);
  return row;
}

export function updateGroup(actor: EnvironmentActor, environmentId: string, id: string, patch: Partial<GroupInput>): PermissionGroup[] {
  assertAdmin(actor, environmentId);
  const row = requireGroup(environmentId, id);
  const next = { name: row.name, description: row.description, color: row.color, permissions: JSON.parse(row.permissions_json) as Permissions, ...patch };
  assertDistinct([...rows(environmentId).filter((item) => item.id !== id).map((item) => item.name), next.name]);
  getDb().prepare('UPDATE environment_groups SET name = ?, description = ?, color = ?, permissions_json = ? WHERE id = ?')
    .run(next.name, next.description, next.color, JSON.stringify(next.permissions), id);
  return listGroups(actor, environmentId);
}

/** Its members, and the people invited into it, fall back to the default group. */
export function deleteGroup(actor: EnvironmentActor, environmentId: string, id: string): PermissionGroup[] {
  assertAdmin(actor, environmentId);
  if (requireGroup(environmentId, id).is_default) throw new EnvironmentError('The default group cannot be deleted.', 409);
  getDb().transaction(() => {
    getDb().prepare('UPDATE environment_members SET group_id = NULL WHERE environment_id = ? AND group_id = ?').run(environmentId, id);
    getDb().prepare('DELETE FROM environment_groups WHERE id = ?').run(id);
  })();
  return listGroups(actor, environmentId);
}

/**
 * Checks that the actor may give this role and group: administrators any of them, someone trusted with members only
 * groups that hold nothing they do not have themselves. Returns the group to store.
 */
export function assertCanGrant(actor: EnvironmentActor, environmentId: string, role: 'admin' | 'member', groupId: string | null): string | null {
  const access = getEnvironmentAccess(actor, environmentId);
  if (groupId) requireGroup(environmentId, groupId);
  if (access.canManage) return role === 'admin' ? null : groupId;
  if (role === 'admin') throw new EnvironmentError('Only administrators can name another one.', 403, 'ENVIRONMENT_PERMISSION');
  if (!isWithin(groupOf(environmentId, groupId)?.permissions ?? MEMBER_ACCESS, access.permissions)) {
    throw new EnvironmentError('This group has more access than you do.', 403, 'ENVIRONMENT_PERMISSION');
  }
  return groupId;
}
