import type Database from 'better-sqlite3';
import { displayNameOf, listProfiles } from '../accounts/profiles.service';
import { getGuestAccess, getMembersInApp, getPrimaryEnvironmentId, listEnvironments, type EnvironmentAccess, type EnvironmentMember } from '../environments/environments.service';
import { groupsOf } from '../environments/groups.service';
import { appLevel, type AppLevel } from '../environments/permissions';
import { getDb } from '../storage/db';

/**
 * Who may open one file (a graph, a document of Notepad) inside its environment. Three things add up, and the widest
 * one counts: what everyone in the environment gets, what a group gets, and what a person gets. The level of the
 * person in the app still applies on top (middleware/environment): sharing never opens an app a group is refused.
 * A file can also be shown in other environments: it stays in its own, which keeps deciding everything about it.
 */
export type ShareKind = 'graph' | 'note';
export type ShareRole = 'viewer' | 'editor';
/** `owner` also shares, transfers and deletes. */
export type FileRole = ShareRole | 'owner';
/** `restricted`: only the people and groups added. Otherwise what everyone in the environment may do. */
export type GeneralAccess = 'restricted' | ShareRole;
export type GrantType = 'user' | 'group' | 'email' | 'environment';
export type SharedFile = { kind: ShareKind; id: string; environmentId: string; /** Username. */ owner: string };
export type ShareReader = { environment: EnvironmentAccess; username: string };

type KindRules = { app: string; general: GeneralAccess; /** Administrators of the environment act as owners. */ adminsManage: boolean;
  /** The most another environment can be given. A graph reads the sources of its environment: whoever edits it reads them all. */
  outside: ShareRole };
/** `general`: every file is private until its owner shares it, those created before sharing existed included. */
export const SHARE_KINDS: Record<ShareKind, KindRules> = {
  graph: { app: 'graph', general: 'restricted', adminsManage: true, outside: 'viewer' },
  note: { app: 'notes', general: 'restricted', adminsManage: false, outside: 'editor' },
};

export class ShareError extends Error {
  constructor(message: string, public readonly statusCode = 400, public readonly code?: string) { super(message); }
}

let ready: Database.Database | undefined;
function db(): Database.Database {
  const connection = getDb();
  if (ready !== connection) {
    getPrimaryEnvironmentId(); // creates the environments table these refer to
    connection.exec(`
      CREATE TABLE IF NOT EXISTS file_shares (
        kind           TEXT NOT NULL,
        file_id        TEXT NOT NULL,
        environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
        general        TEXT NOT NULL CHECK (general IN ('restricted', 'viewer', 'editor')),
        PRIMARY KEY (kind, file_id)
      );
      -- principal_id: a user id, a group id, or the address of someone invited who has not joined yet.
      CREATE TABLE IF NOT EXISTS file_share_grants (
        kind           TEXT NOT NULL,
        file_id        TEXT NOT NULL,
        environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
        principal_type TEXT NOT NULL CHECK (principal_type IN ('user', 'group', 'email')),
        principal_id   TEXT NOT NULL,
        role           TEXT NOT NULL CHECK (role IN ('viewer', 'editor')),
        added_by       TEXT NOT NULL,
        created_at     TEXT NOT NULL,
        PRIMARY KEY (kind, file_id, principal_type, principal_id)
      );
      -- Files shown in another environment, target_id, to everyone who has the app there.
      CREATE TABLE IF NOT EXISTS file_share_environments (
        kind           TEXT NOT NULL,
        file_id        TEXT NOT NULL,
        environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
        target_id      TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
        role           TEXT NOT NULL CHECK (role IN ('viewer', 'editor')),
        added_by       TEXT NOT NULL,
        created_at     TEXT NOT NULL,
        PRIMARY KEY (kind, file_id, target_id)
      );
      CREATE INDEX IF NOT EXISTS idx_file_share_environments_target ON file_share_environments(target_id, kind);
      CREATE INDEX IF NOT EXISTS idx_file_share_grants_scope ON file_share_grants(environment_id, kind);
    `);
    ready = connection;
  }
  return connection;
}

const RANK: Record<FileRole, number> = { viewer: 1, editor: 2, owner: 3 };
export const roleAllows = (role: FileRole | null, needed: FileRole): boolean => role !== null && RANK[role] >= RANK[needed];
const widest = (roles: (ShareRole | null | undefined)[]): ShareRole | null => roles.includes('editor') ? 'editor' : roles.includes('viewer') ? 'viewer' : null;
const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
const userIdOf = (username: string): string | null =>
  (db().prepare('SELECT user_id FROM users WHERE username = ? COLLATE NOCASE').get(username.trim()) as { user_id: string } | undefined)?.user_id ?? null;

type Grant = { file_id: string; principal_type: GrantType; principal_id: string; role: ShareRole };

/** What a person may do with each file of a kind, read once for a whole list. */
export function fileRoles(kind: ShareKind, { environment, username }: ShareReader) {
  const rules = SHARE_KINDS[kind];
  const general = new Map((db().prepare('SELECT file_id, general FROM file_shares WHERE environment_id = ? AND kind = ?')
    .all(environment.id, kind) as { file_id: string; general: GeneralAccess }[]).map((row) => [row.file_id, row.general]));
  const grants = new Map<string, Grant[]>();
  for (const row of db().prepare('SELECT file_id, principal_type, principal_id, role FROM file_share_grants WHERE environment_id = ? AND kind = ?')
    .all(environment.id, kind) as Grant[]) grants.set(row.file_id, [...grants.get(row.file_id) ?? [], row]);
  const outside = new Set((db().prepare('SELECT file_id FROM file_share_environments WHERE environment_id = ? AND kind = ?')
    .all(environment.id, kind) as { file_id: string }[]).map((row) => row.file_id));
  const userId = userIdOf(username);
  const mine = (id: string) => (grants.get(id) ?? []).filter((grant) =>
    grant.principal_type === 'user' ? grant.principal_id === userId : grant.principal_type === 'group' && grant.principal_id === environment.group?.id);
  const everyone = (id: string): ShareRole | null => {
    const access = general.get(id) ?? rules.general;
    return access === 'restricted' ? null : access;
  };
  return {
    roleOf(id: string, owner: string): FileRole | null {
      if (sameName(owner, username) || (rules.adminsManage && environment.canManage)) return 'owner';
      return widest([everyone(id), ...mine(id).map((grant) => grant.role)]);
    },
    /** Someone else than its owner was given it, or everyone was. */
    isShared: (id: string): boolean => everyone(id) !== null || grants.has(id) || outside.has(id),
    /** Files of others this person was given. Only for kinds that are private by default. */
    sharedIds: (): string[] => [...new Set([...general.keys(), ...grants.keys()])].filter((id) => everyone(id) || mine(id).length > 0),
  };
}

// ── The sharing panel ────────────────────────────────────────────────────────

export type SharePerson = {
  userId: string | null; username: string; displayName: string; title: string; avatarUrl: string | null;
  /** What they can do with the file in the end; null when their group is refused the app. */
  role: FileRole | null;
  via: 'owner' | 'admin' | 'direct' | 'group' | 'environment';
  /** The role given to them by name, which can be changed or removed. */
  grant: ShareRole | null;
  groupName: string | null;
  /** Their level in the app: it limits the role. */
  appLevel: AppLevel;
};
export type ShareGroup = { id: string; name: string; color: string; memberCount: number; role: ShareRole; appLevel: AppLevel };
export type ShareEnvironment = { id: string; name: string; color: string; memberCount: number; role: ShareRole };
/** The environment a file comes from; `openable`: the reader can open it there too. */
export type FileOrigin = { id: string; name: string; color: string; openable: boolean };
export type FileSharing = {
  kind: ShareKind; id: string; general: GeneralAccess; role: FileRole; /** User id of the reader. */ me: string | null;
  canManage: boolean; /** May bring in people from outside the environment. */ canInvite: boolean;
  people: SharePerson[]; groups: ShareGroup[]; invitations: { email: string; role: ShareRole }[];
  /** Other environments it is shown in. Only told to whoever manages it. */
  environments: ShareEnvironment[];
  /** The most another environment can be given. */
  outsideRole: ShareRole;
  /** Set when the reader sees it from another environment than its own. */
  from: FileOrigin | null;
  /** Who can still be added. Empty for whoever only looks. */
  candidates: { people: Pick<SharePerson, 'userId' | 'username' | 'displayName' | 'title' | 'avatarUrl' | 'appLevel'>[]; groups: Omit<ShareGroup, 'role'>[]; environments: Omit<ShareEnvironment, 'role'>[] };
};

const grantsOf = (file: SharedFile): Grant[] => db().prepare(
  'SELECT file_id, principal_type, principal_id, role FROM file_share_grants WHERE kind = ? AND file_id = ? ORDER BY created_at, principal_id').all(file.kind, file.id) as Grant[];
const generalOf = (file: SharedFile): GeneralAccess =>
  (db().prepare('SELECT general FROM file_shares WHERE kind = ? AND file_id = ?').get(file.kind, file.id) as { general: GeneralAccess } | undefined)?.general
  ?? SHARE_KINDS[file.kind].general;
const canSeeGroups = (environment: EnvironmentAccess): boolean => environment.permissions.settings.includes('members');

function requireRole(file: SharedFile, reader: ShareReader): FileRole {
  const role = fileRoles(file.kind, reader).roleOf(file.id, file.owner);
  if (!role) throw new ShareError('File not found.', 404);
  return role;
}
function assertManages(file: SharedFile, reader: ShareReader): void {
  if (requireRole(file, reader) !== 'owner') throw new ShareError('Only the owner can change who has access.', 403);
}

function describePerson(file: SharedFile, member: ReturnType<typeof getMembersInApp>[number], general: GeneralAccess, grants: Grant[]): SharePerson {
  const { userId, username, displayName, title, avatarUrl, appLevel, group } = member;
  const grant = grants.find((item) => item.principal_type === 'user' && item.principal_id === userId)?.role ?? null;
  const viaGroup = group ? grants.find((item) => item.principal_type === 'group' && item.principal_id === group.id)?.role ?? null : null;
  const everyone = general === 'restricted' ? null : general;
  const given = widest([grant, viaGroup, everyone]);
  const owner = sameName(username, file.owner);
  const admin = SHARE_KINDS[file.kind].adminsManage && member.canManage;
  const limited = appLevel === 'none' ? null : appLevel === 'read' && given ? 'viewer' : given;
  return {
    userId, username, displayName, title, avatarUrl, appLevel, grant, groupName: group?.name ?? null,
    role: owner ? 'owner' : admin ? 'editor' : limited,
    via: owner ? 'owner' : admin ? 'admin' : grant !== null && grant === given ? 'direct' : viaGroup !== null && viaGroup === given ? 'group' : everyone ? 'environment' : 'direct',
  };
}

/** The owner, when they are no longer (or never were) a member: an administrator of the platform, someone who left. */
function outsideOwner(username: string): SharePerson {
  const profile = listProfiles().find((item) => sameName(item.username, username));
  return {
    userId: null, username, displayName: displayNameOf(username), title: profile?.title ?? '', avatarUrl: profile?.avatarUrl ?? null,
    role: 'owner', via: 'owner', grant: null, groupName: null, appLevel: 'write',
  };
}

const ORDER: Record<SharePerson['via'], number> = { owner: 0, direct: 1, group: 2, environment: 3, admin: 4 };

export function describeSharing(file: SharedFile, reader: ShareReader): FileSharing {
  const role = requireRole(file, reader);
  const { app } = SHARE_KINDS[file.kind];
  const canManage = role === 'owner' && appLevel(reader.environment, app) === 'write';
  const general = generalOf(file);
  const grants = grantsOf(file);
  const members = getMembersInApp(file.environmentId, app);
  const all = members.map((member) => describePerson(file, member, general, grants));
  const people = all.filter((person) => person.role || person.grant);
  if (!people.some((person) => person.via === 'owner')) people.push(outsideOwner(file.owner));
  const groups = groupsOf(file.environmentId, app).map((group) => ({
    id: group.id, name: group.name, color: group.color, memberCount: group.memberCount, appLevel: group.appLevel,
    role: grants.find((grant) => grant.principal_type === 'group' && grant.principal_id === group.id)?.role ?? null,
  }));
  const outside = canManage ? outsideOf(file) : [];
  return {
    kind: file.kind, id: file.id, general, role, me: userIdOf(reader.username), canManage, canInvite: canManage && canSeeGroups(reader.environment),
    people: people.sort((a, b) => ORDER[a.via] - ORDER[b.via] || a.displayName.localeCompare(b.displayName)),
    groups: groups.filter((group): group is ShareGroup => group.role !== null),
    // Addresses are only shown to whoever invited them.
    invitations: canManage ? grants.filter((grant) => grant.principal_type === 'email').map((grant) => ({ email: grant.principal_id, role: grant.role })) : [],
    environments: outside, outsideRole: SHARE_KINDS[file.kind].outside, from: null,
    candidates: {
      environments: canManage ? targetsOf(file, reader).filter((item) => !outside.some((given) => given.id === item.id))
        .map(({ id, name, color, memberCount }) => ({ id, name, color, memberCount })) : [],
      people: canManage ? all.filter((person) => person.via !== 'owner' && person.via !== 'admin' && !person.grant)
        .map(({ userId, username, displayName, title, avatarUrl, appLevel }) => ({ userId, username, displayName, title, avatarUrl, appLevel })) : [],
      groups: canManage && canSeeGroups(reader.environment) ? groups.filter((group) => group.role === null).map(({ role: _role, ...group }) => { void _role; return group; }) : [],
    },
  };
}

// ── Other environments ───────────────────────────────────────────────────────

export type IncomingShare = { fileId: string; environmentId: string; role: ShareRole };

function outsideOf(file: SharedFile): ShareEnvironment[] {
  return (db().prepare('SELECT target_id, role FROM file_share_environments WHERE kind = ? AND file_id = ? ORDER BY created_at, target_id')
    .all(file.kind, file.id) as { target_id: string; role: ShareRole }[]).map(({ target_id, role }) => {
    const { id, name, color, memberCount } = getGuestAccess(target_id);
    return { id, name, color, memberCount, role };
  });
}
/** Where the reader may show it: the environments they belong to, and may add to in this app. */
const targetsOf = (file: SharedFile, reader: ShareReader): EnvironmentAccess[] =>
  // Belonging counts, not administering the platform, which reaches every environment.
  listEnvironments({ username: reader.username, is_admin: false })
    .filter((item) => item.id !== file.environmentId && appLevel(item, SHARE_KINDS[file.kind].app) === 'write');

/** Files of other environments shown in this one. */
export const incomingShares = (kind: ShareKind, targetId: string): IncomingShare[] =>
  db().prepare('SELECT file_id AS fileId, environment_id AS environmentId, role FROM file_share_environments WHERE target_id = ? AND kind = ? ORDER BY created_at, file_id')
    .all(targetId, kind) as IncomingShare[];
export const incomingShare = (kind: ShareKind, id: string, targetId: string): IncomingShare | undefined =>
  db().prepare('SELECT file_id AS fileId, environment_id AS environmentId, role FROM file_share_environments WHERE target_id = ? AND kind = ? AND file_id = ?')
    .get(targetId, kind, id) as IncomingShare | undefined;

export function originOf(file: SharedFile, username: string): FileOrigin {
  const { id, name, color } = getGuestAccess(file.environmentId);
  const theirs = listEnvironments({ username, is_admin: false }).find((item) => item.id === id);
  return { id, name, color, openable: !!theirs && appLevel(theirs, SHARE_KINDS[file.kind].app) !== 'none'
    && fileRoles(file.kind, { environment: theirs, username }).roleOf(file.id, file.owner) !== null };
}

/** The panel in the environment a file is shown in: where it comes from, and nothing of who has access over there. */
export function describeIncoming(file: SharedFile, reader: ShareReader, role: ShareRole): FileSharing {
  const { id, name, color, memberCount } = reader.environment;
  return {
    kind: file.kind, id: file.id, general: 'restricted', role, me: userIdOf(reader.username), canManage: false, canInvite: false,
    people: [{ ...outsideOwner(file.owner), userId: null }], groups: [], invitations: [], environments: [{ id, name, color, memberCount, role }],
    outsideRole: SHARE_KINDS[file.kind].outside, from: originOf(file, reader.username), candidates: { people: [], groups: [], environments: [] },
  };
}

function shareOutside(file: SharedFile, reader: ShareReader, targetId: string, role: ShareRole): void {
  if (role === 'editor' && SHARE_KINDS[file.kind].outside === 'viewer') {
    throw new ShareError('Another environment can only view a graph: it runs with the sources of this one.', 409);
  }
  if (!outsideOf(file).some((item) => item.id === targetId) && !targetsOf(file, reader).some((item) => item.id === targetId)) {
    throw new ShareError('You can only share with environments you belong to, where you can use this app.', 403);
  }
  db().prepare(`INSERT INTO file_share_environments (kind, file_id, environment_id, target_id, role, added_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (kind, file_id, target_id) DO UPDATE SET role = excluded.role`)
    .run(file.kind, file.id, file.environmentId, targetId, role, reader.username, new Date().toISOString());
}
const dropOutside = (kind: ShareKind, id: string, targetId: string): boolean =>
  db().prepare('DELETE FROM file_share_environments WHERE kind = ? AND file_id = ? AND target_id = ?').run(kind, id, targetId).changes > 0;

/** Administrators decide what their environment shows, files of others included. */
export function refuseIncoming(kind: ShareKind, id: string, reader: ShareReader): void {
  if (!reader.environment.canManage) throw new ShareError('Only administrators can remove it from this environment.', 403);
  dropOutside(kind, id, reader.environment.id);
}

/** What an access is given to is called, for the history: read before it goes. */
export function targetName(type: GrantType, id: string): string {
  if (type === 'email') return id;
  if (type === 'user') return listProfiles().find((profile) => profile.userId === id)?.displayName ?? 'someone';
  const row = db().prepare(`SELECT name FROM ${type === 'group' ? 'environment_groups' : 'environments'} WHERE id = ?`).get(id) as { name: string } | undefined;
  return row?.name ?? (type === 'group' ? 'a group' : 'an environment');
}

// ── Changes ──────────────────────────────────────────────────────────────────

function saveGrant(file: SharedFile, type: GrantType, principalId: string, role: ShareRole, by: string): void {
  db().prepare(`INSERT INTO file_share_grants (kind, file_id, environment_id, principal_type, principal_id, role, added_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (kind, file_id, principal_type, principal_id) DO UPDATE SET role = excluded.role`)
    .run(file.kind, file.id, file.environmentId, type, principalId, role, by, new Date().toISOString());
}
function dropGrant(file: SharedFile, type: GrantType, principalId: string): boolean {
  return db().prepare('DELETE FROM file_share_grants WHERE kind = ? AND file_id = ? AND principal_type = ? AND principal_id = ?')
    .run(file.kind, file.id, type, principalId).changes > 0;
}

export function setGeneralAccess(file: SharedFile, reader: ShareReader, general: GeneralAccess): void {
  assertManages(file, reader);
  db().prepare(`INSERT INTO file_shares (kind, file_id, environment_id, general) VALUES (?, ?, ?, ?)
    ON CONFLICT (kind, file_id) DO UPDATE SET general = excluded.general`).run(file.kind, file.id, file.environmentId, general);
}

function requireMember(file: SharedFile, userId: string): EnvironmentMember & { appLevel: AppLevel } {
  const member = getMembersInApp(file.environmentId, SHARE_KINDS[file.kind].app).find((item) => item.userId === userId);
  if (!member) throw new ShareError('This person is not in the environment.', 404);
  return member;
}

/** Gives a role to a member or a group, or changes the one they (or someone invited) have. */
export function setGrant(file: SharedFile, reader: ShareReader, type: GrantType, principalId: string, role: ShareRole): void {
  assertManages(file, reader);
  if (type === 'environment') { shareOutside(file, reader, principalId, role); return; }
  if (type === 'user') {
    if (sameName(requireMember(file, principalId).username, file.owner)) throw new ShareError('The owner already has full access.', 409);
  } else if (!grantsOf(file).some((grant) => grant.principal_type === type && grant.principal_id === principalId)) {
    if (type === 'email') throw new ShareError('Invitation not found.', 404);
    if (!canSeeGroups(reader.environment)) throw new ShareError('You cannot see the groups of this environment.', 403);
    if (!groupsOf(file.environmentId, SHARE_KINDS[file.kind].app).some((group) => group.id === principalId)) throw new ShareError('Group not found.', 404);
  }
  saveGrant(file, type, principalId, role, reader.username);
}

/** The owner takes back any access; anyone may give up their own. */
export function removeGrant(file: SharedFile, reader: ShareReader, type: GrantType, principalId: string): void {
  requireRole(file, reader);
  if (!(type === 'user' && principalId === userIdOf(reader.username))) assertManages(file, reader);
  if (!(type === 'environment' ? dropOutside(file.kind, file.id, principalId) : dropGrant(file, type, principalId))) throw new ShareError('This access was already removed.', 404);
}

/** Hands the file over; whoever owned it keeps editing it. `save` stores the new owner where the file lives. */
export function transferOwnership(file: SharedFile, reader: ShareReader, userId: string, save: (username: string) => void): void {
  assertManages(file, reader);
  const next = requireMember(file, userId);
  if (sameName(next.username, file.owner)) throw new ShareError('They already own it.', 409);
  if (next.appLevel !== 'write') throw new ShareError('Their group cannot edit in this app: they cannot own it.', 409);
  db().transaction(() => {
    save(next.username);
    dropGrant(file, 'user', userId);
    const previous = userIdOf(file.owner);
    if (previous && getMembersInApp(file.environmentId, SHARE_KINDS[file.kind].app).some((member) => member.userId === previous)) saveGrant(file, 'user', previous, 'editor', reader.username);
  })();
}

/** A deleted file leaves nothing behind. */
export function forgetShares(kind: ShareKind, id: string): void {
  db().prepare('DELETE FROM file_shares WHERE kind = ? AND file_id = ?').run(kind, id);
  db().prepare('DELETE FROM file_share_grants WHERE kind = ? AND file_id = ?').run(kind, id);
  db().prepare('DELETE FROM file_share_environments WHERE kind = ? AND file_id = ?').run(kind, id);
}

// ── People invited by email ──────────────────────────────────────────────────

export function assertCanInvite(file: SharedFile, reader: ShareReader): void {
  assertManages(file, reader);
  if (!canSeeGroups(reader.environment)) throw new ShareError('Only people trusted with members can invite someone from outside the environment.', 403);
}
/** The member who uses this address, if there is one. */
export function memberByEmail(file: SharedFile, email: string): string | null {
  const row = db().prepare(`SELECT m.user_id FROM user_profiles p JOIN environment_members m ON m.user_id = p.user_id
    WHERE p.email = ? COLLATE NOCASE AND m.environment_id = ?`).get(email, file.environmentId) as { user_id: string } | undefined;
  return row?.user_id ?? null;
}
/** Kept under the address until its owner joins the environment. */
export const promise = (file: SharedFile, reader: ShareReader, email: string, role: ShareRole): void => saveGrant(file, 'email', email.toLowerCase(), role, reader.username);

/** Someone accepted their invitation: the files promised to their address are theirs. */
export function claimPromises(environmentId: string, email: string, userId: string): void {
  db().prepare(`INSERT OR IGNORE INTO file_share_grants (kind, file_id, environment_id, principal_type, principal_id, role, added_by, created_at)
    SELECT kind, file_id, environment_id, 'user', ?, role, added_by, created_at FROM file_share_grants
    WHERE environment_id = ? AND principal_type = 'email' AND principal_id = ?`).run(userId, environmentId, email.toLowerCase());
  dropPromises(environmentId, email);
}
export function dropPromises(environmentId: string, email: string): void {
  db().prepare("DELETE FROM file_share_grants WHERE environment_id = ? AND principal_type = 'email' AND principal_id = ?").run(environmentId, email.toLowerCase());
}
