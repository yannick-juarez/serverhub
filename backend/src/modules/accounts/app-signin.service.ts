import { createHash, randomBytes } from 'crypto';
import { openSession, type OpenedSession } from '../auth/auth.service';
import { AccountError } from './profiles.service';

/**
 * Signing in to the desktop app from the browser, which has the person's passkeys and saved passwords. The app keeps a
 * secret and gives the browser its hash; the browser, signed in, gets a code for that hash and hands it over through a
 * polarstar:// link. The code alone is worth nothing: only the app that started can use it, once.
 */
const CODE_MS = 2 * 60_000;
const MAX_CODES = 10_000;
const codes = new Map<string, { username: string; challenge: string; expires: number }>();

export function createAppCode(username: string, challenge: unknown): { code: string } {
  if (typeof challenge !== 'string' || !/^[\w-]{43}$/.test(challenge)) throw new AccountError('This link is not valid: start again from the app.');
  const now = Date.now();
  // Oldest first: they are kept in the order they were made.
  for (const [code, item] of codes) if (item.expires < now || codes.size >= MAX_CODES) codes.delete(code); else break;
  const code = randomBytes(32).toString('base64url');
  codes.set(code, { username, challenge, expires: now + CODE_MS });
  return { code };
}

export function signInWithAppCode(code: unknown, verifier: unknown): OpenedSession {
  const item = typeof code === 'string' ? codes.get(code) : undefined;
  if (item) codes.delete(code as string);
  if (!item || item.expires < Date.now() || typeof verifier !== 'string'
    || createHash('sha256').update(verifier).digest('base64url') !== item.challenge) {
    throw new AccountError('This sign-in has expired: try again.', 400, 'APP_CODE_EXPIRED');
  }
  return openSession(item.username);
}
