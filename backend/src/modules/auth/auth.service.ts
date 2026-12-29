import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from '../../config/env';
import type { AuthPayload } from '../../types';
import { AccountError, findProfile } from '../accounts/profiles.service';
import { getDb } from '../storage/db';
import { readStorage } from '../storage/storage.service';

function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

function isSystemAdminUsername(username: string): boolean {
  return normalizeUsername(username) === normalizeUsername(config.admin.username);
}

export type OpenedSession = { token: string; username: string };

const signToken = (payload: AuthPayload): OpenedSession =>
  ({ token: jwt.sign(payload, config.jwt.secret, { expiresIn: config.jwt.expiresIn } as jwt.SignOptions), username: payload.username });

/** A session for someone whose identity was just checked. */
export function openSession(username: string): OpenedSession {
  const account = findActiveAccount(username);
  if (!account) throw new AccountError('This account is disabled.', 403, 'ACCOUNT_DISABLED');
  return signToken(account);
}

/** Compared when there is no account: the answer takes as long, and does not tell which names exist. */
const NO_ACCOUNT_HASH = bcrypt.hashSync('no account', 10);

export async function verifyPassword(username: string, password: string): Promise<boolean> {
  const user = (await readStorage()).users.find((item) => normalizeUsername(item.username) === normalizeUsername(username));
  return Boolean(user) && bcrypt.compare(password, user!.password_hash);
}

/** Checks an email address or a username with its password; null when they do not match. */
export async function authenticate(identifier: string, password: string): Promise<OpenedSession | null> {
  const storage = await readStorage();
  const byName = storage.users.find((item) => normalizeUsername(item.username) === normalizeUsername(identifier));
  const profile = !byName && identifier.includes('@') ? findProfile('email', identifier) : null;
  const user = byName ?? storage.users.find((item) => item.user_id === profile?.userId);

  // An account stored in the database has its own password: the one in .env must not keep opening it once changed.
  if (user) {
    const valid = await bcrypt.compare(password, user.password_hash);
    return valid && (user.is_active || isSystemAdminUsername(user.username)) ? openSession(user.username) : null;
  }

  // Fallback compatibilite: login via .env si l'utilisateur admin existe encore uniquement cote env
  if (!isSystemAdminUsername(identifier)) {
    await bcrypt.compare(password, NO_ACCOUNT_HASH);
    return null;
  }
  const valid = password === config.admin.password || await bcrypt.compare(password, config.admin.password);
  return valid ? signToken({ username: config.admin.username, is_admin: true }) : null;
}

export const login = async (username: string, password: string): Promise<string | null> => (await authenticate(username, password))?.token ?? null;

/** Vérifie et décode un token JWT. Lance une erreur si invalide. */
export function verifyToken(token: string): AuthPayload {
  return jwt.verify(token, config.jwt.secret) as AuthPayload;
}

export type Session = { username: string; is_admin: boolean };

/** The account as it is now, or null once it is deleted or deactivated. The system administrator always exists. */
export function findActiveAccount(username: string): Session | null {
  if (isSystemAdminUsername(username)) return { username, is_admin: true };
  const row = getDb().prepare('SELECT is_admin, is_active FROM users WHERE username = ? COLLATE NOCASE')
    .get(username.trim()) as { is_admin: number; is_active: number } | undefined;
  return row?.is_active ? { username, is_admin: Boolean(row.is_admin) } : null;
}

/** A changed password ends the sessions opened before it, and those of a former account do not open the one that took its name. */
function isEnded(username: string, issuedAt: number): boolean {
  const row = getDb().prepare(`SELECT u.created_at, p.sessions_from FROM users u LEFT JOIN user_profiles p ON p.user_id = u.user_id
    WHERE u.username = ? COLLATE NOCASE`).get(username.trim()) as { created_at: string; sessions_from: number | null } | undefined;
  return Boolean(row) && issuedAt < Math.max(row!.sessions_from ?? 0, Math.floor(Date.parse(row!.created_at) / 1000) || 0);
}

/**
 * The session a token opens, or null. The account is read again each time: deleting it, deactivating it or
 * changing its role applies at once rather than when the token expires.
 */
export function resolveSession(token: string | undefined): Session | null {
  if (!token) return null;
  try {
    const { username, iat = 0 } = verifyToken(token);
    return typeof username === 'string' && !isEnded(username, iat) ? findActiveAccount(username) : null;
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) return null;
    throw error;
  }
}
