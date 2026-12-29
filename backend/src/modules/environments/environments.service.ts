import { getDb } from '../storage/db';
import { randomBytes } from 'crypto';
import { listProfiles, type StoredImage } from '../accounts/profiles.service';
import { DEFAULT_ENVIRONMENT_ID, ensureStorageReady } from '../storage/storage.service';
import { assertCanGrant, createInitialGroups, groupOf, type GroupInput } from './groups.service';
import { appLevel, effectiveApps, FULL_ACCESS, isWithin, MEMBER_ACCESS, withNativeApps, type AppLevel, type Permissions, type SettingsArea } from './permissions';

export { isAppEnabled } from './permissions';

export type EnvironmentRole = 'admin' | 'member';
/** `private`: members only. `public`: every account of the platform can find it and join it as a member. */
export type EnvironmentVisibility = 'private' | 'public';
export type EnvironmentBanner = { label: string; background: string; foreground: string };

export interface Environment {
  id: string;
  name: string;
  description: string;
  color: string;
  /** Address of the image someone uploaded, or null for a plain color dot. */
  icon: string | null;
  visibility: EnvironmentVisibility;
  banner: EnvironmentBanner | null;
  /** Ordered list of enabled application ids; `null` means every application is enabled. */
  apps: string[] | null;
  /** The environment may use this server itself: Monitoring, its local folders, its local network. Decided by platform administrators. */
  serverAccess: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface EnvironmentAccess extends Environment {
  /** Membership role; `null` when the user only has access as a platform administrator. */
  role: EnvironmentRole | null;
  /** Administrator: every permission, plus groups, other administrators and deletion. */
  canManage: boolean;
  permissions: Permissions;
  /** Group of a member who is not an administrator. */
  group: { id: string; name: string } | null;
  memberCount: number;
}

export interface EnvironmentMember {
  userId: string;
  username: string;
  displayName: string;
  title: string;
  avatarUrl: string | null;
  role: EnvironmentRole;
  /** Null for administrators, and for members who simply have the default group. */
  groupId: string | null;
  isPlatformAdmin: boolean;
  joinedAt: string;
}

export interface EnvironmentInput {
  name: string;
  description: string;
  color: string;
  /** Null removes it; absent keeps the current one. */
  icon?: StoredImage | null;
  visibility?: EnvironmentVisibility;
  banner: EnvironmentBanner | null;
  apps: string[] | null;
  serverAccess?: boolean;
}

/** What someone who is not a member may know of a public environment. */
export type PublicEnvironment = Pick<Environment, 'id' | 'name' | 'description' | 'color' | 'icon'> & { memberCount: number };

export type EnvironmentActor = { username: string; is_admin: boolean };

export class EnvironmentError extends Error {
  constructor(message: string, public readonly statusCode = 400, public readonly code?: string) {
    super(message);
  }
}

type Connection = ReturnType<typeof getDb>;
type EnvironmentRow = {
  id: string;
  name: string;
  description: string;
  color: string;
  icon: string | null;
  visibility: EnvironmentVisibility;
  banner_json: string | null;
  apps_json: string | null;
  server_access: number;
  created_by: string;
  created_at: string;
  updated_at: string;
};
type UserRow = { user_id: string; username: string; is_admin: number; workspace_id: string };

const DEFAULT_COLORS = ['#6366f1', '#22c55e', '#f97316', '#0ea5e9', '#ec4899', '#eab308', '#14b8a6', '#ef4444'];

let initializedDb: Connection | undefined;

function db(): Connection {
  const connection = getDb();
  if (initializedDb !== connection) {
    ensureStorageReady();
    connection.exec(`
      CREATE TABLE IF NOT EXISTS environments (
        id          TEXT PRIMARY KEY NOT NULL,
        name        TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        color       TEXT NOT NULL,
        banner_json TEXT,
        apps_json   TEXT,
        created_by  TEXT NOT NULL,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS environment_members (
        environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
        user_id        TEXT NOT NULL,
        role           TEXT NOT NULL CHECK (role IN ('admin', 'member')),
        joined_at      TEXT NOT NULL,
        PRIMARY KEY (environment_id, user_id)
      );
      CREATE TABLE IF NOT EXISTS environment_preferences (
        environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
        key            TEXT NOT NULL,
        value          TEXT NOT NULL,
        PRIMARY KEY (environment_id, key)
      );
      CREATE TABLE IF NOT EXISTS environment_groups (
        id               TEXT PRIMARY KEY NOT NULL,
        environment_id   TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
        name             TEXT NOT NULL,
        description      TEXT NOT NULL DEFAULT '',
        color            TEXT NOT NULL,
        is_default       INTEGER NOT NULL DEFAULT 0,
        permissions_json TEXT NOT NULL,
        created_at       TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS environment_icons (
        id             TEXT PRIMARY KEY NOT NULL,
        environment_id TEXT NOT NULL UNIQUE REFERENCES environments(id) ON DELETE CASCADE,
        mime           TEXT NOT NULL,
        data           BLOB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_environment_groups ON environment_groups(environment_id);
      CREATE INDEX IF NOT EXISTS idx_environment_members_user ON environment_members(user_id);
    `);
    if (!tableHasColumn(connection, 'environments', 'icon')) connection.exec('ALTER TABLE environments ADD COLUMN icon TEXT');
    if (!tableHasColumn(connection, 'environments', 'visibility')) {
      connection.exec("ALTER TABLE environments ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'");
    }
    if (!tableHasColumn(connection, 'environment_members', 'group_id')) connection.exec('ALTER TABLE environment_members ADD COLUMN group_id TEXT');
    // Environments created before this existed had the server's files and monitoring: they keep them.
    if (!tableHasColumn(connection, 'environments', 'server_access')) {
      connection.exec('ALTER TABLE environments ADD COLUMN server_access INTEGER NOT NULL DEFAULT 1');
    }
    initializedDb = connection;
    seedEnvironments(connection);
    splitTasksFromPlanning(connection);
    splitAppPreferences(connection);
  }
  return connection;
}

function tableHasColumn(connection: Connection, table: string, column: string): boolean {
  return Boolean(connection.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ? LIMIT 1').get(table, column));
}

function readPreference(connection: Connection, key: string): unknown {
  const row = connection.prepare('SELECT value FROM preferences WHERE key = ?').get(key) as { value: string } | undefined;
  if (!row) return undefined;
  try {
    return JSON.parse(row.value);
  } catch {
    return undefined;
  }
}

function humanize(id: string): string {
  if (id === DEFAULT_ENVIRONMENT_ID) return 'Principal';
  return id.replace(/[-_]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/**
 * Turns the legacy "workspaces" (workspace preferences + workspace_id columns) into real environments the
 * first time the feature runs, and assigns every unscoped record to the primary (first) environment.
 */
function seedEnvironments(connection: Connection): void {
  const count = (connection.prepare('SELECT COUNT(*) AS c FROM environments').get() as { c: number }).c;
  if (count > 0) return;

  type LegacyRecord = Record<string, unknown>;
  const asRecords = (value: unknown): LegacyRecord[] => (Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : []);
  const legacyBanners = asRecords(readPreference(connection, 'workspaceBanners'));
  const legacyWorkspaces = asRecords(readPreference(connection, 'workspaces'));
  const users = connection.prepare('SELECT user_id, username, is_admin, workspace_id FROM users ORDER BY created_at').all() as UserRow[];
  const usedWorkspaceIds = (connection.prepare(`
    SELECT workspace_id FROM channels UNION SELECT workspace_id FROM messages
    UNION SELECT workspace_id FROM direct_conversations UNION SELECT workspace_id FROM group_conversations
  `).all() as { workspace_id: string }[]).map((row) => row.workspace_id);

  const seeds = new Map<string, { name: string; banner: EnvironmentBanner | null }>();
  const add = (rawId: unknown, label?: unknown, bannerId?: unknown): void => {
    const id = typeof rawId === 'string' ? rawId.trim() : '';
    if (!id || seeds.has(id)) return;
    const banner = legacyBanners.find((item) => item.id === bannerId);
    seeds.set(id, {
      name: typeof label === 'string' && label.trim() ? label.trim().slice(0, 60) : humanize(id),
      banner: banner && typeof banner.label === 'string' && typeof banner.background === 'string' && typeof banner.foreground === 'string'
        ? { label: banner.label, background: banner.background, foreground: banner.foreground }
        : null,
    });
  };
  for (const user of users) add(user.workspace_id);
  for (const id of usedWorkspaceIds) add(id);
  for (const workspace of legacyWorkspaces) add(workspace.id, workspace.label, workspace.bannerId);
  if (seeds.size === 0) add(DEFAULT_ENVIRONMENT_ID);

  const now = new Date().toISOString();
  const createdBy = users.find((user) => user.is_admin)?.username ?? users[0]?.username ?? 'system';
  const insertEnvironment = connection.prepare(`INSERT INTO environments
    (id, name, description, color, banner_json, apps_json, created_by, created_at, updated_at)
    VALUES (?, ?, '', ?, ?, NULL, ?, ?, ?)`);
  const insertMember = connection.prepare(`INSERT OR IGNORE INTO environment_members
    (environment_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)`);

  connection.transaction(() => {
    let index = 0;
    for (const [id, seed] of seeds) {
      insertEnvironment.run(id, seed.name, DEFAULT_COLORS[index % DEFAULT_COLORS.length], seed.banner ? JSON.stringify(seed.banner) : null, createdBy, now, now);
      for (const user of users) {
        if (user.is_admin) insertMember.run(id, user.user_id, 'admin', now);
        else if (user.workspace_id === id) insertMember.run(id, user.user_id, 'member', now);
      }
      index += 1;
    }
    assignOrphans(connection, [...seeds.keys()][0]);
  })();
  console.log(`[environments] Seeded ${seeds.size} environment(s) from legacy workspaces`);
}

/** Tasks used to be a view of Planning: an environment that lists Planning keeps its tasks when they become their own app. */
function splitTasksFromPlanning(connection: Connection): void {
  connection.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL)');
  connection.transaction(() => {
    const first = connection.prepare('INSERT OR IGNORE INTO schema_migrations (name, applied_at) VALUES (?, ?)')
      .run('tasks-app-v1', new Date().toISOString()).changes === 1;
    if (!first) return;
    const rows = connection.prepare('SELECT id, apps_json FROM environments WHERE apps_json IS NOT NULL').all() as { id: string; apps_json: string }[];
    for (const row of rows) {
      const apps = JSON.parse(row.apps_json) as string[];
      if (!apps.includes('calendar') || apps.includes('tasks')) continue;
      apps.splice(apps.indexOf('calendar') + 1, 0, 'tasks');
      connection.prepare('UPDATE environments SET apps_json = ? WHERE id = ?').run(JSON.stringify(apps), row.id);
    }
  })();
}

/** Preferences each environment keeps for itself: installed apps, apps hidden from the dock, dock order of each user. */
export const ENVIRONMENT_PREFERENCE_KEYS: readonly string[] = ['appEnabledById', 'appVisibilityById', 'sideDockNavOrderByUser'];

/** These preferences used to be shared by the whole platform: every existing environment starts from its own copy. */
function splitAppPreferences(connection: Connection): void {
  connection.transaction(() => {
    const first = connection.prepare('INSERT OR IGNORE INTO schema_migrations (name, applied_at) VALUES (?, ?)')
      .run('environment-preferences-v1', new Date().toISOString()).changes === 1;
    if (!first) return;
    const copy = connection.prepare(`INSERT OR IGNORE INTO environment_preferences (environment_id, key, value)
      SELECT e.id, p.key, p.value FROM environments e JOIN preferences p ON p.key = ?`);
    for (const key of ENVIRONMENT_PREFERENCE_KEYS) copy.run(key);
  })();
}

function assignOrphans(connection: Connection, environmentId: string): void {
  connection.prepare('UPDATE calendars SET environment_id = ? WHERE environment_id IS NULL').run(environmentId);
  connection.prepare('UPDATE calendar_tasks SET environment_id = ? WHERE environment_id IS NULL').run(environmentId);
  connection.prepare("UPDATE calendar_masks SET environment_id = ? WHERE environment_id IS NULL AND type <> 'native'").run(environmentId);
  if (tableHasColumn(connection, 'inventory_contexts', 'environmentId')) {
    connection.prepare('UPDATE inventory_contexts SET environmentId = ? WHERE environmentId IS NULL').run(environmentId);
  }
  if (tableHasColumn(connection, 'contacts', 'environmentId')) {
    connection.prepare('UPDATE contacts SET environmentId = ? WHERE environmentId IS NULL').run(environmentId);
  }
}

/** Oldest environment; adopts legacy records created before environments existed. */
export function getPrimaryEnvironmentId(): string {
  const row = db().prepare('SELECT id FROM environments ORDER BY created_at, rowid LIMIT 1').get() as { id: string } | undefined;
  return row?.id ?? DEFAULT_ENVIRONMENT_ID;
}

/** Former app id → current id: an environment that allowed the old app allows the renamed one. */
const RENAMED_APPS: Record<string, string> = { database: 'table' };
const withRenamedApps = (apps: string[]): string[] => [...new Set(apps.map((id) => RENAMED_APPS[id] ?? id))];

// ── Icons ────────────────────────────────────────────────────────────────────

/** `environments.icon` holds the id of an image, renewed with it so that it can be cached. Anything else is no icon. */
export const iconUrl = (id: string | null): string | null => id && /^[\w-]{22}$/.test(id) ? `/api/environment-icons/${id}` : null;

function writeIcon(environmentId: string, image: StoredImage | null): void {
  const id = image ? randomBytes(16).toString('base64url') : null;
  db().prepare('DELETE FROM environment_icons WHERE environment_id = ?').run(environmentId);
  if (image) db().prepare('INSERT INTO environment_icons (id, environment_id, mime, data) VALUES (?, ?, ?, ?)').run(id, environmentId, image.mime, image.data);
  db().prepare('UPDATE environments SET icon = ? WHERE id = ?').run(id, environmentId);
}

export function readIcon(id: string): StoredImage | null {
  return (db().prepare('SELECT mime, data FROM environment_icons WHERE id = ?').get(id) as StoredImage | undefined) ?? null;
}

function fromRow(row: EnvironmentRow): Environment {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    color: row.color,
    icon: iconUrl(row.icon),
    visibility: row.visibility === 'public' ? 'public' : 'private',
    banner: row.banner_json ? JSON.parse(row.banner_json) as EnvironmentBanner : null,
    apps: row.apps_json ? withNativeApps(withRenamedApps(JSON.parse(row.apps_json) as string[])) : null,
    serverAccess: Boolean(row.server_access),
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function findUser(username: string): UserRow | undefined {
  return db().prepare('SELECT user_id, username, is_admin, workspace_id FROM users WHERE username = ? COLLATE NOCASE')
    .get(username.trim()) as UserRow | undefined;
}

function findEnvironment(id: string): Environment | undefined {
  const row = db().prepare('SELECT * FROM environments WHERE id = ?').get(id) as EnvironmentRow | undefined;
  return row ? fromRow(row) : undefined;
}

type Membership = { role: EnvironmentRole; groupId: string | null };
function membership(environmentId: string, userId: string | undefined): Membership | null {
  if (!userId) return null;
  return (db().prepare('SELECT role, group_id AS groupId FROM environment_members WHERE environment_id = ? AND user_id = ?')
    .get(environmentId, userId) as Membership | undefined) ?? null;
}
const membershipRole = (environmentId: string, userId: string | undefined): EnvironmentRole | null => membership(environmentId, userId)?.role ?? null;

function memberCount(environmentId: string): number {
  return (db().prepare('SELECT COUNT(*) AS c FROM environment_members WHERE environment_id = ?').get(environmentId) as { c: number }).c;
}

function toAccess(environment: Environment, actor: EnvironmentActor, member: Membership | null): EnvironmentAccess {
  const canManage = member?.role === 'admin' || actor.is_admin;
  const group = canManage ? null : groupOf(environment.id, member?.groupId ?? null);
  return {
    ...environment, role: member?.role ?? null, canManage,
    permissions: canManage ? FULL_ACCESS : group?.permissions ?? MEMBER_ACCESS,
    group: group && { id: group.id, name: group.name },
    memberCount: memberCount(environment.id),
  };
}

/** Environments visible to the actor: memberships, or every environment for platform administrators. */
export function listEnvironments(actor: EnvironmentActor): EnvironmentAccess[] {
  const user = findUser(actor.username);
  const rows = actor.is_admin
    ? db().prepare('SELECT * FROM environments ORDER BY created_at, rowid').all() as EnvironmentRow[]
    : db().prepare(`SELECT e.* FROM environments e JOIN environment_members m ON m.environment_id = e.id
        WHERE m.user_id = ? ORDER BY e.created_at, e.rowid`).all(user?.user_id ?? '') as EnvironmentRow[];
  return rows.map((row) => toAccess(fromRow(row), actor, membership(row.id, user?.user_id)));
}

export function getEnvironmentAccess(actor: EnvironmentActor, environmentId: string): EnvironmentAccess {
  const environment = findEnvironment(environmentId);
  if (!environment) throw new EnvironmentError('Environment not found.', 404, 'ENVIRONMENT_NOT_FOUND');
  const member = membership(environmentId, findUser(actor.username)?.user_id);
  if (!member && !actor.is_admin) {
    throw new EnvironmentError('You do not have access to this environment.', 403, 'ENVIRONMENT_FORBIDDEN');
  }
  return toAccess(environment, actor, member);
}

/** An environment as someone sees it who only received a file from it: nothing of it is theirs to open, whoever they are there. */
export function getGuestAccess(environmentId: string): EnvironmentAccess {
  const environment = findEnvironment(environmentId);
  if (!environment) throw new EnvironmentError('Environment not found.', 404, 'ENVIRONMENT_NOT_FOUND');
  return {
    ...environment, role: null, canManage: false, group: null, memberCount: memberCount(environmentId),
    permissions: { defaultLevel: 'none', apps: {}, settings: [] },
  };
}

/** Resolves the environment of a request: the requested one, or the first accessible one. */
export function resolveRequestEnvironment(actor: EnvironmentActor, requestedId?: string): EnvironmentAccess {
  if (requestedId) return getEnvironmentAccess(actor, requestedId);
  const [first] = listEnvironments(actor);
  if (!first) throw new EnvironmentError('You do not belong to any environment.', 403, 'NO_ENVIRONMENT');
  return first;
}

/** Preferences of one environment (no access check; callers must have validated access). */
export function readEnvironmentPreferences(environmentId: string): Record<string, unknown> {
  const rows = db().prepare('SELECT key, value FROM environment_preferences WHERE environment_id = ?')
    .all(environmentId) as { key: string; value: string }[];
  return Object.fromEntries(rows.map((row) => [row.key, JSON.parse(row.value) as unknown]));
}

export function writeEnvironmentPreferences(environmentId: string, patch: Record<string, unknown>): void {
  const save = db().prepare(`INSERT INTO environment_preferences (environment_id, key, value) VALUES (?, ?, ?)
    ON CONFLICT (environment_id, key) DO UPDATE SET value = excluded.value`);
  db().transaction(() => {
    for (const [key, value] of Object.entries(patch)) save.run(environmentId, key, JSON.stringify(value));
  })();
}

export function assertAdmin(actor: EnvironmentActor, environmentId: string): EnvironmentAccess {
  const access = getEnvironmentAccess(actor, environmentId);
  if (!access.canManage) {
    throw new EnvironmentError('Only environment administrators can edit it.', 403, 'ENVIRONMENT_ADMIN_REQUIRED');
  }
  return access;
}

export function assertCanSet(actor: EnvironmentActor, environmentId: string, area: SettingsArea): EnvironmentAccess {
  const access = getEnvironmentAccess(actor, environmentId);
  if (!access.permissions.settings.includes(area)) {
    throw new EnvironmentError('Your group does not allow this change.', 403, 'ENVIRONMENT_PERMISSION');
  }
  return access;
}

function uniqueSlug(name: string): string {
  const base = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'environnement';
  let candidate = base;
  for (let suffix = 2; findEnvironment(candidate); suffix += 1) candidate = `${base}-${suffix}`;
  return candidate;
}

/** Environments one account can have created, platform administrators aside. */
const MAX_CREATED = 20;

/** `preferences`: which apps start uninstalled or hidden from the dock (ENVIRONMENT_PREFERENCE_KEYS). */
export function createEnvironment(actor: EnvironmentActor, input: EnvironmentInput, preferences: Record<string, unknown> = {}, groups: GroupInput[] = []): EnvironmentAccess {
  const user = findUser(actor.username);
  if (!user) throw new EnvironmentError('A registered user account is required to create an environment.', 403);
  if (!actor.is_admin) {
    const { created } = db().prepare('SELECT COUNT(*) AS created FROM environments WHERE created_by = ? COLLATE NOCASE').get(user.username) as { created: number };
    if (created >= MAX_CREATED) throw new EnvironmentError(`You already created ${MAX_CREATED} environments: delete one first.`, 409);
  }
  const now = new Date().toISOString();
  const id = uniqueSlug(input.name);
  db().transaction(() => {
    db().prepare(`INSERT INTO environments (id, name, description, color, visibility, banner_json, apps_json, server_access, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id, input.name, input.description, input.color, input.visibility ?? 'private',
      input.banner ? JSON.stringify(input.banner) : null, input.apps ? JSON.stringify(input.apps) : null,
      // Anyone may sign up and create an environment: only an administrator's reaches the server itself from the start.
      actor.is_admin ? 1 : 0, user.username, now, now,
    );
    db().prepare("INSERT INTO environment_members (environment_id, user_id, role, joined_at) VALUES (?, ?, 'admin', ?)")
      .run(id, user.user_id, now);
    if (input.icon) writeIcon(id, input.icon);
    writeEnvironmentPreferences(id, preferences);
    createInitialGroups(id, groups);
  })();
  return getEnvironmentAccess(actor, id);
}

export function updateEnvironment(actor: EnvironmentActor, environmentId: string, patch: Partial<EnvironmentInput>): EnvironmentAccess {
  const current = getEnvironmentAccess(actor, environmentId);
  const areas: Partial<Record<keyof EnvironmentInput, SettingsArea>> = { banner: 'banner', apps: 'apps' };
  for (const field of Object.keys(patch) as (keyof EnvironmentInput)[]) {
    if (field !== 'serverAccess') assertCanSet(actor, environmentId, areas[field] ?? 'general');
    else if (!actor.is_admin) throw new EnvironmentError('Only a platform administrator can open the server to an environment.', 403);
  }
  const { icon, ...fields } = patch;
  const next = { ...current, ...fields };
  db().prepare(`UPDATE environments SET name = ?, description = ?, color = ?, visibility = ?, banner_json = ?, apps_json = ?, server_access = ?, updated_at = ?
    WHERE id = ?`).run(
    next.name, next.description, next.color, next.visibility,
    next.banner ? JSON.stringify(next.banner) : null, next.apps ? JSON.stringify(next.apps) : null, next.serverAccess ? 1 : 0,
    new Date().toISOString(), environmentId,
  );
  if (icon !== undefined) writeIcon(environmentId, icon);
  return getEnvironmentAccess(actor, environmentId);
}

/** Deletes an environment and every record scoped to it. */
export function deleteEnvironment(actor: EnvironmentActor, environmentId: string): void {
  assertAdmin(actor, environmentId);
  const connection = db();
  if ((connection.prepare('SELECT COUNT(*) AS c FROM environments').get() as { c: number }).c <= 1) {
    throw new EnvironmentError('The last environment on the platform cannot be deleted.', 409);
  }
  connection.transaction(() => {
    connection.prepare('DELETE FROM message_attachments WHERE message_id IN (SELECT message_id FROM messages WHERE workspace_id = ?)').run(environmentId);
    for (const table of ['messages', 'channels', 'direct_conversations', 'group_conversations']) {
      connection.prepare(`DELETE FROM ${table} WHERE workspace_id = ?`).run(environmentId);
    }
    for (const table of ['task_comments', 'task_activity']) {
      connection.prepare(`DELETE FROM ${table} WHERE task_id IN (SELECT task_id FROM calendar_tasks WHERE environment_id = ?)`).run(environmentId);
    }
    connection.prepare('DELETE FROM calendar_tasks WHERE environment_id = ?').run(environmentId);
    connection.prepare('DELETE FROM task_boards WHERE environment_id = ?').run(environmentId);
    connection.prepare('DELETE FROM calendar_tags WHERE environment_id = ?').run(environmentId);
    connection.prepare('DELETE FROM calendar_masks WHERE environment_id = ?').run(environmentId);
    connection.prepare('DELETE FROM calendars WHERE environment_id = ?').run(environmentId);
    if (tableHasColumn(connection, 'inventory_contexts', 'environmentId')) {
      connection.prepare(`UPDATE inventory_entries SET parentId = NULL
        WHERE contextId IN (SELECT id FROM inventory_contexts WHERE environmentId = ?)`).run(environmentId);
      connection.prepare('DELETE FROM inventory_contexts WHERE environmentId = ?').run(environmentId);
    }
    if (tableHasColumn(connection, 'contacts', 'environmentId')) {
      connection.prepare('DELETE FROM contacts WHERE environmentId = ?').run(environmentId);
    }
    if (tableHasColumn(connection, 'notes', 'environment_id')) {
      connection.prepare('DELETE FROM notes WHERE environment_id = ?').run(environmentId);
      connection.prepare('DELETE FROM note_folders WHERE environment_id = ?').run(environmentId);
    }
    connection.prepare('DELETE FROM environments WHERE id = ?').run(environmentId);
  })();
}

// ── Public environments ──────────────────────────────────────────────────────

/** Public environments the actor is not a member of yet. */
export function listPublicEnvironments(actor: EnvironmentActor): PublicEnvironment[] {
  const rows = db().prepare(`SELECT * FROM environments WHERE visibility = 'public' AND id NOT IN
      (SELECT environment_id FROM environment_members WHERE user_id = ?) ORDER BY name COLLATE NOCASE`)
    .all(findUser(actor.username)?.user_id ?? '') as EnvironmentRow[];
  return rows.map((row) => ({
    id: row.id, name: row.name, description: row.description, color: row.color, icon: iconUrl(row.icon), memberCount: memberCount(row.id),
  }));
}

export function joinPublicEnvironment(actor: EnvironmentActor, environmentId: string): EnvironmentAccess {
  // A private environment answers like a missing one: its existence is not public either.
  if (findEnvironment(environmentId)?.visibility !== 'public') {
    throw new EnvironmentError('Public environment not found.', 404, 'ENVIRONMENT_NOT_PUBLIC');
  }
  ensureMembership(environmentId, requireAccount(actor).user_id);
  return getEnvironmentAccess(actor, environmentId);
}

/** The stored account of the actor: a membership cannot belong to an administrator that only exists in .env. */
export function requireAccount(actor: EnvironmentActor): { user_id: string; username: string } {
  const user = findUser(actor.username);
  if (!user) throw new EnvironmentError('A registered user account is required.', 403);
  return user;
}

// ── Members ──────────────────────────────────────────────────────────────────

function listMembersUnchecked(environmentId: string): EnvironmentMember[] {
  type Row = { user_id: string; username: string; role: EnvironmentRole; group_id: string | null; is_admin: number; joined_at: string };
  const profiles = new Map(listProfiles().map((profile) => [profile.userId, profile]));
  return (db().prepare(`SELECT m.user_id, u.username, m.role, m.group_id, u.is_admin, m.joined_at
      FROM environment_members m JOIN users u ON u.user_id = m.user_id
      WHERE m.environment_id = ? ORDER BY m.role, u.username COLLATE NOCASE`).all(environmentId) as Row[])
    .map((row) => ({
      userId: row.user_id, username: row.username, displayName: profiles.get(row.user_id)?.displayName ?? row.username,
      title: profiles.get(row.user_id)?.title ?? '', avatarUrl: profiles.get(row.user_id)?.avatarUrl ?? null,
      role: row.role, groupId: row.group_id, isPlatformAdmin: Boolean(row.is_admin), joinedAt: row.joined_at,
    }));
}

/** The members with what each may do in one app, and the group that decides it (no access check; callers must have validated access). */
export function getMembersInApp(environmentId: string, appId: string): (EnvironmentMember & { appLevel: AppLevel; canManage: boolean; group: { id: string; name: string } | null })[] {
  const environment = findEnvironment(environmentId);
  if (!environment) return [];
  const groups = new Map<string | null, ReturnType<typeof groupOf>>();
  return listMembersUnchecked(environmentId).map((member) => {
    const canManage = member.role === 'admin' || member.isPlatformAdmin;
    if (!groups.has(member.groupId)) groups.set(member.groupId, groupOf(environmentId, member.groupId));
    const group = canManage ? null : groups.get(member.groupId) ?? null;
    const permissions = canManage ? FULL_ACCESS : group?.permissions ?? MEMBER_ACCESS;
    return { ...member, canManage, group: group && { id: group.id, name: group.name }, appLevel: appLevel({ ...environment, permissions }, appId) };
  });
}

export function listMembers(actor: EnvironmentActor, environmentId: string): EnvironmentMember[] {
  getEnvironmentAccess(actor, environmentId);
  return listMembersUnchecked(environmentId);
}

/** User ids belonging to an environment (no access check; callers must have validated access). */
export function getMemberUserIds(environmentId: string): Set<string> {
  return new Set((db().prepare('SELECT user_id FROM environment_members WHERE environment_id = ?').all(environmentId) as { user_id: string }[])
    .map((row) => row.user_id));
}

/** Usernames of the members, by user id. */
export function getMemberNames(environmentId: string): Map<string, string> {
  return new Map((db().prepare(`SELECT u.user_id, u.username FROM environment_members m JOIN users u ON u.user_id = m.user_id
    WHERE m.environment_id = ?`).all(environmentId) as { user_id: string; username: string }[]).map((row) => [row.user_id, row.username]));
}

/** Whether what an environment runs may use this server and its local network. */
export const hasServerAccess = (environmentId: string): boolean => findEnvironment(environmentId)?.serverAccess === true;

/** The apps enabled in an environment (`null` = all), for work done without a request; none when it is gone. */
export function environmentApps(environmentId: string): string[] | null {
  const environment = findEnvironment(environmentId);
  return environment ? effectiveApps(environment) : [];
}

export function listInvitableUsers(actor: EnvironmentActor, environmentId: string): Array<{ userId: string; username: string }> {
  assertCanSet(actor, environmentId, 'members');
  // The accounts of the platform are its administrators' business: anyone may create an environment to look through them.
  if (!actor.is_admin) return [];
  return (db().prepare(`SELECT user_id, username FROM users WHERE is_active = 1 AND user_id NOT IN
      (SELECT user_id FROM environment_members WHERE environment_id = ?) ORDER BY username COLLATE NOCASE`)
    .all(environmentId) as { user_id: string; username: string }[])
    .map((row) => ({ userId: row.user_id, username: row.username }));
}

export function addMember(actor: EnvironmentActor, environmentId: string, username: string, role: EnvironmentRole, groupId: string | null = null): EnvironmentMember[] {
  assertCanSet(actor, environmentId, 'members');
  const group = assertCanGrant(actor, environmentId, role, groupId);
  const user = findUser(username);
  if (!user) throw new EnvironmentError('User not found.', 404);
  if (membershipRole(environmentId, user.user_id)) throw new EnvironmentError('This user is already a member.', 409);
  ensureMembership(environmentId, user.user_id, role, group);
  return listMembersUnchecked(environmentId);
}

/** Adds a membership without permission checks (platform-level user provisioning). */
export function ensureMembership(environmentId: string, userId: string, role: EnvironmentRole = 'member', groupId: string | null = null): void {
  if (!findEnvironment(environmentId)) return;
  db().prepare('INSERT OR IGNORE INTO environment_members (environment_id, user_id, role, group_id, joined_at) VALUES (?, ?, ?, ?, ?)')
    .run(environmentId, userId, role, role === 'admin' ? null : groupId, new Date().toISOString());
}

function assertAnotherAdmin(environmentId: string, userId: string): void {
  const admins = (db().prepare("SELECT COUNT(*) AS c FROM environment_members WHERE environment_id = ? AND role = 'admin' AND user_id <> ?")
    .get(environmentId, userId) as { c: number }).c;
  if (admins === 0) throw new EnvironmentError('The environment must retain at least one administrator.', 409);
}

/** Someone trusted with members, without being an administrator, only touches members who have no more access than them. */
function assertCanTouch(actor: EnvironmentActor, access: EnvironmentAccess, member: Membership): void {
  if (access.canManage) return;
  if (member.role === 'admin' || !isWithin(groupOf(access.id, member.groupId)?.permissions ?? MEMBER_ACCESS, access.permissions)) {
    throw new EnvironmentError('This member has more access than you do.', 403, 'ENVIRONMENT_PERMISSION');
  }
}

export function updateMember(actor: EnvironmentActor, environmentId: string, userId: string, role: EnvironmentRole, groupId: string | null): EnvironmentMember[] {
  const access = assertCanSet(actor, environmentId, 'members');
  const member = membership(environmentId, userId);
  if (!member) throw new EnvironmentError('Member not found.', 404);
  assertCanTouch(actor, access, member);
  const group = assertCanGrant(actor, environmentId, role, groupId);
  const current = member.role;
  if (current === 'admin' && role !== 'admin') assertAnotherAdmin(environmentId, userId);
  db().prepare('UPDATE environment_members SET role = ?, group_id = ? WHERE environment_id = ? AND user_id = ?').run(role, group, environmentId, userId);
  return listMembersUnchecked(environmentId);
}

/** Removes a member; any member may leave on their own, otherwise environment admin rights are required. */
export function removeMember(actor: EnvironmentActor, environmentId: string, userId: string): EnvironmentMember[] {
  const access = getEnvironmentAccess(actor, environmentId);
  const self = findUser(actor.username)?.user_id === userId;
  if (!self) assertCanSet(actor, environmentId, 'members');
  const member = membership(environmentId, userId);
  if (!member) throw new EnvironmentError('Member not found.', 404);
  if (!self) assertCanTouch(actor, access, member);
  if (member.role === 'admin') assertAnotherAdmin(environmentId, userId);
  db().prepare('DELETE FROM environment_members WHERE environment_id = ? AND user_id = ?').run(environmentId, userId);
  // The files shared with them by name: joining again later must not bring these back.
  if (tableHasColumn(db(), 'file_share_grants', 'principal_id')) {
    db().prepare("DELETE FROM file_share_grants WHERE environment_id = ? AND principal_type = 'user' AND principal_id = ?").run(environmentId, userId);
  }
  return listMembersUnchecked(environmentId);
}

/** Removes every membership of a deleted user account. */
export function removeUserMemberships(userId: string): void {
  db().prepare('DELETE FROM environment_members WHERE user_id = ?').run(userId);
}
