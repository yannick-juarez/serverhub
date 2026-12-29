import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/asyncHandler';
import { canSet, requireEnvironment } from '../../middleware/environment';
import { ConnectionError } from './connections.service';
import * as prestashop from './prestashop';

const environmentId = (req: Request): string => {
  if (!req.environment) throw new ConnectionError('Environment required.', 400);
  return req.environment.id;
};
const manage = (req: Request, _res: Response, next: () => void): void => {
  if (!canSet(req, 'sources')) throw new ConnectionError('You are not allowed to manage the sources of this environment.', 403);
  next();
};

/** /api/connections/prestashop: PrestaShop stores of the active environment. Members list them (Graph pickers); administrators manage them. */
const router = Router();
router.use(requireAuth, requireEnvironment);
router.get('/', (req, res) => {
  res.json({ success: true, data: prestashop.listPrestashopConnections(environmentId(req)) });
});
router.post('/test', manage, asyncHandler(async (req, res) => {
  res.json({ success: true, data: await prestashop.testPrestashopDraft(environmentId(req), req.body) });
}));
/** Reads the shop's database settings from its folder on this server; optionally saves them as a MySQL connection. */
router.post('/detect', manage, asyncHandler(async (req, res) => {
  if (req.user?.is_admin !== true) throw new ConnectionError('Only a platform administrator can read a shop folder of the server.', 403);
  const body = (req.body ?? {}) as Record<string, unknown>;
  res.json({ success: true, data: await prestashop.detectPrestashopSiteRoot(environmentId(req), body) });
}));
router.post('/', manage, asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await prestashop.createPrestashopConnection(environmentId(req), req.body) });
}));
router.patch('/:id', manage, asyncHandler(async (req, res) => {
  res.json({ success: true, data: await prestashop.updatePrestashopConnection(environmentId(req), req.params.id, req.body) });
}));
router.delete('/:id', manage, (req, res) => {
  prestashop.deletePrestashopConnection(environmentId(req), req.params.id);
  res.json({ success: true, message: 'PrestaShop store removed.' });
});
router.post('/:id/test', manage, asyncHandler(async (req, res) => {
  res.json({ success: true, data: await prestashop.testPrestashopConnection(environmentId(req), req.params.id) });
}));
export { router as prestashopConnectionsRouter };
