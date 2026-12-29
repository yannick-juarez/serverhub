import { Router } from 'express';
import {
  handleCreateDbConnection,
  handleDeleteDbConnection,
  handleListConnections,
  handleUpdateDbConnection,
  handleTestDbConnection,
  handleListLocalFolders,
  handleCreateLocalFolder,
  handleUpdateLocalFolder,
  handleDeleteLocalFolder,
  handleTestLocalFolder,
} from './connections.controller';
import { requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/asyncHandler';
import { canSet, requireEnvironment } from '../../middleware/environment';
import { shopifyConnectionsRouter } from './shopify.routes';
import { prestashopConnectionsRouter } from './prestashop.routes';
import { apiConnectionsRouter } from './api.routes';
import { fileSourcesRouter } from './file-sources.routes';
import { mailConnectionsRouter } from '../mail/mail.routes';

const router = Router();

// Shopify stores (own auth, own table); mounted before the generic guards so it applies its own.
router.use('/shopify', shopifyConnectionsRouter);
router.use('/prestashop', prestashopConnectionsRouter);
router.use('/mail', mailConnectionsRouter);
router.use('/api', apiConnectionsRouter);
router.use('/files', fileSourcesRouter);
router.use(requireAuth);
router.use(requireEnvironment);
// Sources is part of Settings (always available), so connections are no longer gated by an environment app.

const manage: import('express').RequestHandler = (req, res, next) => {
  if (!canSet(req, 'sources')) {
    res.status(403).json({ success: false, error: 'You are not allowed to manage the sources of this environment.' });
    return;
  }
  next();
};

router.get('/', asyncHandler(handleListConnections));
router.post('/db/test', manage, asyncHandler(handleTestDbConnection));
router.post('/db/:dbId/test', manage, asyncHandler(handleTestDbConnection));
router.post('/db', manage, asyncHandler(handleCreateDbConnection));
router.patch('/db/:dbId', manage, asyncHandler(handleUpdateDbConnection));
router.delete('/db/:dbId', manage, asyncHandler(handleDeleteDbConnection));

// Folders of the server registered by a platform administrator, e.g. for Graph pipelines.
router.get('/local', asyncHandler(handleListLocalFolders));
router.post('/local/test', manage, asyncHandler(handleTestLocalFolder));
router.post('/local/:folderId/test', manage, asyncHandler(handleTestLocalFolder));
router.post('/local', manage, asyncHandler(handleCreateLocalFolder));
router.patch('/local/:folderId', manage, asyncHandler(handleUpdateLocalFolder));
router.delete('/local/:folderId', manage, asyncHandler(handleDeleteLocalFolder));

export { router as connectionsRouter };
