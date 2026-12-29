import { apiRequest } from './http';
import type { FileOrigin, FileRole } from './shares';

/**
 * `document`: rich text on paper pages, stored as JSON. `text`: Markdown-like text.
 * `diagram`: blocks and links drawn on a canvas, stored as JSON.
 */
export type NoteKind = 'text' | 'diagram' | 'document';
export interface Note {
  id: string;
  kind: NoteKind;
  folderId: string | null;
  /** Text notes: Markdown-like text whose first line is the title. Diagrams and documents: JSON (see apps/notes/diagram/model and apps/notes/document/model). */
  body: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
  /** What the signed-in user may do with it. Folders and pins only exist for the owner. */
  access: FileRole;
  /** Someone else than its owner can open it. */
  shared: boolean;
  /** Set for a note of someone else. */
  ownerName: string | null;
  /** Set for a note of another environment, shown in this one. */
  from: FileOrigin | null;
}
export interface NoteFolder {
  id: string;
  name: string;
  createdAt: string;
}
export type NoteChanges = { body?: string; folderId?: string | null; pinned?: boolean };

export const listNotes = (): Promise<{ notes: Note[]; folders: NoteFolder[] }> => apiRequest('/notes');
export const fetchNote = (id: string): Promise<Note> => apiRequest(`/notes/${encodeURIComponent(id)}`);
export const createNote = (input: NoteChanges & { kind?: NoteKind } = {}): Promise<Note> => apiRequest('/notes', { method: 'POST', body: input });
/** With `expectedUpdatedAt`, the server refuses (409) a note changed elsewhere instead of overwriting it. */
export const updateNote = (id: string, changes: NoteChanges, expectedUpdatedAt?: string): Promise<Note> =>
  apiRequest(`/notes/${encodeURIComponent(id)}`, { method: 'PATCH', body: { ...changes, ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}) } });
export const deleteNote = (id: string): Promise<void> => apiRequest(`/notes/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const createNoteFolder = (name: string): Promise<NoteFolder> => apiRequest('/notes/folders', { method: 'POST', body: { name } });
export const renameNoteFolder = (id: string, name: string): Promise<NoteFolder> =>
  apiRequest(`/notes/folders/${encodeURIComponent(id)}`, { method: 'PATCH', body: { name } });
export const deleteNoteFolder = (id: string, keepNotes: boolean): Promise<{ deletedNotes: number; movedNotes: number }> =>
  apiRequest(`/notes/folders/${encodeURIComponent(id)}${keepNotes ? '?keepNotes=true' : ''}`, { method: 'DELETE' });
