import { Router, type Request, type Response } from 'express';
import { asyncHandler } from '../../middleware/asyncHandler';
import { requestOrigin } from '../../middleware/origin';
import { allowsRequest, environmentIdOf, refuseApp } from '../../middleware/environment';
import { actor } from '../environments/environments.controller';
import { appLevel } from '../environments/permissions';
import { inviteByEmail, pendingInvitation, type SentInvitation } from '../environments/invitations.service';
import { parseSender } from '../environments/invitations.routes';
import { getGraph, setGraphOwner } from '../graphs/graphs.store';
import { recipients } from '../mail/mail.send';
import { ownerOfNote, setNoteOwner } from '../notes/notes.service';
import { recordEvent, type HistoryAction, type HistoryDetail } from '../history/history.service';
import * as service from './shares.service';

/** /api/shares/:kind/:id: who may open a file. */
const FILES: Record<service.ShareKind, { owner: (environmentId: string, id: string) => string; setOwner: (environmentId: string, id: string, username: string) => void }> = {
  graph: { owner: (environmentId, id) => getGraph(environmentId, id).created_by, setOwner: setGraphOwner },
  note: { owner: ownerOfNote, setOwner: setNoteOwner },
};

const router = Router();

const reader = (req: Request): service.ShareReader => ({ environment: req.environment!, username: actor(req).username });
const isKind = (value: string): value is service.ShareKind => Object.prototype.hasOwnProperty.call(service.SHARE_KINDS, value);
function fileOf(req: Request): service.SharedFile {
  const kind = req.params.kind as service.ShareKind;
  const environmentId = environmentIdOf(req);
  return { kind, id: req.params.id, environmentId, owner: FILES[kind].owner(environmentId, req.params.id) };
}
/** The same file seen from an environment it was shared with. */
function incomingOf(req: Request): { file: service.SharedFile; role: service.ShareRole } | null {
  const kind = req.params.kind as service.ShareKind;
  const share = service.incomingShare(kind, req.params.id, environmentIdOf(req));
  if (!share) return null;
  return { role: share.role, file: { kind, id: share.fileId, environmentId: share.environmentId, owner: FILES[kind].owner(share.environmentId, share.fileId) } };
}
const send = (req: Request, res: Response, extra: object = {}): void => {
  res.json({ success: true, data: { ...service.describeSharing(fileOf(req), reader(req)), ...extra } });
};
const record = (req: Request, file: service.SharedFile, action: HistoryAction, detail: HistoryDetail): void =>
  recordEvent({ kind: file.kind, id: file.id, environmentId: file.environmentId }, actor(req).username, action, detail);
const target = (type: service.GrantType, id: string): HistoryDetail => ({ targetType: type, targetId: id, target: service.targetName(type, id) });
/** After a change that may leave the person who made it without access: `null` then. */
function sendIfOpen(req: Request, res: Response): void {
  const file = fileOf(req);
  if (service.fileRoles(file.kind, reader(req)).roleOf(file.id, file.owner)) send(req, res);
  else res.json({ success: true, data: null });
}
function parseRole(value: unknown): service.ShareRole {
  if (value !== 'viewer' && value !== 'editor') throw new service.ShareError('Invalid role (viewer or editor).');
  return value;
}
function parseType(value: unknown): service.GrantType {
  if (value !== 'user' && value !== 'group' && value !== 'email' && value !== 'environment') throw new service.ShareError('Invalid access.');
  return value;
}
function identifier(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 254) throw new service.ShareError('Choose who to share with.');
  return value;
}

/** The app of the file decides first: read-only members look at who has access, without changing it. */
router.use('/:kind/:id', (req, res, next) => {
  const { kind } = req.params as { kind: string };
  if (!isKind(kind)) { next(new service.ShareError('Unknown kind of file.', 404)); return; }
  const { app } = service.SHARE_KINDS[kind];
  // Taking an access back, one's own above all, is open to read-only members too.
  if (allowsRequest(req, app) || (req.method === 'DELETE' && appLevel(req.environment!, app) !== 'none')) next();
  else refuseApp(req, res, app);
});

router.get('/:kind/:id', asyncHandler((req, res) => {
  const incoming = incomingOf(req);
  if (incoming) res.json({ success: true, data: service.describeIncoming(incoming.file, reader(req), incoming.role) });
  else send(req, res);
}));

router.put('/:kind/:id/general', asyncHandler((req, res) => {
  const { access } = (req.body ?? {}) as { access?: unknown };
  const general = access === 'restricted' ? access : parseRole(access);
  service.setGeneralAccess(fileOf(req), reader(req), general);
  record(req, fileOf(req), 'access', { access: general });
  send(req, res);
}));

router.put('/:kind/:id/grants', asyncHandler((req, res) => {
  const { type, principalId, role } = (req.body ?? {}) as Record<string, unknown>;
  const given = { type: parseType(type), id: identifier(principalId), role: parseRole(role) };
  service.setGrant(fileOf(req), reader(req), given.type, given.id, given.role);
  record(req, fileOf(req), 'shared', { ...target(given.type, given.id), role: given.role });
  send(req, res);
}));

router.delete('/:kind/:id/grants/:type/:principalId', asyncHandler((req, res) => {
  const incoming = incomingOf(req);
  if (incoming && req.params.type === 'environment' && req.params.principalId === environmentIdOf(req)) {
    service.refuseIncoming(incoming.file.kind, incoming.file.id, reader(req));
    record(req, incoming.file, 'unshared', target('environment', req.params.principalId));
    res.json({ success: true, data: null });
    return;
  }
  const type = parseType(req.params.type);
  service.removeGrant(fileOf(req), reader(req), type, req.params.principalId);
  record(req, fileOf(req), 'unshared', target(type, req.params.principalId));
  sendIfOpen(req, res);
}));

router.put('/:kind/:id/owner', asyncHandler((req, res) => {
  const file = fileOf(req);
  const userId = identifier((req.body as { userId?: unknown } | undefined)?.userId);
  service.transferOwnership(file, reader(req), userId,
    (username) => FILES[file.kind].setOwner(file.environmentId, file.id, username));
  record(req, file, 'owner', target('user', userId));
  sendIfOpen(req, res);
}));

/** Someone outside the environment: they join it, in its default group, and find the file there. */
router.post('/:kind/:id/invitations', asyncHandler(async (req, res) => {
  const { email: rawEmail, role: rawRole, sender } = (req.body ?? {}) as Record<string, unknown>;
  const role = parseRole(rawRole);
  const emails = recipients(rawEmail, 'address');
  if (emails.length !== 1 || emails[0].length > 254) throw new service.ShareError('One valid address is expected.');
  const [email] = emails;
  const file = fileOf(req);
  service.assertCanInvite(file, reader(req));
  let sent: SentInvitation[] = [];
  const member = service.memberByEmail(file, email);
  if (member) service.setGrant(file, reader(req), 'user', member, role);
  else {
    // An invitation still open keeps its link and its access: the file is only added to it.
    const pending = pendingInvitation(file.environmentId, email);
    if (!pending || pending.expired) {
      sent = await inviteByEmail(actor(req), file.environmentId, [{ email, role: pending?.role ?? 'member', groupId: pending?.groupId ?? null }], requestOrigin(req), parseSender(sender));
    }
    service.promise(file, reader(req), email, role);
  }
  record(req, file, 'shared', { ...(member ? target('user', member) : target('email', email.toLowerCase())), role });
  send(req, res, { sent });
}));

export { router as sharesRouter };
