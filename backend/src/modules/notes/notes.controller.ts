import type { Request, Response } from 'express';
import { environmentIdOf } from '../../middleware/environment';
import { displayNameOf } from '../accounts/profiles.service';
import { fileRoles, incomingShare, incomingShares, originOf, roleAllows, type FileRole } from '../shares/shares.service';
import * as service from './notes.service';

function owner(req: Request): string {
  if (!req.user) throw new service.NoteError('Authentication required.', 401);
  return req.user.username;
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new service.NoteError('A JSON object is required.');
  return value as Record<string, unknown>;
}
function folderName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > service.MAX_FOLDER_NAME) {
    throw new service.NoteError(`Folder name: non-empty text is required (maximum ${service.MAX_FOLDER_NAME} characters).`);
  }
  return value.trim();
}
/** Only the fields present are changed; `folderId: null` takes a note out of its folder. */
function noteInput(body: unknown): service.NoteUpdate & { kind?: service.NoteKind } {
  const value = object(body);
  const input: service.NoteUpdate & { kind?: service.NoteKind } = {};
  if (value.kind !== undefined) {
    if (!service.NOTE_KINDS.includes(value.kind as service.NoteKind)) throw new service.NoteError('Invalid note type.');
    input.kind = value.kind as service.NoteKind;
  }
  if (value.body !== undefined) {
    // The maximum length depends on the kind of note: the service checks it.
    if (typeof value.body !== 'string') throw new service.NoteError('Note: text is required.');
    input.body = value.body;
  }
  if (value.folderId !== undefined) {
    if (value.folderId !== null && (typeof value.folderId !== 'string' || !value.folderId)) throw new service.NoteError('Invalid folder.');
    input.folderId = value.folderId;
  }
  if (value.pinned !== undefined) {
    if (typeof value.pinned !== 'boolean') throw new service.NoteError('Pinned: a boolean is required.');
    input.pinned = value.pinned;
  }
  if (value.expectedUpdatedAt !== undefined) {
    if (typeof value.expectedUpdatedAt !== 'string') throw new service.NoteError('Invalid note version.');
    input.expectedUpdatedAt = value.expectedUpdatedAt;
  }
  return input;
}

type Roles = ReturnType<typeof fileRoles>;
const rolesOf = (req: Request): Roles => fileRoles('note', { environment: req.environment!, username: owner(req) });

/** A note as the reader sees it: folders and pins are those of its owner, who is only named to the others. */
function shown(note: service.Note, access: FileRole, noteOwner: string, roles: Roles) {
  const sharing = { access, shared: roles.isShared(note.id), ownerName: access === 'owner' ? null : displayNameOf(noteOwner), from: null };
  return access === 'owner' ? { ...note, ...sharing } : { ...note, folderId: null, pinned: false, ...sharing };
}

/** A note of another environment, shown in this one with the role it was given: nobody owns it here. */
function shownOutside(req: Request, note: service.Note, access: FileRole, noteOwner: string, environmentId: string) {
  return { ...note, folderId: null, pinned: false, access, shared: true, ownerName: displayNameOf(noteOwner),
    from: originOf({ kind: 'note', id: note.id, environmentId, owner: noteOwner }, owner(req)) };
}

/** The note of a request, once checked that its reader may do this; `noteOwner` is who the service knows it by. */
function opened(req: Request, needed: FileRole): { noteOwner: string; access: FileRole; environmentId: string; show: (note: service.Note) => object } {
  const share = incomingShare('note', req.params.id, environmentIdOf(req));
  const environmentId = share?.environmentId ?? environmentIdOf(req);
  const noteOwner = service.ownerOfNote(environmentId, req.params.id);
  const roles = rolesOf(req);
  const access = share?.role ?? roles.roleOf(req.params.id, noteOwner);
  if (!access) throw new service.NoteError('Note not found.', 404);
  if (!roleAllows(access, needed)) throw new service.NoteError(needed === 'owner' ? 'Only the owner can do this.' : 'This document was shared with you to read only.', 403);
  return { noteOwner, access, environmentId, show: (note) => share ? shownOutside(req, note, access, noteOwner, environmentId) : shown(note, access, noteOwner, roles) };
}

export function list(req: Request, res: Response): void {
  const environmentId = environmentIdOf(req);
  const me = owner(req);
  const roles = rolesOf(req);
  const own = service.listNotes(environmentId, me).map((note) => shown(note, 'owner', me, roles));
  const others = service.notesOfOthers(environmentId, me, roles.sharedIds()).flatMap(({ owner: noteOwner, ...note }) => {
    const access = roles.roleOf(note.id, noteOwner);
    return access ? [shown(note, access, noteOwner, roles)] : [];
  });
  const outside = incomingShares('note', environmentId).flatMap((share) => {
    const noteOwner = service.ownerOfNote(share.environmentId, share.fileId);
    return [shownOutside(req, service.getNote(share.environmentId, noteOwner, share.fileId), share.role, noteOwner, share.environmentId)];
  });
  res.json({ success: true, data: { notes: [...own, ...others, ...outside], folders: service.listFolders(environmentId, me) } });
}
export function get(req: Request, res: Response): void {
  const { noteOwner, environmentId, show } = opened(req, 'viewer');
  res.json({ success: true, data: show(service.getNote(environmentId, noteOwner, req.params.id)) });
}
export function create(req: Request, res: Response): void {
  const { expectedUpdatedAt: _ignored, ...input } = noteInput(req.body ?? {});
  void _ignored;
  res.status(201).json({ success: true, data: shown(service.createNote(environmentIdOf(req), owner(req), input), 'owner', owner(req), rolesOf(req)) });
}
export function update(req: Request, res: Response): void {
  const { kind, ...changes } = noteInput(req.body);
  if (kind !== undefined) throw new service.NoteError('The type of a note cannot be changed.');
  const { noteOwner, access, environmentId, show } = opened(req, 'editor');
  if (access !== 'owner' && (changes.folderId !== undefined || changes.pinned !== undefined)) throw new service.NoteError('Only the owner can pin or move this document.', 403);
  res.json({ success: true, data: show(service.updateNote(environmentId, noteOwner, req.params.id, changes, owner(req))) });
}
export function remove(req: Request, res: Response): void {
  service.deleteNote(environmentIdOf(req), opened(req, 'owner').noteOwner, req.params.id);
  res.json({ success: true });
}
export function createFolder(req: Request, res: Response): void {
  res.status(201).json({ success: true, data: service.createFolder(environmentIdOf(req), owner(req), folderName(object(req.body).name)) });
}
export function renameFolder(req: Request, res: Response): void {
  res.json({ success: true, data: service.renameFolder(environmentIdOf(req), owner(req), req.params.folderId, folderName(object(req.body).name)) });
}
export function removeFolder(req: Request, res: Response): void {
  const keepNotes = req.query.keepNotes === 'true';
  res.json({ success: true, data: service.deleteFolder(environmentIdOf(req), owner(req), req.params.folderId, keepNotes) });
}
