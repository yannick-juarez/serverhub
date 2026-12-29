import { newId } from '../storage/ids';
import { getDb } from '../storage/db';
import { forgetHistory, isBeingCreated, recordEvent } from '../history/history.service';
import { forgetPublication } from '../publications/publications.service';
import { forgetShares } from '../shares/shares.service';

/**
 * Personal notes: each user keeps their own notes and folders in every environment they belong to. A note can be shared
 * (modules/shares): the controller then calls these functions as its owner, once the role of the reader is checked.
 * A note is a Markdown-like text whose first line is its title (as in Apple Notes); the client derives the title.
 */
export const MAX_BODY_LENGTH = 200_000;
/** Documents carry their pictures (as data URLs), so they may be much longer than the other notes. */
export const MAX_DOCUMENT_LENGTH = 6_000_000;
export const MAX_FOLDER_NAME = 80;

/**
 * `text`: Markdown-like text. `diagram`: a JSON diagram (blocks and links) drawn on a canvas.
 * `document`: a word-processing document (JSON): a title, a page setup and rich content laid out on paper pages.
 */
export type NoteKind = 'text' | 'diagram' | 'document';
export const NOTE_KINDS: readonly NoteKind[] = ['text', 'diagram', 'document'];
export const maxBodyLength = (kind: NoteKind): number => kind === 'document' ? MAX_DOCUMENT_LENGTH : MAX_BODY_LENGTH;

export interface Note {
  id: string;
  kind: NoteKind;
  folderId: string | null;
  body: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface NoteFolder {
  id: string;
  name: string;
  createdAt: string;
}
export type NoteInput = { kind?: NoteKind; body?: string; folderId?: string | null; pinned?: boolean };
export type NoteUpdate = Omit<NoteInput, 'kind'> & { expectedUpdatedAt?: string };

export class NoteError extends Error {
  constructor(message: string, public readonly statusCode = 400) { super(message); }
}

let initializedDb: ReturnType<typeof getDb> | undefined;
function db(): ReturnType<typeof getDb> {
  const connection = getDb();
  if (connection !== initializedDb) {
    connection.exec(`
      CREATE TABLE IF NOT EXISTS note_folders (
        id TEXT PRIMARY KEY, environment_id TEXT NOT NULL, owner TEXT NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_note_folders_scope ON note_folders(environment_id, owner);
      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY, environment_id TEXT NOT NULL, owner TEXT NOT NULL,
        folder_id TEXT REFERENCES note_folders(id) ON DELETE SET NULL,
        body TEXT NOT NULL DEFAULT '', pinned INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_notes_scope ON notes(environment_id, owner);
    `);
    const columns = connection.prepare('PRAGMA table_info(notes)').all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === 'kind')) connection.exec("ALTER TABLE notes ADD COLUMN kind TEXT NOT NULL DEFAULT 'text'");
    initializedDb = connection;
  }
  return connection;
}

const ownerKey = (owner: string): string => owner.trim().toLowerCase();

type NoteRow = { id: string; kind: NoteKind; folderId: string | null; body: string; pinned: number; createdAt: string; updatedAt: string };
const NOTE = 'id, kind, folder_id AS folderId, body, pinned, created_at AS createdAt, updated_at AS updatedAt';
const fromRow = (row: NoteRow): Note => ({ ...row, pinned: row.pinned === 1 });
const FOLDER = 'id, name, created_at AS createdAt';

// ── Folders ──────────────────────────────────────────────────────────────────

export function listFolders(environmentId: string, owner: string): NoteFolder[] {
  return db().prepare(`SELECT ${FOLDER} FROM note_folders WHERE environment_id = ? AND owner = ? ORDER BY name COLLATE NOCASE, created_at`)
    .all(environmentId, ownerKey(owner)) as NoteFolder[];
}

export function getFolder(environmentId: string, owner: string, id: string): NoteFolder {
  const row = db().prepare(`SELECT ${FOLDER} FROM note_folders WHERE environment_id = ? AND owner = ? AND id = ?`)
    .get(environmentId, ownerKey(owner), id) as NoteFolder | undefined;
  if (!row) throw new NoteError('Folder not found.', 404);
  return row;
}

function assertUniqueName(environmentId: string, owner: string, name: string, exceptId?: string): void {
  const clash = listFolders(environmentId, owner).some((folder) => folder.id !== exceptId && folder.name.toLowerCase() === name.toLowerCase());
  if (clash) throw new NoteError(`A folder named "${name}" already exists.`, 409);
}

export function createFolder(environmentId: string, owner: string, name: string): NoteFolder {
  assertUniqueName(environmentId, owner, name);
  const id = newId();
  db().prepare('INSERT INTO note_folders (id, environment_id, owner, name, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, environmentId, ownerKey(owner), name, new Date().toISOString());
  return getFolder(environmentId, owner, id);
}

export function renameFolder(environmentId: string, owner: string, id: string, name: string): NoteFolder {
  getFolder(environmentId, owner, id);
  assertUniqueName(environmentId, owner, name, id);
  db().prepare('UPDATE note_folders SET name = ? WHERE id = ?').run(name, id);
  return getFolder(environmentId, owner, id);
}

/** Deletes a folder; its notes are deleted with it, or kept outside any folder when `keepNotes` is set. */
export function deleteFolder(environmentId: string, owner: string, id: string, keepNotes: boolean): { deletedNotes: number; movedNotes: number } {
  getFolder(environmentId, owner, id);
  return db().transaction(() => {
    const result = keepNotes
      ? { deletedNotes: 0, movedNotes: db().prepare('UPDATE notes SET folder_id = NULL WHERE folder_id = ?').run(id).changes }
      : { deletedNotes: deleteNotesIn(id), movedNotes: 0 };
    db().prepare('DELETE FROM note_folders WHERE id = ?').run(id);
    return result;
  })();
}

function deleteNotesIn(folderId: string): number {
  const ids = (db().prepare('SELECT id FROM notes WHERE folder_id = ?').all(folderId) as { id: string }[]).map((row) => row.id);
  for (const id of ids) { forgetShares('note', id); forgetPublication('note', id); forgetHistory('note', id); }
  return db().prepare('DELETE FROM notes WHERE folder_id = ?').run(folderId).changes;
}

// ── Notes ────────────────────────────────────────────────────────────────────

export function listNotes(environmentId: string, owner: string): Note[] {
  return (db().prepare(`SELECT ${NOTE} FROM notes WHERE environment_id = ? AND owner = ? ORDER BY pinned DESC, updated_at DESC`)
    .all(environmentId, ownerKey(owner)) as NoteRow[]).map(fromRow);
}

/** The username (lowercase) of whoever owns a note. */
export function ownerOfNote(environmentId: string, id: string): string {
  const row = db().prepare('SELECT owner FROM notes WHERE environment_id = ? AND id = ?').get(environmentId, id) as { owner: string } | undefined;
  if (!row) throw new NoteError('Note not found.', 404);
  return row.owner;
}

/** Hands a note over. Folders and pins are personal: they do not follow it. */
export function setNoteOwner(environmentId: string, id: string, username: string): void {
  db().prepare('UPDATE notes SET owner = ?, folder_id = NULL, pinned = 0 WHERE environment_id = ? AND id = ?').run(ownerKey(username), environmentId, id);
}

/** Notes of other people among these ids, last changed first (no access check). */
export function notesOfOthers(environmentId: string, owner: string, ids: string[]): (Note & { owner: string })[] {
  return (db().prepare(`SELECT owner, ${NOTE} FROM notes WHERE environment_id = ? AND owner <> ? AND id IN (SELECT value FROM json_each(?)) ORDER BY updated_at DESC`)
    .all(environmentId, ownerKey(owner), JSON.stringify(ids)) as (NoteRow & { owner: string })[]).map((row) => ({ ...fromRow(row), owner: row.owner }));
}

export function getNote(environmentId: string, owner: string, id: string): Note {
  const row = db().prepare(`SELECT ${NOTE} FROM notes WHERE environment_id = ? AND owner = ? AND id = ?`)
    .get(environmentId, ownerKey(owner), id) as NoteRow | undefined;
  if (!row) throw new NoteError('Note not found.', 404);
  return fromRow(row);
}

/**
 * Diagrams and documents are stored as JSON. Only their outline is checked here (`nodes` and `edges` lists; a
 * `content` tree): the client owns the details. Each kind has its own maximum length.
 */
function assertBody(kind: NoteKind, body: string): void {
  if (body.length > maxBodyLength(kind)) {
    throw new NoteError(kind === 'document'
      ? 'This document is too large. Remove some pictures or use smaller ones.'
      : `Note: ${maxBodyLength(kind).toLocaleString('en')} characters maximum.`);
  }
  if (kind === 'text') return;
  const name = kind === 'diagram' ? 'Diagram' : 'Document';
  let value: unknown;
  try { value = JSON.parse(body); } catch { throw new NoteError(`${name}: valid JSON is required.`); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new NoteError(`${name}: a JSON object is required.`);
  if (kind === 'diagram') {
    const { nodes, edges } = value as { nodes?: unknown; edges?: unknown };
    if (!Array.isArray(nodes) || !Array.isArray(edges)) throw new NoteError('Diagram: an object with nodes and edges lists is required.');
    return;
  }
  const { content } = value as { content?: { type?: unknown } | null };
  if (!content || typeof content !== 'object' || content.type !== 'doc') throw new NoteError('Document: an object with a content tree is required.');
}

/** A timestamp strictly after `previous`, so two saves within the same millisecond still differ. */
function nextTimestamp(previous?: string): string {
  return new Date(Math.max(Date.now(), previous ? Date.parse(previous) + 1 : 0)).toISOString();
}

/** What a note is called: the first line of a text, the title of the others. Empty until it has one. */
function titleOf(kind: NoteKind, body: string): string {
  if (kind === 'text') return (body.split('\n').map((line) => line.replace(/^[\s#>*+-]+|[*_`~]/g, '').trim()).find(Boolean) ?? '').slice(0, 200);
  try { const { title } = JSON.parse(body) as { title?: unknown }; return typeof title === 'string' ? title.trim().slice(0, 200) : ''; } catch { return ''; }
}
/** The body holds the title: a change of one is told apart from a change of the rest. */
function recordChange(environmentId: string, note: Note, body: string, by: string): void {
  const file = { kind: 'note' as const, id: note.id, environmentId };
  const [from, to] = [titleOf(note.kind, note.body), titleOf(note.kind, body)];
  if (from && to && from !== to && !isBeingCreated(file, by)) recordEvent(file, by, 'renamed', { from, to });
  else recordEvent(file, by, 'edited');
}

export function createNote(environmentId: string, owner: string, input: NoteInput): Note {
  if (input.folderId) getFolder(environmentId, owner, input.folderId);
  const kind = input.kind ?? 'text';
  if (input.body) assertBody(kind, input.body);
  const id = newId();
  const now = nextTimestamp();
  db().prepare(`INSERT INTO notes (id, environment_id, owner, kind, folder_id, body, pinned, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, environmentId, ownerKey(owner), kind, input.folderId ?? null, input.body ?? '', input.pinned ? 1 : 0, now, now);
  recordEvent({ kind: 'note', id, environmentId }, owner, 'created');
  return getNote(environmentId, owner, id);
}

/**
 * Changes a note. With `expectedUpdatedAt`, a note changed meanwhile (another tab or device) is refused with 409
 * rather than silently overwritten. `by`: who changes it, when that is not its owner. Pinning and moving do not count as edits: they keep the note's place by date.
 */
export function updateNote(environmentId: string, owner: string, id: string, input: NoteUpdate, by: string = owner): Note {
  return db().transaction(() => {
    const existing = getNote(environmentId, owner, id);
    if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== existing.updatedAt) {
      throw new NoteError('This note was changed elsewhere. Reload it before saving again.', 409);
    }
    if (input.folderId) getFolder(environmentId, owner, input.folderId);
    if (input.body) assertBody(existing.kind, input.body);
    const edited = input.body !== undefined && input.body !== existing.body;
    db().prepare('UPDATE notes SET body = ?, folder_id = ?, pinned = ?, updated_at = ? WHERE id = ?').run(
      input.body ?? existing.body,
      input.folderId === undefined ? existing.folderId : input.folderId,
      (input.pinned ?? existing.pinned) ? 1 : 0,
      edited ? nextTimestamp(existing.updatedAt) : existing.updatedAt,
      id,
    );
    if (edited) recordChange(environmentId, existing, input.body!, by);
    return getNote(environmentId, owner, id);
  })();
}

export function deleteNote(environmentId: string, owner: string, id: string): void {
  getNote(environmentId, owner, id);
  db().prepare('DELETE FROM notes WHERE id = ?').run(id);
  forgetShares('note', id);
  forgetPublication('note', id);
  forgetHistory('note', id);
}
