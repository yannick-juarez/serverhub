import { getDb } from '../storage/db';
import { newId } from '../storage/ids';
import { mailAccountTarget } from './mail.accounts';
import { MailError } from './mail.imap';
import { parseOutgoing, sendMessage, type OutgoingMessage, type SendResult } from './mail.send';

/** Messages written by graphs that wait for someone to read, change, send or discard them (Mail → To review). */
export type ReviewStatus = 'pending' | 'sending' | 'sent' | 'rejected' | 'failed';
/** The message answered, as shown beside the draft. */
export type ReviewOriginal = { from: string; subject: string; date: string | null; text: string };
export type MailReview = {
  id: string; accountId: string; to: string[]; cc: string[]; bcc: string[]; subject: string; text: string;
  status: ReviewStatus; error: string | null; graphId: string | null; graphName: string; original: ReviewOriginal | null;
  createdAt: string; updatedAt: string; decidedBy: string | null; decidedAt: string | null;
};
/** `accountId`: the account holding the message answered, flagged once the answer is sent from it. */
type Thread = { accountId?: string; inReplyTo?: string; references?: string[]; original?: { folder: string; uid: number } };
export type NewReview = {
  accountId: string; to: string[]; cc?: string[]; subject: string; text: string; thread?: Thread; original?: ReviewOriginal | null;
  graphId: string | null; graphName: string;
  /** The same node writing again to the same message replaces its draft while nobody decided. */
  sourceKey?: string;
};
type Row = {
  id: string; account_id: string; recipients: string; subject: string; body: string; thread: string; original: string | null; status: ReviewStatus; error: string | null;
  graph_id: string | null; graph_name: string; created_at: string; updated_at: string; decided_by: string | null; decided_at: string | null;
};
const MAX_WAITING = 2000;
const KEPT_DECIDED = 500;

let initialized: ReturnType<typeof getDb> | undefined;
function database() {
  const db = getDb();
  if (initialized !== db) {
    db.exec(`CREATE TABLE IF NOT EXISTS mail_reviews (
      id TEXT PRIMARY KEY, environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
      account_id TEXT NOT NULL, recipients TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL,
      thread TEXT NOT NULL, original TEXT, status TEXT NOT NULL, error TEXT,
      graph_id TEXT, graph_name TEXT NOT NULL, source_key TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, decided_by TEXT, decided_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_mail_reviews ON mail_reviews(environment_id, status, created_at);`);
    // The server stopped while sending: nobody knows whether the message left.
    db.prepare(`UPDATE mail_reviews SET status = 'failed', error = 'The server stopped while sending. Check the Sent folder before sending it again.' WHERE status = 'sending'`).run();
    initialized = db;
  }
  return db;
}

const fromRow = (row: Row): MailReview => {
  const { to = [], cc = [], bcc = [] } = JSON.parse(row.recipients) as { to?: string[]; cc?: string[]; bcc?: string[] };
  return {
    id: row.id, accountId: row.account_id, to, cc, bcc, subject: row.subject, text: row.body, status: row.status, error: row.error,
    graphId: row.graph_id, graphName: row.graph_name, original: row.original ? JSON.parse(row.original) as ReviewOriginal : null,
    createdAt: row.created_at, updatedAt: row.updated_at, decidedBy: row.decided_by, decidedAt: row.decided_at,
  };
};
function row(environmentId: string, id: string): Row {
  const found = database().prepare('SELECT * FROM mail_reviews WHERE environment_id = ? AND id = ?').get(environmentId, id) as Row | undefined;
  if (!found) throw new MailError('This message is no longer there.', 404);
  return found;
}

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Plain text as the HTML part of a message; lines starting with ">" are shown as quoted. */
export const mailHtml = (text: string): string => `<div>${text.split(/\r?\n/).map((line) => line.startsWith('>') ? `<span style="color:#666">${escape(line)}</span>` : escape(line)).join('<br>')}</div>`;

/** Checked with the rules of any message sent from Mail. */
export function outgoing(message: { to: string[]; cc?: string[]; bcc?: string[]; subject: string; text: string }, thread: Thread = {}): OutgoingMessage {
  if (!message.text.trim()) throw new MailError('The message is empty.');
  const { to, cc, bcc, subject, text } = message;
  return parseOutgoing({ to, cc, bcc, subject, text, html: mailHtml(text), inReplyTo: thread.inReplyTo, references: thread.references, original: thread.original });
}

export function createReview(environmentId: string, input: NewReview): MailReview {
  const { to, cc, bcc, subject } = outgoing(input, input.thread);
  const db = database();
  const now = new Date().toISOString();
  const values = { recipients: JSON.stringify({ to, cc, bcc }), subject, body: input.text, thread: JSON.stringify(input.thread ?? {}), original: input.original ? JSON.stringify(input.original) : null, now };
  const waiting = input.sourceKey ? db.prepare("SELECT id FROM mail_reviews WHERE environment_id = ? AND source_key = ? AND status = 'pending'").get(environmentId, input.sourceKey) as { id: string } | undefined : undefined;
  if (waiting) {
    db.prepare('UPDATE mail_reviews SET account_id = @account, recipients = @recipients, subject = @subject, body = @body, thread = @thread, original = @original, updated_at = @now WHERE id = @id')
      .run({ ...values, account: input.accountId, id: waiting.id });
    return fromRow(row(environmentId, waiting.id));
  }
  const { count } = db.prepare("SELECT count(*) AS count FROM mail_reviews WHERE environment_id = ? AND status = 'pending'").get(environmentId) as { count: number };
  if (count >= MAX_WAITING) throw new MailError(`${MAX_WAITING.toLocaleString('en')} messages already wait for review in Mail.`, 409);
  const id = newId();
  db.prepare(`INSERT INTO mail_reviews (id, environment_id, account_id, recipients, subject, body, thread, original, status, graph_id, graph_name, source_key, created_at, updated_at)
    VALUES (@id, @environmentId, @account, @recipients, @subject, @body, @thread, @original, 'pending', @graphId, @graphName, @sourceKey, @now, @now)`)
    .run({ ...values, id, environmentId, account: input.accountId, graphId: input.graphId, graphName: input.graphName, sourceKey: input.sourceKey ?? null });
  db.prepare(`DELETE FROM mail_reviews WHERE environment_id = ? AND status IN ('sent', 'rejected') AND id NOT IN
    (SELECT id FROM mail_reviews WHERE environment_id = ? AND status IN ('sent', 'rejected') ORDER BY decided_at DESC LIMIT ?)`).run(environmentId, environmentId, KEPT_DECIDED);
  return fromRow(row(environmentId, id));
}

/** `waiting`: to review, those whose sending failed included; `decided`: sent or discarded, the last ones first. */
export function listReviews(environmentId: string, which: 'waiting' | 'decided'): { reviews: MailReview[]; waiting: number } {
  const db = database();
  const reviews = (which === 'waiting'
    ? db.prepare("SELECT * FROM mail_reviews WHERE environment_id = ? AND status IN ('pending', 'failed', 'sending') ORDER BY created_at DESC")
    : db.prepare("SELECT * FROM mail_reviews WHERE environment_id = ? AND status IN ('sent', 'rejected') ORDER BY decided_at DESC LIMIT 200")
  ).all(environmentId) as Row[];
  return { reviews: reviews.map(fromRow), waiting: countReviews(environmentId) };
}
export const countReviews = (environmentId: string): number =>
  (database().prepare("SELECT count(*) AS count FROM mail_reviews WHERE environment_id = ? AND status IN ('pending', 'failed')").get(environmentId) as { count: number }).count;

const undecided = (found: Row) => {
  if (found.status !== 'pending' && found.status !== 'failed') {
    throw new MailError(found.status === 'sending' ? 'This message is being sent.' : `This message was already ${found.status === 'sent' ? 'sent' : 'discarded'}${found.decided_by ? ` by ${found.decided_by}` : ''}.`, 409);
  }
};

export function updateReview(environmentId: string, id: string, body: unknown): MailReview {
  const found = row(environmentId, id);
  undecided(found);
  const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const before = fromRow(found);
  const value = <T>(key: string, previous: T) => (input[key] === undefined ? previous : input[key]) as T;
  const text = value('text', before.text);
  if (typeof text !== 'string') throw new MailError('Invalid text.');
  const next = outgoing({ to: value('to', before.to), cc: value('cc', before.cc), bcc: value('bcc', before.bcc), subject: value('subject', before.subject), text }, JSON.parse(found.thread) as Thread);
  const accountId = value('accountId', before.accountId);
  if (accountId !== before.accountId) mailAccountTarget(environmentId, String(accountId));
  const changed = database().prepare("UPDATE mail_reviews SET account_id = ?, recipients = ?, subject = ?, body = ?, updated_at = ? WHERE id = ? AND status IN ('pending', 'failed')")
    .run(String(accountId), JSON.stringify({ to: next.to, cc: next.cc, bcc: next.bcc }), next.subject, text, new Date().toISOString(), id).changes;
  if (!changed) undecided(row(environmentId, id));
  return fromRow(row(environmentId, id));
}

export async function sendReview(environmentId: string, id: string, username: string): Promise<{ review: MailReview; result: SendResult }> {
  const found = row(environmentId, id);
  undecided(found);
  const draft = fromRow(found);
  const target = mailAccountTarget(environmentId, draft.accountId);
  const thread = JSON.parse(found.thread) as Thread;
  // The message answered is in the account that received it: from another one, there is nothing to flag there.
  const message = outgoing(draft, thread.accountId && thread.accountId !== draft.accountId ? { ...thread, original: undefined } : thread);
  const now = () => new Date().toISOString();
  // Claimed first: two people pressing Send at once send one message.
  if (!database().prepare("UPDATE mail_reviews SET status = 'sending', error = NULL, updated_at = ? WHERE id = ? AND status IN ('pending', 'failed')").run(now(), id).changes) undecided(row(environmentId, id));
  try {
    const result = await sendMessage(target, message);
    database().prepare("UPDATE mail_reviews SET status = 'sent', decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ?").run(username, now(), now(), id);
    return { review: fromRow(row(environmentId, id)), result };
  } catch (error) {
    database().prepare("UPDATE mail_reviews SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").run(error instanceof Error ? error.message : 'Sending failed.', now(), id);
    throw error;
  }
}

export function rejectReview(environmentId: string, id: string, username: string): MailReview {
  undecided(row(environmentId, id));
  const now = new Date().toISOString();
  if (!database().prepare("UPDATE mail_reviews SET status = 'rejected', decided_by = ?, decided_at = ?, updated_at = ? WHERE id = ? AND status IN ('pending', 'failed')").run(username, now, now, id).changes) undecided(row(environmentId, id));
  return fromRow(row(environmentId, id));
}
/** A discarded message goes back to the ones to review. */
export function restoreReview(environmentId: string, id: string): MailReview {
  if (!database().prepare("UPDATE mail_reviews SET status = 'pending', decided_by = NULL, decided_at = NULL, updated_at = ? WHERE id = ? AND environment_id = ? AND status = 'rejected'").run(new Date().toISOString(), id, environmentId).changes) throw new MailError('Only a discarded message can be restored.', 409);
  return fromRow(row(environmentId, id));
}
