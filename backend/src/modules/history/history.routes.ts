import { Router } from 'express';
import { asyncHandler } from '../../middleware/asyncHandler';
import { allowsRequest, environmentIdOf, refuseApp } from '../../middleware/environment';
import { getMembersInApp } from '../environments/environments.service';
import { actor } from '../environments/environments.controller';
import { getGraph } from '../graphs/graphs.store';
import { assertExists } from '../interfaces/interfaces.service';
import { ownerOfNote } from '../notes/notes.service';
import { fileRoles, incomingShare, ShareError, SHARE_KINDS } from '../shares/shares.service';
import { listEvents, type HistoryEvent, type HistoryKind } from './history.service';

/** GET /api/history/:kind/:id: what happened to a file, for whoever may open it. */
const APPS: Record<HistoryKind, string> = { graph: SHARE_KINDS.graph.app, note: SHARE_KINDS.note.app, table: 'table' };
const isKind = (value: string): value is HistoryKind => Object.prototype.hasOwnProperty.call(APPS, value);
const ownerOf = (kind: 'graph' | 'note', environmentId: string, id: string): string => kind === 'graph' ? getGraph(environmentId, id).created_by : ownerOfNote(environmentId, id);

const router = Router();
router.get('/:kind/:id', asyncHandler((req, res) => {
  const { kind, id } = req.params;
  if (!isKind(kind)) throw new ShareError('Unknown kind of file.', 404);
  if (!allowsRequest(req, APPS[kind])) { refuseApp(req, res, APPS[kind]); return; }
  const environmentId = environmentIdOf(req);
  const send = (events: HistoryEvent[]) => { res.json({ success: true, data: events }); };
  if (kind === 'table') {
    // Table files belong to the whole environment.
    assertExists(environmentId, id);
    send(listEvents({ kind, id, environmentId }, { sharing: 'all' }));
    return;
  }
  const incoming = incomingShare(kind, id, environmentId);
  if (incoming) {
    // From another environment: its owner is known here, and the people who are here too; the others are not named.
    const owner = ownerOf(kind, incoming.environmentId, id).toLowerCase();
    const here = new Set(getMembersInApp(environmentId, APPS[kind]).map((member) => member.username.toLowerCase()));
    send(listEvents({ kind, id, environmentId: incoming.environmentId }, { sharing: 'none', knows: (name) => name.toLowerCase() === owner || here.has(name.toLowerCase()) }));
    return;
  }
  const role = fileRoles(kind, { environment: req.environment!, username: actor(req).username }).roleOf(id, ownerOf(kind, environmentId, id));
  if (!role) throw new ShareError('File not found.', 404);
  send(listEvents({ kind, id, environmentId }, { sharing: role === 'owner' ? 'all' : 'inside' }));
}));

export { router as historyRouter };
