import type Database from 'better-sqlite3';
import { listProfiles } from '../accounts/profiles.service';
import { getPrimaryEnvironmentId } from '../environments/environments.service';
import type { Graph } from '../graphs/graphs.store';
import type { ShareKind } from '../shares/shares.service';
import { getDb } from '../storage/db';
import { newId } from '../storage/ids';
import { publicGraph, type RemovedSetting } from './publications.sanitize';

/**
 * Files offered to every user of the platform, whatever their environment: the community side of the template gallery.
 * Unlike sharing, nobody opens the file itself. What is published is a copy, made when its owner publishes or updates it,
 * and whoever uses it gets a file of their own. Templates by Polarstar are part of the app (frontend, apps/graph/model).
 */
export const PUBLICATION_CATEGORIES = ['commerce', 'contacts', 'mail', 'planning', 'tasks', 'files', 'data'] as const;
export type PublicationCategory = (typeof PUBLICATION_CATEGORIES)[number];
const LIMITS = { title: 100, description: 600 } as const;
const MAX_LISTED = 500;

/** What a card shows of the file: the kinds of its nodes from left to right, or the type of document. */
export type Outline = { nodes?: string[]; noteKind?: string };
export type Publication = {
  id: string; kind: ShareKind; title: string; description: string; category: PublicationCategory | null; outline: Outline;
  publisher: { displayName: string; avatarUrl: string | null };
  /** Published by the reader. */
  mine: boolean;
  /** By the reader: their own, or any for an administrator of the platform. */
  removable: boolean;
  publishedAt: string; updatedAt: string;
  /** How many times someone else made a file from it. */
  uses: number;
};
/** A file ready to be copied out of its environment. */
export type PublicCopy = { body: string; outline: Outline; removed: RemovedSetting[]; empty: boolean; /** Offered the first time it is published. */ suggested: { description: string; category: PublicationCategory | null } };
export type PublicationState = Pick<PublicCopy, 'removed' | 'empty' | 'suggested'> & { publication: Publication | null; /** The file changed since it was published. */ outdated: boolean };
export type Reader = { username: string; is_admin: boolean };
export type PublicationInput = { title: string; description: string; category: PublicationCategory | null };
type FileRef = { kind: ShareKind; id: string; environmentId: string };

export class PublicationError extends Error {
  constructor(message: string, public readonly statusCode = 400) { super(message); }
}

let ready: Database.Database | undefined;
function db(): Database.Database {
  const connection = getDb();
  if (ready !== connection) {
    getPrimaryEnvironmentId(); // creates the environments table this refers to
    connection.exec(`
      CREATE TABLE IF NOT EXISTS file_publications (
        id             TEXT PRIMARY KEY,
        kind           TEXT NOT NULL,
        file_id        TEXT NOT NULL,
        environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
        title          TEXT NOT NULL,
        description    TEXT NOT NULL,
        category       TEXT,
        body           TEXT NOT NULL,
        outline        TEXT NOT NULL,
        -- The name is kept for accounts deleted since.
        publisher_id   TEXT,
        publisher_name TEXT NOT NULL,
        published_at   TEXT NOT NULL,
        updated_at     TEXT NOT NULL,
        uses           INTEGER NOT NULL DEFAULT 0,
        UNIQUE (kind, file_id)
      );
    `);
    ready = connection;
  }
  return connection;
}

type Row = {
  id: string; kind: ShareKind; title: string; description: string; category: PublicationCategory | null; outline: string;
  publisher_id: string | null; publisher_name: string; published_at: string; updated_at: string; uses: number;
};
const COLUMNS = 'id, kind, title, description, category, outline, publisher_id, publisher_name, published_at, updated_at, uses';

function toPublications(rows: Row[], { username, is_admin }: Reader): Publication[] {
  const profiles = rows.length ? new Map(listProfiles().map((profile) => [profile.userId, profile])) : new Map<string, never>();
  const me = userIdOf(username);
  return rows.map((row) => {
    const mine = me !== null && row.publisher_id === me;
    const profile = row.publisher_id ? profiles.get(row.publisher_id) : undefined;
    return {
      id: row.id, kind: row.kind, title: row.title, description: row.description, category: row.category, outline: JSON.parse(row.outline) as Outline,
      publisher: { displayName: profile?.displayName ?? row.publisher_name, avatarUrl: profile?.avatarUrl ?? null },
      mine, removable: mine || is_admin, publishedAt: row.published_at, updatedAt: row.updated_at, uses: row.uses,
    };
  });
}
const userIdOf = (username: string): string | null =>
  (db().prepare('SELECT user_id FROM users WHERE username = ? COLLATE NOCASE').get(username.trim()) as { user_id: string } | undefined)?.user_id ?? null;

// ── Copies ───────────────────────────────────────────────────────────────────

const OUTPUT_CATEGORIES: Record<string, PublicationCategory> = { contacts: 'contacts', events: 'planning', tasks: 'tasks', orders: 'commerce', mail: 'mail', files: 'files' };
function categoryOf(nodes: string[]): PublicationCategory {
  const output = nodes.find((kind) => kind.startsWith('output.'));
  return output ? OUTPUT_CATEGORIES[output.slice(7)] ?? 'data' : nodes.some((kind) => kind.startsWith('tasks.on-')) ? 'tasks' : 'data';
}

export function copyOfGraph(source: Pick<Graph, 'document' | 'description'>): PublicCopy {
  const { document, removed } = publicGraph(source.document);
  const nodes = [...document.nodes].sort((a, b) => a.x - b.x || a.y - b.y).map((node) => node.kind);
  return { body: JSON.stringify(document), outline: { nodes }, removed, empty: !nodes.length,
    suggested: { description: source.description.slice(0, LIMITS.description), category: categoryOf(nodes) } };
}
export const copyOfNote = (note: { kind: string; body: string }): PublicCopy =>
  ({ body: note.body, outline: { noteKind: note.kind }, removed: [], empty: !note.body.trim(), suggested: { description: '', category: null } });

// ── One file, for whoever owns it ────────────────────────────────────────────

const rowOf = (file: FileRef): (Row & { body: string }) | undefined =>
  db().prepare(`SELECT ${COLUMNS}, body FROM file_publications WHERE kind = ? AND file_id = ?`).get(file.kind, file.id) as (Row & { body: string }) | undefined;

export function describePublication(file: FileRef, copy: PublicCopy, reader: Reader): PublicationState {
  const row = rowOf(file);
  return { publication: row ? toPublications([row], reader)[0] : null, outdated: !!row && row.body !== copy.body, removed: copy.removed, empty: copy.empty, suggested: copy.suggested };
}

export function parsePublication(kind: ShareKind, value: unknown): PublicationInput {
  const input = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const text = (field: keyof typeof LIMITS, name: string): string => {
    const raw = input[field];
    if (typeof raw !== 'string' || !raw.trim()) throw new PublicationError(`${name}: required.`);
    if (raw.trim().length > LIMITS[field]) throw new PublicationError(`${name}: at most ${LIMITS[field]} characters.`);
    return raw.trim();
  };
  const category = PUBLICATION_CATEGORIES.find((item) => item === input.category) ?? null;
  if (kind === 'graph' && !category) throw new PublicationError('Choose a category.');
  return { title: text('title', 'Title'), description: text('description', 'Description'), category: kind === 'graph' ? category : null };
}

/** Publishes the file, or replaces what was published of it by its current version. */
export function publish(file: FileRef, copy: PublicCopy, input: PublicationInput, username: string): void {
  if (copy.empty) throw new PublicationError('This file is empty: there is nothing to publish.', 409);
  const now = new Date().toISOString();
  // Whoever published it first stays its publisher: an administrator who corrects a text does not sign it.
  db().prepare(`INSERT INTO file_publications (id, kind, file_id, environment_id, title, description, category, body, outline, publisher_id, publisher_name, published_at, updated_at)
    VALUES (@id, @kind, @fileId, @environmentId, @title, @description, @category, @body, @outline, @publisherId, @username, @now, @now)
    ON CONFLICT (kind, file_id) DO UPDATE SET title = excluded.title, description = excluded.description, category = excluded.category,
      body = excluded.body, outline = excluded.outline, updated_at = excluded.updated_at`)
    .run({ id: newId(), kind: file.kind, fileId: file.id, environmentId: file.environmentId, ...input, body: copy.body, outline: JSON.stringify(copy.outline), publisherId: userIdOf(username), username, now });
}

/** Also called when the file is deleted. Copies made from it stay with the people who made them. */
export const forgetPublication = (kind: ShareKind, fileId: string): boolean =>
  db().prepare('DELETE FROM file_publications WHERE kind = ? AND file_id = ?').run(kind, fileId).changes > 0;

// ── The gallery, for everyone ────────────────────────────────────────────────

export const listPublications = (kind: ShareKind, reader: Reader): Publication[] =>
  toPublications(db().prepare(`SELECT ${COLUMNS} FROM file_publications WHERE kind = ? ORDER BY uses DESC, published_at DESC, id LIMIT ${MAX_LISTED}`).all(kind) as Row[], reader);

type Stored = { id: string; kind: ShareKind; file_id: string; environment_id: string; publisher_id: string | null; body: string; outline: string };
export function requirePublication(id: string): Stored {
  const row = db().prepare('SELECT id, kind, file_id, environment_id, publisher_id, body, outline FROM file_publications WHERE id = ?').get(id) as Stored | undefined;
  if (!row) throw new PublicationError('This template is no longer published.', 404);
  return row;
}

/** What to make a file from. The publisher trying their own does not count. */
export function takePublication(stored: Stored, username: string): { body: string; outline: Outline } {
  if (!stored.publisher_id || stored.publisher_id !== userIdOf(username)) db().prepare('UPDATE file_publications SET uses = uses + 1 WHERE id = ?').run(stored.id);
  return { body: stored.body, outline: JSON.parse(stored.outline) as Outline };
}

/** Its publisher withdraws it from the gallery; administrators of the platform may remove any. */
export function withdraw(stored: Stored, reader: Reader): void {
  if (!reader.is_admin && (!stored.publisher_id || stored.publisher_id !== userIdOf(reader.username))) throw new PublicationError('Only the person who published it can remove it.', 403);
  forgetPublication(stored.kind, stored.file_id);
}
