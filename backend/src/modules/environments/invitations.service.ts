import { createHash, randomBytes } from 'node:crypto';
import type Database from 'better-sqlite3';
import { displayNameOf } from '../accounts/profiles.service';
import { listMailAccounts, mailAccountTarget } from '../mail/mail.accounts';
import { platformMail, sendPlatformMessage } from '../mail/mail.platform';
import { sendMessage, type OutgoingMessage } from '../mail/mail.send';
import { renderEmail } from '../mail/mail.templates';
import { getDb } from '../storage/db';
import { newId } from '../storage/ids';
import {
  assertCanSet, ensureMembership, EnvironmentError, getEnvironmentAccess, getPrimaryEnvironmentId, iconUrl, listEnvironments, requireAccount,
  type Environment, type EnvironmentAccess, type EnvironmentActor, type EnvironmentRole,
} from './environments.service';
import { claimPromises, dropPromises } from '../shares/shares.service';
import { assertCanGrant, groupOf } from './groups.service';

/**
 * Invitations by email. Accounts have no address, so the link itself is the credential: it works once, for
 * VALID_DAYS, and only its hash is stored. The platform emails it when it can (mail.platform);
 * else it goes out through a mail account of an environment the inviter manages, or the inviter passes the link on.
 */
export type Invitation = {
  id: string; email: string; role: EnvironmentRole; groupId: string | null; group: string | null; invitedBy: string; createdAt: string; expiresAt: string; expired: boolean;
};
export type InvitationRequest = { email: string; role: EnvironmentRole; groupId: string | null };
/** `token` is only known now: it cannot be read again later, only renewed. */
export type SentInvitation = Invitation & { token: string; emailed: boolean; emailError: string | null };
export type InvitationSender = { environmentId: string; accountId: string };
export type AvailableSender = InvitationSender & { environmentName: string; name: string; email: string };
export type InvitationPreview = {
  environment: Pick<Environment, 'name' | 'description' | 'color' | 'icon'>;
  email: string; invitedBy: string; role: EnvironmentRole; group: string | null; expiresAt: string;
  /** The link opens one account; after that, its owner signs in. */
  canSignUp: boolean;
};

const VALID_DAYS = 7;

type Row = {
  id: string; environment_id: string; email: string; role: EnvironmentRole; group_id: string | null; token_hash: string;
  account_id: string | null;
  invited_by: string; created_at: string; expires_at: string;
};

let ready: Database.Database | undefined;
function db(): Database.Database {
  const connection = getDb();
  if (ready !== connection) {
    getPrimaryEnvironmentId(); // creates the environments table this one refers to
    connection.exec(`
      CREATE TABLE IF NOT EXISTS environment_invitations (
        id             TEXT PRIMARY KEY NOT NULL,
        environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
        email          TEXT NOT NULL,
        role           TEXT NOT NULL CHECK (role IN ('admin', 'member')),
        group_id       TEXT,
        token_hash     TEXT NOT NULL UNIQUE,
        account_id     TEXT,
        invited_by     TEXT NOT NULL,
        created_at     TEXT NOT NULL,
        expires_at     TEXT NOT NULL,
        UNIQUE (environment_id, email)
      );
    `);
    const columns = connection.prepare('PRAGMA table_info(environment_invitations)').all() as { name: string }[];
    for (const name of ['group_id', 'account_id']) {
      if (!columns.some((column) => column.name === name)) connection.exec(`ALTER TABLE environment_invitations ADD COLUMN ${name} TEXT`);
    }
    ready = connection;
  }
  return connection;
}

const hash = (token: string): string => createHash('sha256').update(token).digest('hex');
const isExpired = (row: Row): boolean => row.expires_at <= new Date().toISOString();

/** `invited_by` holds a user id: a rename keeps the invitation, and a deleted inviter no longer vouches for anyone. */
function inviterName(row: Row): string | null {
  const user = db().prepare('SELECT username FROM users WHERE user_id = ?').get(row.invited_by) as { username: string } | undefined;
  return user ? displayNameOf(user.username) : null;
}

const groupName = (row: Row): string | null => row.role === 'admin' ? null : groupOf(row.environment_id, row.group_id)?.name ?? null;
const toInvitation = (row: Row): Invitation => ({
  id: row.id, email: row.email, role: row.role, groupId: row.group_id, group: groupName(row), invitedBy: inviterName(row) ?? '', createdAt: row.created_at,
  expiresAt: row.expires_at, expired: isExpired(row),
});

export function listInvitations(actor: EnvironmentActor, environmentId: string): Invitation[] {
  assertCanSet(actor, environmentId, 'members');
  return (db().prepare('SELECT * FROM environment_invitations WHERE environment_id = ? ORDER BY created_at, email').all(environmentId) as Row[])
    .map(toInvitation);
}

/** The invitation an address already has (no access check; callers must have validated access). */
export function pendingInvitation(environmentId: string, email: string): Invitation | null {
  const row = db().prepare('SELECT * FROM environment_invitations WHERE environment_id = ? AND email = ?').get(environmentId, email) as Row | undefined;
  return row ? toInvitation(row) : null;
}

/** Mail accounts the actor may send invitations with: those of the environments they manage. */
export function listSenders(actor: EnvironmentActor): AvailableSender[] {
  return listEnvironments(actor).filter((environment) => environment.permissions.settings.includes('sources')).flatMap((environment) =>
    listMailAccounts(environment.id).accounts.map((account) => ({
      environmentId: environment.id, environmentName: environment.name, accountId: account.id, name: account.name, email: account.email,
    })));
}

function issue(environmentId: string, inviterId: string, { email, role, groupId }: InvitationRequest): { row: Row; token: string } {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  const row: Row = {
    id: newId(), environment_id: environmentId, email, role, group_id: groupId, token_hash: hash(token), account_id: null, invited_by: inviterId,
    created_at: new Date(now).toISOString(), expires_at: new Date(now + VALID_DAYS * 86_400_000).toISOString(),
  };
  // Inviting an address again replaces its invitation: the previous link stops working.
  db().prepare('DELETE FROM environment_invitations WHERE environment_id = ? AND email = ?').run(environmentId, email);
  db().prepare(`INSERT INTO environment_invitations (id, environment_id, email, role, group_id, token_hash, invited_by, created_at, expires_at)
    VALUES (@id, @environment_id, @email, @role, @group_id, @token_hash, @invited_by, @created_at, @expires_at)`).run(row);
  return { row, token };
}

function message(environment: Environment, inviter: string, row: Row, origin: string, token: string): OutgoingMessage {
  const icon = iconUrl(environment.icon);
  const expires = new Date(row.expires_at).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });
  const email = renderEmail({
    subject: `${inviter} invited you to join ${environment.name}`,
    preview: `Open your invitation before ${expires}.`,
    title: `Join ${environment.name}`,
    text: `${inviter} invited you to work together in this environment on Polarstar.`,
    quote: environment.description || undefined,
    badge: { name: environment.name, color: environment.color, image: icon && `${origin}${icon}` },
    details: [
      { label: 'Your access', value: row.role === 'admin' ? 'Administrator' : groupName(row) ?? 'Member' },
      { label: 'Sent to', value: row.email },
      { label: 'Expires on', value: expires },
    ],
    action: 'See the invitation', link: `${origin}/invite/${token}`, origin,
    note: 'This link works once. If you were not expecting this invitation, you can ignore this email.',
  });
  return { to: [row.email], cc: [], bcc: [], ...email, attachments: [], automatic: true, confidential: true };
}

/** `origin` is the address of the platform the inviter uses: links lead back to it. `sender` counts only when the platform sends no email itself. */
async function deliver(actor: EnvironmentActor, environment: Environment, issued: { row: Row; token: string }[], origin: string, sender: InvitationSender | null): Promise<SentInvitation[]> {
  const platform = platformMail();
  const target = sender && !platform ? mailAccountTarget(sender.environmentId, sender.accountId) : null;
  return Promise.all(issued.map(async ({ row, token }) => {
    let emailError: string | null = null;
    if (platform || target) {
      try {
        const content = message(environment, displayNameOf(actor.username), row, platform?.origin ?? origin, token);
        if (!target) await sendPlatformMessage(content);
        else if (!(await sendMessage(target, content)).accepted.length) emailError = 'The mail server refused this address.';
      } catch (error) {
        emailError = error instanceof Error ? error.message : 'The email could not be sent.';
      }
    }
    return { ...toInvitation(row), token, emailed: Boolean(platform || target) && !emailError, emailError };
  }));
}

/**
 * Anyone with an environment can invite: a daily limit keeps the platform's address from being used to send spam.
 * Kept in memory, so a restart clears it.
 */
const PLATFORM_DAILY_LIMIT = 50;
const platformSent = new Map<string, { day: string; count: number }>();

function countPlatformEmails(actor: EnvironmentActor, emails: number): void {
  if (actor.is_admin) return;
  const day = new Date().toISOString().slice(0, 10);
  const { user_id: userId } = requireAccount(actor);
  const previous = platformSent.get(userId);
  const count = (previous?.day === day ? previous.count : 0) + emails;
  if (count > PLATFORM_DAILY_LIMIT) throw new EnvironmentError(`At most ${PLATFORM_DAILY_LIMIT} invitations a day can be sent by each person. Try again tomorrow.`, 429);
  platformSent.set(userId, { day, count });
}

function assertSender(actor: EnvironmentActor, sender: InvitationSender | null, emails: number): void {
  if (platformMail()) { countPlatformEmails(actor, emails); return; }
  if (!sender) return;
  assertCanSet(actor, sender.environmentId, 'sources');
  mailAccountTarget(sender.environmentId, sender.accountId);
}

export async function inviteByEmail(actor: EnvironmentActor, environmentId: string, requests: InvitationRequest[], origin: string, sender: InvitationSender | null): Promise<SentInvitation[]> {
  const environment = assertCanSet(actor, environmentId, 'members');
  const inviter = requireAccount(actor);
  const granted = requests.map((request) => ({ ...request, groupId: assertCanGrant(actor, environmentId, request.role, request.groupId) }));
  // Checked before anything is stored: a wrong sender must not leave invitations nobody received.
  assertSender(actor, sender, granted.length);
  const issued = db().transaction(() => granted.map((request) => issue(environmentId, inviter.user_id, request)))();
  return deliver(actor, environment, issued, origin, sender);
}

function managedInvitation(actor: EnvironmentActor, environmentId: string, id: string): Row {
  assertCanSet(actor, environmentId, 'members');
  const row = db().prepare('SELECT * FROM environment_invitations WHERE id = ? AND environment_id = ?').get(id, environmentId) as Row | undefined;
  if (!row) throw new EnvironmentError('Invitation not found: it may have been accepted.', 404);
  return row;
}

/** A new link for the same address; the previous one stops working. */
export async function renewInvitation(actor: EnvironmentActor, environmentId: string, id: string, origin: string, sender: InvitationSender | null): Promise<SentInvitation> {
  const { email, role, group_id: groupId } = managedInvitation(actor, environmentId, id);
  const [renewed] = await inviteByEmail(actor, environmentId, [{ email, role, groupId }], origin, sender);
  return renewed;
}

export function revokeInvitation(actor: EnvironmentActor, environmentId: string, id: string): void {
  const row = managedInvitation(actor, environmentId, id);
  db().prepare('DELETE FROM environment_invitations WHERE id = ?').run(row.id);
  dropPromises(environmentId, row.email);
}

// ── The invited side ─────────────────────────────────────────────────────────

function findByToken(token: string): Row {
  const row = db().prepare('SELECT * FROM environment_invitations WHERE token_hash = ?').get(hash(token)) as Row | undefined;
  if (!row || isExpired(row)) {
    throw new EnvironmentError('This invitation has expired, was cancelled or has already been used.', 404, 'INVITATION_INVALID');
  }
  return row;
}

export function previewInvitation(token: string): InvitationPreview {
  const row = findByToken(token);
  const environment = db().prepare('SELECT name, description, color, icon FROM environments WHERE id = ?')
    .get(row.environment_id) as InvitationPreview['environment'];
  return { environment: { ...environment, icon: iconUrl(environment.icon) }, email: row.email, invitedBy: inviterName(row) ?? '', role: row.role, group: groupName(row), expiresAt: row.expires_at, canSignUp: !row.account_id };
}

export function acceptInvitation(actor: EnvironmentActor, token: string): EnvironmentAccess {
  const user = requireAccount(actor);
  const row = findByToken(token);
  db().transaction(() => {
    // An existing member keeps their role.
    ensureMembership(row.environment_id, user.user_id, row.role, row.group_id);
    claimPromises(row.environment_id, row.email, user.user_id);
    db().prepare('DELETE FROM environment_invitations WHERE id = ?').run(row.id);
  })();
  return getEnvironmentAccess(actor, row.environment_id);
}

/**
 * Lets one account be opened with the invitation, even when sign-up is closed. Its owner accepts it afterwards, once
 * signed in. `open` creates the account; if it fails, the link can be used again.
 */
export async function signUpWithInvitation<T extends { userId: string }>(token: string, open: () => Promise<T>): Promise<T> {
  const row = findByToken(token);
  // Reserved first: two sign-ups sent together must not both get an account.
  if (!db().prepare("UPDATE environment_invitations SET account_id = 'pending' WHERE id = ? AND account_id IS NULL").run(row.id).changes) {
    throw new EnvironmentError('An account was already created with this invitation: sign in to accept it.', 409, 'INVITATION_USED');
  }
  let accountId: string | null = null;
  try {
    const account = await open();
    accountId = account.userId;
    return account;
  } finally {
    db().prepare('UPDATE environment_invitations SET account_id = ? WHERE id = ?').run(accountId, row.id);
  }
}
