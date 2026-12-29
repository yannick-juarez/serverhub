import { createHash, randomBytes } from 'crypto';
import bcrypt from 'bcryptjs';
import { config } from '../../config/env';
import { openSession, verifyPassword, type OpenedSession } from '../auth/auth.service';
import { signUpWithInvitation } from '../environments/invitations.service';
import { createLead } from '../leads/leads.service';
import { platformMail, sendPlatformMessage } from '../mail/mail.platform';
import type { OutgoingMessage } from '../mail/mail.send';
import { renderEmail } from '../mail/mail.templates';
import { getDb } from '../storage/db';
import { createUserWithHash, updateUserPassword } from '../users/users.service';
import {
  AccountError, assertEmailFree, endSessions, findProfile, parseImage, parseProfile, requireProfile, saveAvatar, saveProfile, type Profile, type ProfileInput,
} from './profiles.service';

// ── Passwords and usernames ──────────────────────────────────────────────────

/** bcrypt reads no further than 72 bytes. */
export function parsePassword(value: unknown): string {
  if (typeof value !== 'string' || value.length < 8) throw new AccountError('The password needs at least 8 characters.');
  if (Buffer.byteLength(value) > 72) throw new AccountError('This password is too long (72 bytes at most).');
  return value;
}

const slug = (value: string): string => value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** "Zoé Martin" gives zoe.martin, then zoe.martin2… Names of deleted accounts are not given again. */
export function availableUsername({ fullName, email }: Pick<ProfileInput, 'fullName' | 'email'>): string {
  const base = fullName.split(/\s+/).map(slug).filter(Boolean).join('.') || slug(email.split('@')[0]) || 'user';
  const stem = `${base}${base.length < 3 ? '-user' : ''}`.slice(0, 27).replace(/[.-]+$/, '');
  const taken = getDb().prepare('SELECT 1 FROM users WHERE username = @name COLLATE NOCASE UNION SELECT 1 FROM retired_usernames WHERE username = @name');
  for (let index = 1; ; index++) {
    const name = index === 1 ? stem : `${stem}${index}`;
    if (name !== config.admin.username.trim().toLowerCase() && !taken.get({ name })) return name;
  }
}

// ── Sign-up ──────────────────────────────────────────────────────────────────

export type SignUpResult = OpenedSession | { pending: true };

export async function signUp(body: unknown): Promise<SignUpResult> {
  const input = (body ?? {}) as Record<string, unknown>;
  const { fullName, email, displayName = '', title = '' } = parseProfile({ fullName: '', email: '', ...input });
  const profile: ProfileInput = { fullName: fullName!, displayName, email: email!, title };
  const password = parsePassword(input.password);
  const avatar = input.avatar === undefined || input.avatar === null ? null : parseImage(input.avatar);
  const invitation = typeof input.invitation === 'string' && input.invitation ? input.invitation : null;
  const mode = config.signUp;
  if (!invitation && mode === 'invitation') throw new AccountError('Accounts are opened by invitation only.', 403, 'SIGN_UP_CLOSED');
  assertEmailFree(profile.email);
  if (!invitation && mode === 'request') {
    await createLead({ kind: 'access', name: profile.fullName, displayName: profile.displayName, email: profile.email, role: profile.title, password });
    return { pending: true };
  }

  const hash = await bcrypt.hash(password, 10);
  const open = async () => {
    // Again after the hash, which takes time: the same form sent twice opens one account.
    assertEmailFree(profile.email);
    const user = await createUserWithHash(availableUsername(profile), hash, '');
    saveProfile(user.user_id, profile);
    if (avatar) saveAvatar(user.user_id, avatar);
    return { userId: user.user_id, username: user.username };
  };
  const { username } = invitation ? await signUpWithInvitation(invitation, open) : await open();
  void sendVerification(username).catch((error: unknown) => console.error('[accounts] verification email failed', error));
  return openSession(username);
}

// ── One's own account ────────────────────────────────────────────────────────

async function checkPassword(username: string, password: unknown): Promise<void> {
  if (typeof password !== 'string' || !await verifyPassword(username, password)) throw new AccountError('Your current password is not correct.', 403, 'WRONG_PASSWORD');
}

/** The email resets the password: changing it asks for the current one. */
export async function updateOwnProfile(username: string, body: unknown): Promise<Profile> {
  const current = requireProfile(username);
  const patch = parseProfile(body);
  const changesEmail = patch.email !== undefined && patch.email !== current.email;
  if (changesEmail) await checkPassword(username, (body as { password?: unknown }).password);
  const saved = saveProfile(current.userId, patch);
  if (changesEmail) void sendVerification(username).catch((error: unknown) => console.error('[accounts] verification email failed', error));
  return saved;
}

/** Ends the other sessions; the one that asked goes on with a new token. */
export async function changeOwnPassword(username: string, current: unknown, next: unknown): Promise<OpenedSession> {
  const password = parsePassword(next);
  await checkPassword(username, current);
  await setPassword(username, password);
  return openSession(username);
}

export async function setPassword(username: string, password: string): Promise<void> {
  await updateUserPassword(username, password);
  const { userId } = requireProfile(username);
  endSessions(userId);
  getDb().prepare("DELETE FROM account_tokens WHERE user_id = ? AND kind = 'reset'").run(userId);
}

export function endOwnSessions(username: string): OpenedSession {
  endSessions(requireProfile(username).userId);
  return openSession(username);
}

// ── Links sent by email ──────────────────────────────────────────────────────

const KINDS = {
  reset: { path: 'reset', minutes: 60, subject: 'Choose a new password', action: 'Choose a new password', text: 'Someone asked to reset the password of your account. Choose a new one to sign in again; you will be signed out everywhere else.', ignore: 'If you did not ask for it, ignore this email: your password does not change.' },
  verify: { path: 'verify', minutes: 3 * 24 * 60, subject: 'Confirm your email address', action: 'Confirm this address', text: 'Confirm that this address is yours, so that you can always get back into your account.', ignore: 'If you did not open this account, you can ignore this email.' },
} as const;
type Kind = keyof typeof KINDS;
const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex');
const RESEND_MS = 60_000;

/** False when the platform has no way to send emails, or when one has just been sent. */
async function sendLink(kind: Kind, profile: Profile): Promise<boolean> {
  const platform = platformMail();
  if (!platform || !profile.email) return false;
  const { origin } = platform;
  const now = Date.now();
  const { path, minutes, subject, action, text, ignore } = KINDS[kind];
  const previous = getDb().prepare('SELECT created_at FROM account_tokens WHERE user_id = ? AND kind = ?').get(profile.userId, kind) as { created_at: number } | undefined;
  if (previous && now - previous.created_at < RESEND_MS) return false;
  const token = randomBytes(32).toString('base64url');
  getDb().prepare('DELETE FROM account_tokens WHERE (user_id = ? AND kind = ?) OR expires_at < ?').run(profile.userId, kind, now);
  getDb().prepare('INSERT INTO account_tokens (token_hash, user_id, kind, email, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(hashOf(token), profile.userId, kind, profile.email, now, now + minutes * 60_000);
  const link = `${origin}/${path}/${token}`;
  const lasts = minutes >= 1440 ? `${minutes / 1440} days` : `${minutes} minutes`;
  const message: OutgoingMessage = {
    to: [profile.email], cc: [], bcc: [], attachments: [], automatic: true, confidential: true,
    ...renderEmail({
      subject, preview: `This link expires in ${lasts}.`, title: subject, text, action, link, origin,
      details: [{ label: 'Account', value: profile.email }, { label: 'Link valid for', value: lasts }],
      note: `This link works once. ${ignore}`,
    }),
  };
  await sendPlatformMessage(message);
  return true;
}

export async function sendVerification(username: string): Promise<boolean> {
  const profile = requireProfile(username);
  return profile.emailVerified ? false : sendLink('verify', profile);
}

/** Says nothing about whether the address has an account, neither in the answer nor by the time it takes. */
export function requestReset(email: unknown): void {
  if (typeof email !== 'string' || email.length > 200) return;
  const profile = findProfile('email', email);
  if (profile) void sendLink('reset', profile).catch((error: unknown) => console.error('[accounts] reset email failed', error));
}

function useToken(kind: Kind, token: unknown): Profile {
  const row = typeof token === 'string' ? getDb().prepare('DELETE FROM account_tokens WHERE token_hash = ? AND kind = ? AND expires_at > ? RETURNING user_id, email')
    .get(hashOf(token), kind, Date.now()) as { user_id: string; email: string } | undefined : undefined;
  const profile = row && findProfile('user_id', row.user_id);
  if (!row || !profile || profile.email !== row.email) throw new AccountError('This link has expired or has already been used.', 404, 'LINK_INVALID');
  getDb().prepare('UPDATE user_profiles SET email_verified = 1 WHERE user_id = ?').run(row.user_id);
  return profile;
}

export function verifyEmail(token: unknown): { email: string } { return { email: useToken('verify', token).email }; }

export async function resetPassword(token: unknown, next: unknown): Promise<OpenedSession> {
  // Checked first: a refused password must not use the link up.
  const password = parsePassword(next);
  const { username, userId } = useToken('reset', token);
  // Whoever held the account before may have left themselves a way back in.
  getDb().prepare('DELETE FROM user_passkeys WHERE user_id = ?').run(userId);
  await setPassword(username, password);
  return openSession(username);
}
