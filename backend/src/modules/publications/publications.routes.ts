import { Router, type Request, type Response } from 'express';
import { asyncHandler } from '../../middleware/asyncHandler';
import { allowsRequest, refuseApp } from '../../middleware/environment';
import { actor } from '../environments/environments.controller';
import { recordEvent } from '../history/history.service';
import { SHARE_KINDS, type ShareKind } from '../shares/shares.service';
import * as service from './publications.service';

/** /api/publications: what users of the platform published. Publishing a file goes through /api/shares/:kind/:id/publication. */
const router = Router();
const isKind = (value: unknown): value is ShareKind => typeof value === 'string' && Object.prototype.hasOwnProperty.call(SHARE_KINDS, value);

/** The app the files belong to must be open to the reader here. */
function opens(req: Request, res: Response, kind: ShareKind): boolean {
  const { app } = SHARE_KINDS[kind];
  if (allowsRequest(req, app)) return true;
  refuseApp(req, res, app);
  return false;
}

router.get('/', asyncHandler((req, res) => {
  const { kind } = req.query;
  if (!isKind(kind)) throw new service.PublicationError('Unknown kind of file.', 404);
  if (opens(req, res, kind)) res.json({ success: true, data: service.listPublications(kind, actor(req)) });
}));

router.post('/:id/use', asyncHandler((req, res) => {
  const stored = service.requirePublication(req.params.id);
  if (opens(req, res, stored.kind)) res.json({ success: true, data: service.takePublication(stored, actor(req).username) });
}));

router.delete('/:id', asyncHandler((req, res) => {
  const stored = service.requirePublication(req.params.id);
  service.withdraw(stored, actor(req));
  recordEvent({ kind: stored.kind, id: stored.file_id, environmentId: stored.environment_id }, actor(req).username, 'unpublished');
  res.json({ success: true });
}));

export { router as publicationsRouter };
