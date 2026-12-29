import { Router } from 'express';
import {
  handleCreateFolder,
  handleCreateSqlRequest,
  handleDeleteFolder,
  handleDeleteSqlRequest,
  handleGetLibrary,
  handleUpdateFolder,
  handleUpdateSqlRequest,
} from './requests.controller';
import { requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/asyncHandler';
import { environmentIdOf } from '../../middleware/environment';
import { readStorage } from '../storage/storage.service';
import { ConnectionError, requireDbConnection } from '../connections/connections.service';

const router = Router();

router.use(requireAuth);
router.use(asyncHandler(async (req, _res, next) => {
  const storage = await readStorage();
  const match = req.path.match(/^\/(folders|sql)\/([^/]+)$/);
  const record = match?.[1] === 'folders'
    ? storage.requests.folders.find((item) => item.request_folder_id === match[2])
    : match ? storage.requests.items.find((item) => item.request_id === match[2]) : undefined;
  if (match && !record) throw new ConnectionError('Saved request not found.', 404);
  const dbId: unknown = record?.db_id ?? req.query.db_id ?? req.body?.db_id;
  if (typeof dbId === 'string' && dbId) {
    await requireDbConnection(dbId, environmentIdOf(req));
    const folderId: unknown = req.body?.request_folder_id;
    if (folderId !== undefined && folderId !== null) {
      const folder = storage.requests.folders.find((item) => item.request_folder_id === folderId && item.db_id === dbId);
      if (!folder) throw new ConnectionError('Request folder not found for this source.', 404);
    }
  }
  next();
}));

router.get('/', asyncHandler(handleGetLibrary));

router.post('/folders', asyncHandler(handleCreateFolder));
router.patch('/folders/:folderId', asyncHandler(handleUpdateFolder));
router.delete('/folders/:folderId', asyncHandler(handleDeleteFolder));

router.post('/sql', asyncHandler(handleCreateSqlRequest));
router.patch('/sql/:requestId', asyncHandler(handleUpdateSqlRequest));
router.delete('/sql/:requestId', asyncHandler(handleDeleteSqlRequest));

export { router as requestsRouter };
