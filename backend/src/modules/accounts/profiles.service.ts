import { randomBytes } from 'crypto';
import { getDb } from '../storage/db';
import { ensureStorageReady } from '../storage/storage.service';

/** What people say about themselves. Kept apart from `users`, which storage rewrites as a whole at each save. */
export type Profile = {
  userId: string; username: string; fullName: string; title: string;
  /** The name others see: the one chosen, or else the full name, or else the username. */
  displayName: string;
  /** The display name as chosen, empty when it follows the full name. */
  chosenDisplayName: string;
  email: string; emailVerified: boolean; avatarUrl: string | null;
};
export type ProfileInput = Pick<Profile, 'fullName' | 'displayName' | 'title' | 'email'>;
export type Person = Pick<Profile, 'username' | 'displayName' | 'title' | 'avatarUrl'>;

export class AccountError extends Error {
  constructor(message: string, readonly statusCode = 400, readonly code?: string) { super(message); }
}

type Row = {
  user_id: string; username: string; full_name: string | null; display_name: string | null; title: string | null; email: string | null;
  email_verified: number | null; avatar_id: string | null;
};
const SELECT = `SELECT u.user_id, u.username, p.full_name, p.display_name, p.title, p.email, p.email_verified, p.avatar_id
  FROM users u LEFT JOIN user_profiles p ON p.user_id = u.user_id`;

/** Names given by administrators before people had a profile, by username. */
function formerNames(): Record<string, string> {
  const row = getDb().prepare("SELECT value FROM preferences WHERE key = 'userDisplayNames'").get() as { value: string } | undefined;
  try {
    const names = row ? JSON.parse(row.value) as unknown : null;
    return names && typeof names === 'object' ? names as Record<string, string> : {};
  } catch { return {}; }
}

function toProfile(row: Row, former: Record<string, string>): Profile {
  return {
    userId: row.user_id, username: row.username, fullName: row.full_name ?? '', chosenDisplayName: row.display_name ?? '',
    displayName: row.display_name || row.full_name || former[row.username.toLowerCase()] || row.username, title: row.title ?? '', email: row.email ?? '',
    emailVerified: Boolean(row.email_verified), avatarUrl: row.avatar_id ? `/api/avatars/${row.avatar_id}` : null,
  };
}

export function findProfile(by: 'username' | 'email' | 'user_id', value: string): Profile | null {
  ensureStorageReady();
  const column = { username: 'u.username', email: 'p.email', user_id: 'u.user_id' }[by];
  const row = getDb().prepare(`${SELECT} WHERE ${column} = ? COLLATE NOCASE`).get(value.trim()) as Row | undefined;
  return row ? toProfile(row, formerNames()) : null;
}

export function requireProfile(username: string): Profile {
  const profile = findProfile('username', username);
  if (!profile) throw new AccountError('Account not found.', 404);
  return profile;
}

export function listProfiles(): Profile[] {
  ensureStorageReady();
  const former = formerNames();
  return (getDb().prepare(SELECT).all() as Row[]).map((row) => toProfile(row, former));
}

/** The people someone knows: those they share an environment with, and themselves. Administrators know everybody. */
export function listPeople(actor: { username: string; is_admin: boolean }): Person[] {
  ensureStorageReady();
  const former = formerNames();
  const rows = getDb().prepare(actor.is_admin ? SELECT : `${SELECT} WHERE u.username = @name COLLATE NOCASE OR u.user_id IN (
    SELECT other.user_id FROM environment_members other JOIN environment_members mine ON mine.environment_id = other.environment_id
    JOIN users me ON me.user_id = mine.user_id WHERE me.username = @name COLLATE NOCASE)`).all(...(actor.is_admin ? [] : [{ name: actor.username }])) as Row[];
  return rows.map((row) => toProfile(row, former)).map(({ username, displayName, title, avatarUrl }) => ({ username, displayName, title, avatarUrl }));
}

/** Display names by username, where they differ. */
export const displayNames = (actor: { username: string; is_admin: boolean }): Record<string, string> =>
  Object.fromEntries(listPeople(actor).filter((person) => person.displayName !== person.username).map((person) => [person.username.toLowerCase(), person.displayName]));

export const displayNameOf = (username: string): string => findProfile('username', username)?.displayName ?? username;

// ── Changes ──────────────────────────────────────────────────────────────────

const LIMITS = { fullName: 120, displayName: 60, title: 80, email: 200 } as const;
const REQUIRED: Partial<Record<keyof ProfileInput, string>> = { fullName: 'Enter your full name.', email: 'Enter an email address.' };

export function parseProfile(value: unknown): Partial<ProfileInput> {
  const input = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const patch: Partial<ProfileInput> = {};
  for (const field of Object.keys(LIMITS) as (keyof ProfileInput)[]) {
    if (!(field in input)) continue;
    const text = typeof input[field] === 'string' ? (input[field] as string).replace(/[\x00-\x1f\x7f]/g, ' ').trim() : '';
    if (text.length > LIMITS[field]) throw new AccountError(`At most ${LIMITS[field]} characters: ${field}.`);
    if (!text && REQUIRED[field]) throw new AccountError(REQUIRED[field]!);
    patch[field] = field === 'email' ? text.toLowerCase() : text;
  }
  if (patch.email && !/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(patch.email)) throw new AccountError('This email address is not valid.');
  return patch;
}

const ensureRow = (userId: string): void => { getDb().prepare('INSERT OR IGNORE INTO user_profiles (user_id) VALUES (?)').run(userId); };

export function assertEmailFree(email: string, userId?: string): void {
  const taken = getDb().prepare('SELECT user_id FROM user_profiles WHERE email = ? COLLATE NOCASE').get(email) as { user_id: string } | undefined;
  if (taken && taken.user_id !== userId) throw new AccountError('An account already uses this email address.', 409, 'EMAIL_TAKEN');
}

export function saveProfile(userId: string, patch: Partial<ProfileInput>): Profile {
  getDb().transaction(() => {
    ensureRow(userId);
    if (patch.email) assertEmailFree(patch.email, userId);
    const columns = { fullName: 'full_name', displayName: 'display_name', title: 'title', email: 'email' } as const;
    for (const [field, value] of Object.entries(patch) as [keyof ProfileInput, string][]) {
      // A new address has to be proven again.
      if (field === 'email') getDb().prepare('UPDATE user_profiles SET email_verified = 0 WHERE user_id = ? AND email IS NOT ?').run(userId, value);
      getDb().prepare(`UPDATE user_profiles SET ${columns[field]} = ? WHERE user_id = ?`).run(value, userId);
    }
  })();
  return findProfile('user_id', userId)!;
}

/** Every session opened before now ends. */
export function endSessions(userId: string): void {
  ensureRow(userId);
  getDb().prepare('UPDATE user_profiles SET sessions_from = ? WHERE user_id = ?').run(Math.floor(Date.now() / 1000), userId);
}

// ── Avatars ──────────────────────────────────────────────────────────────────

export type StoredImage = { mime: string; data: Buffer };

const MAX_IMAGE = 400 * 1024;
const FORMATS: [mime: string, matches: (data: Buffer) => boolean][] = [
  ['image/png', (data) => data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))],
  ['image/jpeg', (data) => data.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))],
  ['image/webp', (data) => data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP'],
];

/** An image as the browser resized it (`data:image/…;base64,…`). Its real format is read from its content. */
export function parseImage(value: unknown): StoredImage {
  const encoded = typeof value === 'string' && value.length < MAX_IMAGE * 1.4 ? /^data:image\/[a-z]+;base64,([A-Za-z0-9+/=]+)$/.exec(value)?.[1] : undefined;
  const data = encoded ? Buffer.from(encoded, 'base64') : null;
  const mime = data && data.length <= MAX_IMAGE ? FORMATS.find(([, matches]) => matches(data))?.[0] : undefined;
  if (!data || !mime) throw new AccountError('Choose a PNG, JPEG or WebP image of at most 400 KB.');
  return { mime, data };
}

/** Its address holds a random id, renewed with the image: only pages that show the person know it, and it can be cached. */
export function saveAvatar(userId: string, avatar: { mime: string; data: Buffer } | null): Profile {
  ensureRow(userId);
  getDb().prepare('UPDATE user_profiles SET avatar = ?, avatar_mime = ?, avatar_id = ? WHERE user_id = ?')
    .run(avatar?.data ?? null, avatar?.mime ?? null, avatar ? randomBytes(16).toString('base64url') : null, userId);
  return findProfile('user_id', userId)!;
}

export function readAvatar(id: string): { mime: string; data: Buffer } | null {
  return (getDb().prepare('SELECT avatar_mime AS mime, avatar AS data FROM user_profiles WHERE avatar_id = ?').get(id) as { mime: string; data: Buffer } | undefined) ?? null;
}

/** Called once the account itself is gone. Its username is never given again: messages, notes and tokens carry it. */
export function forgetAccount(userId: string, username: string): void {
  getDb().transaction(() => {
    for (const table of ['user_profiles', 'user_passkeys', 'account_tokens']) getDb().prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(userId);
    retireUsername(username);
  })();
}
export function retireUsername(username: string): void {
  getDb().prepare('INSERT OR IGNORE INTO retired_usernames (username) VALUES (?)').run(username.toLowerCase());
}
