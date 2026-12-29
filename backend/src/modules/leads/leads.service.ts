import type Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import { getDb } from '../storage/db';
import { newId } from '../storage/ids';
import { assertEmailFree, saveProfile } from '../accounts/profiles.service';
import { createUserWithHash } from '../users/users.service';

/** What visitors send from the landing page: a demo, an account (created by an admin, never on its own) or an application. */
export const LEAD_KINDS = ['demo', 'access', 'career'] as const;
export type LeadKind = (typeof LEAD_KINDS)[number];
export type Lead = {
  id: string; kind: LeadKind; name: string; email: string; company: string; role: string; link: string; message: string;
  /** Sign-ups only: the name others will see, when it is not the full name. */
  displayName: string;
  handled: boolean; createdAt: string;
  /** A sign-up whose password is kept, hashed, until the account is created or the request is handled. The hash itself never leaves the server. */
  hasPassword: boolean;
};
type LeadRow = Omit<Lead, 'displayName' | 'handled' | 'createdAt' | 'hasPassword'> & { display_name: string; handled: number; created_at: string; password_hash: string };

/** The form is public: past this many requests waiting, new ones are refused rather than filling the disk. */
const MAX_WAITING = 2000;
const LIMITS = { name: 120, email: 200, company: 160, role: 160, link: 500, message: 4000, displayName: 60 } as const;
/** bcrypt reads no further than 72 bytes. */
const PASSWORD = { min: 8, maxBytes: 72 } as const;

export class LeadError extends Error {
  constructor(message: string, readonly statusCode = 400) { super(message); }
}

let ready: Database.Database | undefined;
function db(): Database.Database {
  const connection = getDb();
  if (ready !== connection) {
    connection.exec(`
      CREATE TABLE IF NOT EXISTS leads (
        id TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL,
        company TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '', message TEXT NOT NULL DEFAULT '',
        handled INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
      );
    `);
    const columns = connection.prepare('PRAGMA table_info(leads)').all() as { name: string }[];
    if (!columns.some((column) => column.name === 'password_hash')) connection.exec("ALTER TABLE leads ADD COLUMN password_hash TEXT NOT NULL DEFAULT ''");
    if (!columns.some((column) => column.name === 'display_name')) connection.exec("ALTER TABLE leads ADD COLUMN display_name TEXT NOT NULL DEFAULT ''");
    ready = connection;
  }
  return connection;
}

/** Checks what a visitor sent; anything not expected for this kind of request is dropped. */
export function parseLead(body: unknown): Omit<Lead, 'id' | 'handled' | 'createdAt' | 'hasPassword'> {
  const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const kind = LEAD_KINDS.find((item) => item === input.kind);
  if (!kind) throw new LeadError('Unknown kind of request');
  const text = (key: keyof typeof LIMITS): string => {
    const value = typeof input[key] === 'string' ? (input[key] as string).trim() : '';
    if (value.length > LIMITS[key]) throw new LeadError(`${key} is too long`);
    return value;
  };
  const access = kind === 'access';
  const name = text('name'), email = text('email');
  if (!name) throw new LeadError('name is required');
  if (!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email)) throw new LeadError('email is not valid');
  const career = kind === 'career';
  const role = career || access ? text('role') : '', link = career ? text('link') : '';
  if (career && !role) throw new LeadError('role is required');
  // Shown as a link to admins: never a javascript: address.
  if (link && !(URL.canParse(link) && /^https?:$/.test(new URL(link).protocol))) throw new LeadError('link is not valid');
  return { kind, name, displayName: access ? text('displayName') : '', email, company: career ? '' : text('company'), role, link, message: text('message') };
}

function parsePassword(body: unknown): string {
  const password = (body as { password?: unknown }).password;
  if (typeof password !== 'string' || password.length < PASSWORD.min) throw new LeadError(`password must be at least ${PASSWORD.min} characters`);
  if (Buffer.byteLength(password) > PASSWORD.maxBytes) throw new LeadError('password is too long');
  return password;
}

export async function createLead(body: unknown): Promise<void> {
  const lead = parseLead(body);
  const password = lead.kind === 'access' ? parsePassword(body) : null;
  const { waiting } = db().prepare('SELECT COUNT(*) AS waiting FROM leads WHERE handled = 0').get() as { waiting: number };
  if (waiting >= MAX_WAITING) throw new LeadError('Too many requests are waiting', 503);
  db().prepare(`INSERT INTO leads (id, kind, name, email, company, role, link, message, created_at, password_hash, display_name)
    VALUES (@id, @kind, @name, @email, @company, @role, @link, @message, @createdAt, @passwordHash, @displayName)`)
    .run({ ...lead, id: newId(), createdAt: new Date().toISOString(), passwordHash: password === null ? '' : await bcrypt.hash(password, 10) });
}

export function listLeads(): Lead[] {
  const rows = db().prepare('SELECT * FROM leads ORDER BY handled, created_at DESC').all() as LeadRow[];
  return rows.map(({ created_at, handled, password_hash, display_name, ...row }) => ({ ...row, displayName: display_name, handled: Boolean(handled), createdAt: created_at, hasPassword: Boolean(password_hash) }));
}

/** Accepts a sign-up: opens the account with the password chosen on the landing page. */
export async function createLeadAccount(id: string, username: unknown): Promise<{ username: string }> {
  const lead = db().prepare("SELECT name, display_name, email, role, password_hash FROM leads WHERE id = ? AND kind = 'access'").get(id) as Pick<LeadRow, 'name' | 'display_name' | 'email' | 'role' | 'password_hash'> | undefined;
  if (!lead) throw new LeadError('Request not found', 404);
  if (!lead.password_hash) throw new LeadError('This request has no password any more: ask the person to sign up again.', 409);
  let user;
  try {
    assertEmailFree(lead.email);
    user = await createUserWithHash(typeof username === 'string' ? username : '', lead.password_hash);
  } catch (error) {
    throw new LeadError(error instanceof Error ? error.message : 'Unable to create the account');
  }
  saveProfile(user.user_id, { fullName: lead.name, displayName: lead.display_name, email: lead.email.toLowerCase(), title: lead.role.slice(0, 80) });
  setLeadHandled(id, true);
  return { username: user.username };
}

export function setLeadHandled(id: string, handled: boolean): void {
  if (!db().prepare("UPDATE leads SET handled = @handled, password_hash = CASE WHEN @handled THEN '' ELSE password_hash END WHERE id = @id").run({ handled: handled ? 1 : 0, id }).changes) throw new LeadError('Request not found', 404);
}

export function deleteLead(id: string): void {
  if (!db().prepare('DELETE FROM leads WHERE id = ?').run(id).changes) throw new LeadError('Request not found', 404);
}
