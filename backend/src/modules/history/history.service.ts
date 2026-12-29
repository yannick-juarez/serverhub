import type Database from 'better-sqlite3';
import { listProfiles } from '../accounts/profiles.service';
import { getPrimaryEnvironmentId } from '../environments/environments.service';
import { getDb } from '../storage/db';

/**
 * What happened to a file (a graph, a document of Notepad, a table file) and who did it, without what changed in it:
 * nothing can be restored from here. Editors save by themselves every second, so what one person does in a row is one event.
 */
export type HistoryKind = 'graph' | 'note' | 'table';
export type HistoryAction = 'created' | 'edited' | 'renamed' | 'ran' | 'shared' | 'unshared' | 'access' | 'owner' | 'published' | 'unpublished';
export type HistoryDetail = {
  /** Renamed. */
  from?: string; to?: string;
  /** Shared or unshared: with whom, under the name they had. */
  targetType?: 'user' | 'group' | 'email' | 'environment'; targetId?: string; target?: string; role?: string;
  /** What everyone in the environment may do from then on. */
  access?: string;
};
export type HistoryFile = { kind: HistoryKind; id: string; environmentId: string };
export type HistoryEvent = {
  id: number; action: HistoryAction; detail: HistoryDetail;
  /** First and last time, for work done in a row; the same otherwise. */
  since: string; at: string;
  /** null: someone the reader is not told about. */
  actor: { id: string; displayName: string; username: string; avatarUrl: string | null } | null;
};

const SHARING: readonly HistoryAction[] = ['shared', 'unshared', 'access', 'owner'];
const MINUTE = 60_000;
/** How long after the last one the same thing done by the same person is still the same event. */
const MERGED: Partial<Record<HistoryAction, number>> = { edited: 30 * MINUTE, renamed: 10 * MINUTE, ran: 30 * MINUTE, shared: 10 * MINUTE, access: 10 * MINUTE, published: 10 * MINUTE };
/** A long life is cut to its latest events; the creation always stays. */
const MAX_EVENTS = 500;

type Row = { id: number; action: HistoryAction; detail: string; since: string; at: string; actor_id: string | null; actor_name: string };

let ready: Database.Database | undefined;
function db(): Database.Database {
  const connection = getDb();
  if (ready !== connection) {
    getPrimaryEnvironmentId(); // creates the environments table this refers to
    const exists = (name: string) => connection.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
    if (!exists('file_events')) {
      connection.transaction(() => {
        connection.exec(`
          CREATE TABLE file_events (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            kind           TEXT NOT NULL,
            file_id        TEXT NOT NULL,
            environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
            action         TEXT NOT NULL,
            detail         TEXT NOT NULL DEFAULT '{}',
            -- The name is kept for accounts deleted since.
            actor_id       TEXT,
            actor_name     TEXT NOT NULL,
            since          TEXT NOT NULL,
            at             TEXT NOT NULL
          );
          CREATE INDEX idx_file_events_file ON file_events(kind, file_id, at);
        `);
        // Files made before the history existed: who created them and when is all that is known.
        for (const [kind, table, owner] of [['graph', 'graphs', 'created_by'], ['note', 'notes', 'owner']] as const) {
          if (exists(table)) connection.exec(`INSERT INTO file_events (kind, file_id, environment_id, action, actor_id, actor_name, since, at)
            SELECT '${kind}', f.id, f.environment_id, 'created', (SELECT user_id FROM users WHERE username = f.${owner} COLLATE NOCASE), f.${owner}, f.created_at, f.created_at
            FROM ${table} f WHERE f.environment_id IN (SELECT id FROM environments)`);
        }
      })();
    }
    ready = connection;
  }
  return connection;
}

const userIdOf = (username: string): string | null =>
  (db().prepare('SELECT user_id FROM users WHERE username = ? COLLATE NOCASE').get(username.trim()) as { user_id: string } | undefined)?.user_id ?? null;

function append(file: HistoryFile, username: string, action: HistoryAction, detail: HistoryDetail): void {
  const connection = db();
  // The very first event recorded sets the history up: the file just made is then among those it found.
  if (action === 'created' && connection.prepare("SELECT 1 FROM file_events WHERE kind = ? AND file_id = ? AND action = 'created'").get(file.kind, file.id)) return;
  const now = new Date().toISOString();
  const actorId = userIdOf(username);
  const window = MERGED[action];
  const last = window && connection.prepare(`SELECT * FROM file_events WHERE kind = ? AND file_id = ? AND action = ? AND actor_id IS ? AND actor_name = ? COLLATE NOCASE
    ORDER BY at DESC, id DESC LIMIT 1`).get(file.kind, file.id, action, actorId, username) as Row | undefined;
  if (window && last && Date.now() - Date.parse(last.at) < window) {
    const before = JSON.parse(last.detail) as HistoryDetail;
    // Someone else came in between: the order of who did what matters more than a short list.
    const interrupted = connection.prepare('SELECT 1 FROM file_events WHERE kind = ? AND file_id = ? AND at >= ? AND id <> ? AND actor_id IS NOT ? LIMIT 1')
      .get(file.kind, file.id, last.at, last.id, actorId);
    if (!interrupted && before.targetId === detail.targetId) {
      const next = action === 'renamed' ? { from: before.from, to: detail.to } : detail;
      if (action === 'renamed' && next.from === next.to) connection.prepare('DELETE FROM file_events WHERE id = ?').run(last.id);
      else connection.prepare('UPDATE file_events SET at = ?, detail = ? WHERE id = ?').run(now, JSON.stringify(next), last.id);
      return;
    }
  }
  connection.prepare('INSERT INTO file_events (kind, file_id, environment_id, action, detail, actor_id, actor_name, since, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(file.kind, file.id, file.environmentId, action, JSON.stringify(detail), actorId, username, now, now);
  connection.prepare(`DELETE FROM file_events WHERE kind = @kind AND file_id = @id AND action <> 'created' AND id NOT IN
    (SELECT id FROM file_events WHERE kind = @kind AND file_id = @id ORDER BY at DESC, id DESC LIMIT ${MAX_EVENTS})`).run({ kind: file.kind, id: file.id });
}

/** Notes what someone just did. Never makes what they did fail. */
export function recordEvent(file: HistoryFile, username: string, action: HistoryAction, detail: HistoryDetail = {}): void {
  try { append(file, username, action, detail); } catch (error) { console.error('[history] event not recorded', error); }
}

/** True while someone is still in the first minutes of a file they made: naming it is part of making it. */
export function isBeingCreated(file: HistoryFile, username: string): boolean {
  const created = db().prepare("SELECT actor_id, at FROM file_events WHERE kind = ? AND file_id = ? AND action = 'created'").get(file.kind, file.id) as { actor_id: string | null; at: string } | undefined;
  return !!created && created.actor_id === userIdOf(username) && Date.now() - Date.parse(created.at) < 10 * MINUTE;
}

/** A deleted file leaves nothing behind. */
export function forgetHistory(kind: HistoryKind, id: string): void {
  db().prepare('DELETE FROM file_events WHERE kind = ? AND file_id = ?').run(kind, id);
}

/**
 * The events of a file, latest first. `sharing`: `all` for whoever manages its access, `inside` for the other members
 * (not the addresses invited, nor the other environments), `none` from another environment.
 * `knows`: whether the reader may be told who this is.
 */
export function listEvents(file: HistoryFile, { sharing, knows = () => true }: { sharing: 'all' | 'inside' | 'none'; knows?: (username: string) => boolean }): HistoryEvent[] {
  const profiles = new Map(listProfiles().map((profile) => [profile.userId, profile]));
  const rows = db().prepare('SELECT * FROM file_events WHERE kind = ? AND file_id = ? AND environment_id = ? ORDER BY at DESC, id DESC').all(file.kind, file.id, file.environmentId) as Row[];
  return rows.flatMap((row) => {
    const detail = JSON.parse(row.detail) as HistoryDetail;
    if (SHARING.includes(row.action) && (sharing === 'none' || (sharing === 'inside' && (detail.targetType === 'email' || detail.targetType === 'environment')))) return [];
    const profile = row.actor_id ? profiles.get(row.actor_id) : undefined;
    const username = profile?.username ?? row.actor_name;
    return [{
      id: row.id, action: row.action, detail, since: row.since, at: row.at,
      actor: knows(username) ? { id: row.actor_id ?? username, username, displayName: profile?.displayName ?? username, avatarUrl: profile?.avatarUrl ?? null } : null,
    }];
  });
}
