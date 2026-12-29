import { getDb } from '../storage/db';
import { newId } from '../storage/ids';
import { decryptCredentials, encryptCredentials } from '../connections/credentials';
import { ConnectionError } from '../connections/connections.service';

/**
 * Mail accounts of an environment (Sources → Mail): an IMAP server to read, an SMTP server to send.
 * Credentials are encrypted like the other connectors and never returned; every member of the environment can read
 * and send with an account (a shared support inbox), environment administrators manage them.
 */
export type MailSecurity = 'tls' | 'starttls' | 'none';
export type MailServer = { host: string; port: number; security: MailSecurity; user: string; password: string };
type Secrets = {
  name: string;
  /** Address the account sends from. */
  email: string;
  /** Name shown beside the address in sent mail. */
  displayName: string;
  imap: MailServer;
  smtp: MailServer;
  /** Accept self-signed certificates (a mail server of the local network). */
  allowSelfSigned: boolean;
  /** Folders shown in Mail ("boxes"); empty: every subscribed folder. The inbox is always shown. */
  mailboxes: string[];
  /** Appended to new messages and replies (plain text). */
  signature: string;
};
export type MailAccountTarget = Secrets & { id: string; environmentId: string; version: string };
export type PublicMailServer = Omit<MailServer, 'password'> & { hasPassword: boolean };
export type PublicMailAccount = {
  id: string; name: string; email: string; displayName: string; imap: PublicMailServer; smtp: PublicMailServer;
  allowSelfSigned: boolean; mailboxes: string[]; signature: string;
  lastCheck: { at: string; success: boolean; error: string | null } | null; created_at: string; updated_at: string;
};
type Row = { id: string; environment_id: string; config: string; created_at: string; updated_at: string;
  checked_at: string | null; check_success: number | null; check_error: string | null };

let initialized: ReturnType<typeof getDb> | undefined;
function database() {
  const db = getDb();
  if (initialized !== db) {
    db.exec(`CREATE TABLE IF NOT EXISTS environment_mail_accounts (
      id TEXT PRIMARY KEY, environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
      config TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      checked_at TEXT, check_success INTEGER, check_error TEXT
    );
    CREATE INDEX IF NOT EXISTS environment_mail_accounts_scope ON environment_mail_accounts(environment_id);`);
    initialized = db;
  }
  return db;
}
const context = (environmentId: string, id: string) => `mail:${environmentId}:${id}`;

function decode(row: Row): MailAccountTarget {
  try {
    return { ...(decryptCredentials(row.config, context(row.environment_id, row.id)) as Secrets), id: row.id, environmentId: row.environment_id, version: row.updated_at };
  } catch {
    throw new ConnectionError('The saved credentials of this mail account cannot be decrypted (the credential key changed). Remove it and add it again.', 409);
  }
}
const publicServer = ({ password, ...server }: MailServer): PublicMailServer => ({ ...server, hasPassword: Boolean(password) });
function toPublic(row: Row): PublicMailAccount {
  const stored = decode(row);
  return {
    id: row.id, name: stored.name, email: stored.email, displayName: stored.displayName, imap: publicServer(stored.imap), smtp: publicServer(stored.smtp),
    allowSelfSigned: stored.allowSelfSigned, mailboxes: stored.mailboxes, signature: stored.signature,
    lastCheck: row.checked_at ? { at: row.checked_at, success: row.check_success === 1, error: row.check_error } : null,
    created_at: row.created_at, updated_at: row.updated_at,
  };
}

const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;
const HOST = /^[A-Za-z0-9.-]{1,253}$|^\[[0-9A-Fa-f:.]+\]$/;
const INPUT_FIELDS = ['name', 'email', 'displayName', 'imap', 'smtp', 'allowSelfSigned', 'mailboxes', 'signature'];
const SERVER_FIELDS = ['host', 'port', 'security', 'user', 'password'];

function text(value: unknown, field: string, max: number, fallback = ''): string {
  const raw = value ?? fallback;
  if (typeof raw !== 'string' || raw.length > max || raw.includes('\0')) throw new ConnectionError(`Invalid ${field}.`);
  return raw.trim();
}

function server(value: unknown, label: 'IMAP' | 'SMTP', previous: MailServer | undefined, email: string, fallbackPassword = ''): MailServer {
  if (value !== undefined && (!value || typeof value !== 'object' || Array.isArray(value))) throw new ConnectionError(`Invalid ${label} settings.`);
  const input = (value ?? {}) as Record<string, unknown>;
  if (Object.keys(input).some((field) => !SERVER_FIELDS.includes(field))) throw new ConnectionError(`Unsupported ${label} field.`);
  const host = text(input.host, `${label} host`, 253, previous?.host).toLowerCase();
  if (!host) throw new ConnectionError(`The ${label} server is required.`);
  if (!HOST.test(host)) throw new ConnectionError(`Invalid ${label} server: a host name such as ${label === 'IMAP' ? 'imap' : 'smtp'}.example.com.`);
  const security = input.security ?? previous?.security ?? 'tls';
  if (security !== 'tls' && security !== 'starttls' && security !== 'none') throw new ConnectionError(`${label} security must be tls, starttls or none.`);
  const defaultPort = label === 'IMAP' ? (security === 'tls' ? 993 : 143) : (security === 'tls' ? 465 : 587);
  const port = Number(input.port ?? previous?.port ?? defaultPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ConnectionError(`The ${label} port must be between 1 and 65535.`);
  const user = text(input.user, `${label} user`, 320, previous?.user ?? email) || email;
  // An empty password keeps the saved one; a new one replaces it.
  const typed = input.password;
  if (typed !== undefined && (typeof typed !== 'string' || typed.length > 2000)) throw new ConnectionError(`Invalid ${label} password.`);
  const password = typeof typed === 'string' && typed ? typed : previous?.password || fallbackPassword;
  if (!password) throw new ConnectionError(`The ${label} password is required (an app password for Gmail, iCloud, Outlook…).`);
  return { host, port, security, user, password };
}

export function validateMailAccount(value: unknown, previous?: Secrets): Secrets {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ConnectionError('The mail account must be an object.');
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((field) => !INPUT_FIELDS.includes(field))) throw new ConnectionError('Unsupported mail account field.');
  const email = text(input.email, 'email', 320, previous?.email).toLowerCase();
  if (!EMAIL.test(email)) throw new ConnectionError('Enter the address of the account, e.g. support@example.com.');
  const imap = server(input.imap, 'IMAP', previous?.imap, email);
  // SMTP with no password of its own uses the IMAP one (the usual case: one login for both).
  const smtp = server(input.smtp, 'SMTP', previous?.smtp, email, imap.password);
  const mailboxes = input.mailboxes ?? previous?.mailboxes ?? [];
  if (!Array.isArray(mailboxes) || mailboxes.length > 500 || mailboxes.some((item) => typeof item !== 'string' || !item || item.length > 500)) {
    throw new ConnectionError('Invalid mailboxes.');
  }
  const allowSelfSigned = input.allowSelfSigned ?? previous?.allowSelfSigned ?? false;
  if (typeof allowSelfSigned !== 'boolean') throw new ConnectionError('Invalid allowSelfSigned.');
  return {
    name: text(input.name, 'name', 200, previous?.name) || email,
    email, displayName: text(input.displayName, 'display name', 200, previous?.displayName),
    imap, smtp, allowSelfSigned, mailboxes: [...new Set(mailboxes as string[])], signature: text(input.signature, 'signature', 5000, previous?.signature),
  };
}

function rows(environmentId: string): Row[] {
  return database().prepare('SELECT * FROM environment_mail_accounts WHERE environment_id = ? ORDER BY created_at').all(environmentId) as Row[];
}
function row(environmentId: string, id: string): Row {
  const found = database().prepare('SELECT * FROM environment_mail_accounts WHERE id = ? AND environment_id = ?').get(id, environmentId) as Row | undefined;
  if (!found) throw new ConnectionError('Mail account not found in this environment.', 404);
  return found;
}

export function listMailAccounts(environmentId: string): { accounts: PublicMailAccount[]; unreadable: { id: string; created_at: string }[] } {
  const accounts: PublicMailAccount[] = [];
  const unreadable: { id: string; created_at: string }[] = [];
  for (const item of rows(environmentId)) {
    try { accounts.push(toPublic(item)); } catch { unreadable.push({ id: item.id, created_at: item.created_at }); }
  }
  return { accounts, unreadable };
}
export function getMailAccount(environmentId: string, id: string): PublicMailAccount {
  return toPublic(row(environmentId, id));
}
/** Credentials included: for the server only, never sent to the browser. */
export function mailAccountTarget(environmentId: string, id: string): MailAccountTarget {
  return decode(row(environmentId, id));
}
/** A draft (unsaved settings, or a saved account being edited) as a target, for a test. */
export function draftTarget(environmentId: string, input: unknown, id?: string): MailAccountTarget {
  const previous = id ? decode(row(environmentId, id)) : undefined;
  return { ...validateMailAccount(input, previous), id: id ?? 'draft', environmentId, version: `draft:${Date.now()}` };
}

export function createMailAccount(environmentId: string, input: unknown): PublicMailAccount {
  const secrets = validateMailAccount(input);
  const id = newId();
  const now = new Date().toISOString();
  database().prepare('INSERT INTO environment_mail_accounts (id, environment_id, config, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, environmentId, encryptCredentials(secrets, context(environmentId, id)), now, now);
  return getMailAccount(environmentId, id);
}
export function updateMailAccount(environmentId: string, id: string, input: unknown): PublicMailAccount {
  const current = row(environmentId, id);
  const secrets = validateMailAccount(input, decode(current));
  const result = database().prepare(`UPDATE environment_mail_accounts SET config = ?, updated_at = ?, checked_at = NULL, check_success = NULL, check_error = NULL
    WHERE id = ? AND environment_id = ? AND config = ?`)
    .run(encryptCredentials(secrets, context(environmentId, id)), new Date().toISOString(), id, environmentId, current.config);
  if (!result.changes) throw new ConnectionError('This account changed meanwhile; reload before editing.', 409);
  return getMailAccount(environmentId, id);
}
export function deleteMailAccount(environmentId: string, id: string): void {
  const result = database().prepare('DELETE FROM environment_mail_accounts WHERE id = ? AND environment_id = ?').run(id, environmentId);
  if (!result.changes) throw new ConnectionError('Mail account not found in this environment.', 404);
}
export function recordMailCheck(environmentId: string, id: string, success: boolean, error: string | null): void {
  database().prepare('UPDATE environment_mail_accounts SET checked_at = ?, check_success = ?, check_error = ? WHERE id = ? AND environment_id = ?')
    .run(new Date().toISOString(), success ? 1 : 0, error, id, environmentId);
}
