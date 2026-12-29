import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/asyncHandler';
import { canSet, requireEnvironment } from '../../middleware/environment';
import { ConnectionError } from './connections.service';
import * as api from './api';

const environmentId = (req: Request): string => {
  if (!req.environment) throw new ConnectionError('Environment required.', 400);
  return req.environment.id;
};
const manage = (req: Request, _res: Response, next: () => void): void => {
  if (!canSet(req, 'sources')) throw new ConnectionError('You are not allowed to manage the sources of this environment.', 403);
  next();
};

/** /api/connections/api: REST APIs of the active environment. Members list them (Graph pickers); administrators manage them. */
const router = Router();
router.use(requireAuth, requireEnvironment);
router.get('/', (req, res) => {
  res.json({ success: true, data: api.listApiConnections(environmentId(req)) });
});
router.post('/test', manage, asyncHandler(async (req, res) => {
  res.json({ success: true, data: await api.testApiDraft(environmentId(req), req.body) });
}));
router.post('/', manage, (req, res) => {
  res.status(201).json({ success: true, data: api.createApiConnection(environmentId(req), req.body) });
});
router.patch('/:id', manage, (req, res) => {
  res.json({ success: true, data: api.updateApiConnection(environmentId(req), req.params.id, req.body) });
});
router.delete('/:id', manage, (req, res) => {
  api.deleteApiConnection(environmentId(req), req.params.id);
  res.json({ success: true, message: 'API removed.' });
});
/** With a body: tests those settings without saving them. Without: tests the saved ones and remembers the result. */
router.post('/:id/test', manage, asyncHandler(async (req, res) => {
  const draft = req.body && Object.keys(req.body as object).length > 0;
  res.json({ success: true, data: draft ? await api.testApiDraft(environmentId(req), req.body, req.params.id) : await api.testApiConnection(environmentId(req), req.params.id) });
}));
export { router as apiConnectionsRouter };
