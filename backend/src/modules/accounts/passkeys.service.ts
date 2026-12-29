import { randomBytes } from 'crypto';
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { openSession, type OpenedSession } from '../auth/auth.service';
import { getDb } from '../storage/db';
import { AccountError, findProfile, requireProfile } from './profiles.service';

/** Passkeys: signing in with the lock of a device instead of a password. A passkey belongs to the domain it was made on. */
export type Passkey = { id: string; name: string; createdAt: string; lastUsedAt: string | null };
type Row = { id: string; user_id: string; rp_id: string; public_key: Buffer; counter: number; transports: string; name: string; created_at: string; last_used_at: string | null };

const MAX_PASSKEYS = 20;
const CHALLENGE_MS = 5 * 60_000;
const MAX_CHALLENGES = 10_000;
/** Challenges given out, each usable once. Lost on a restart: the browser simply asks again. */
const challenges = new Map<string, { challenge: string; userId: string | null; rpId: string; expires: number }>();

function remember(challenge: string, userId: string | null, rpId: string): string {
  const now = Date.now();
  // Oldest first: they are kept in the order they were made.
  for (const [id, item] of challenges) if (item.expires < now || challenges.size >= MAX_CHALLENGES) challenges.delete(id); else break;
  const id = randomBytes(16).toString('base64url');
  challenges.set(id, { challenge, userId, rpId, expires: now + CHALLENGE_MS });
  return id;
}
function take(id: unknown, userId: string | null, rpId: string): string {
  const item = typeof id === 'string' ? challenges.get(id) : undefined;
  if (item) challenges.delete(id as string);
  if (!item || item.expires < Date.now() || item.userId !== userId || item.rpId !== rpId) throw new AccountError('This request has expired: try again.', 400, 'PASSKEY_EXPIRED');
  return item.challenge;
}
const rpIdOf = (origin: string): string => new URL(origin).hostname;
const rowsOf = (userId: string): Row[] => getDb().prepare('SELECT * FROM user_passkeys WHERE user_id = ? ORDER BY created_at').all(userId) as Row[];
const refused = () => new AccountError('This passkey was not accepted.', 401, 'PASSKEY_REFUSED');

export function listPasskeys(username: string): Passkey[] {
  return rowsOf(requireProfile(username).userId).map((row) => ({ id: row.id, name: row.name, createdAt: row.created_at, lastUsedAt: row.last_used_at }));
}

export async function registrationOptions(username: string, origin: string) {
  const profile = requireProfile(username);
  const rpID = rpIdOf(origin);
  const known = rowsOf(profile.userId);
  if (known.length >= MAX_PASSKEYS) throw new AccountError(`At most ${MAX_PASSKEYS} passkeys.`, 409);
  const options = await generateRegistrationOptions({
    rpName: 'ServerHub', rpID, userID: new TextEncoder().encode(profile.userId), userName: profile.email || profile.username, userDisplayName: profile.displayName,
    excludeCredentials: known.filter((row) => row.rp_id === rpID).map((row) => ({ id: row.id })),
    // Found by the device without a username, and always unlocked by its owner.
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
  return { challengeId: remember(options.challenge, profile.userId, rpID), options };
}

export async function addPasskey(username: string, origin: string, body: unknown): Promise<Passkey[]> {
  const { challengeId, response, name } = (body ?? {}) as { challengeId?: unknown; response?: RegistrationResponseJSON; name?: unknown };
  const { userId } = requireProfile(username);
  const rpID = rpIdOf(origin);
  const expectedChallenge = take(challengeId, userId, rpID);
  const { verified, registrationInfo } = await verifyRegistrationResponse({
    response: response!, expectedChallenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
  }).catch(() => { throw refused(); });
  if (!verified || !registrationInfo) throw refused();
  const { credential } = registrationInfo;
  getDb().prepare(`INSERT INTO user_passkeys (id, user_id, rp_id, public_key, counter, transports, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(credential.id, userId, rpID, Buffer.from(credential.publicKey), credential.counter, JSON.stringify(credential.transports ?? []),
      (typeof name === 'string' ? name.trim().slice(0, 60) : '') || 'Passkey', new Date().toISOString());
  return listPasskeys(username);
}

export function removePasskey(username: string, id: string): Passkey[] {
  if (!getDb().prepare('DELETE FROM user_passkeys WHERE id = ? AND user_id = ?').run(id, requireProfile(username).userId).changes) throw new AccountError('Passkey not found.', 404);
  return listPasskeys(username);
}

export async function signInOptions(origin: string) {
  const rpID = rpIdOf(origin);
  const options = await generateAuthenticationOptions({ rpID, userVerification: 'required' });
  return { challengeId: remember(options.challenge, null, rpID), options };
}

export async function signInWithPasskey(origin: string, body: unknown): Promise<OpenedSession> {
  const { challengeId, response } = (body ?? {}) as { challengeId?: unknown; response?: AuthenticationResponseJSON };
  const rpID = rpIdOf(origin);
  const expectedChallenge = take(challengeId, null, rpID);
  const row = typeof response?.id === 'string' ? getDb().prepare('SELECT * FROM user_passkeys WHERE id = ? AND rp_id = ?').get(response.id, rpID) as Row | undefined : undefined;
  if (!row) throw new AccountError('This passkey is not known here any more. Sign in with your password.', 401, 'PASSKEY_REFUSED');
  const { verified, authenticationInfo } = await verifyAuthenticationResponse({
    response: response!, expectedChallenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
    credential: { id: row.id, publicKey: new Uint8Array(row.public_key), counter: row.counter },
  }).catch(() => { throw refused(); });
  const profile = findProfile('user_id', row.user_id);
  if (!verified || !profile) throw refused();
  getDb().prepare('UPDATE user_passkeys SET counter = ?, last_used_at = ? WHERE id = ?').run(authenticationInfo.newCounter, new Date().toISOString(), row.id);
  return openSession(profile.username);
}
