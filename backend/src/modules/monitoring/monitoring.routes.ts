import { Router } from 'express';
import {
  handleOverview, handleCpuLoad, handleProcesses, handleAll, handleDropCaches, handleHistory, handlePm2, handleDocker, handleOllama,
  handleStorageVolumes, handleStorageTree, handleLargeFiles, handleDeleteFile, handleCleanupList, handleCleanupRun,
  handleDeleteEntries, handleRenameEntry, handleCompressEntries, handleDuplicateEntries, handleIndexCacheSize, handleClearIndexCache,
} from './monitoring.controller';
import { requireAdmin, requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/asyncHandler';

const router = Router();

router.use(requireAuth);

/** GET /api/monitoring/overview – vue d'ensemble système */
router.get('/overview', asyncHandler(handleOverview));

/** GET /api/monitoring/cpu – charge CPU en temps réel */
router.get('/cpu', asyncHandler(handleCpuLoad));

/** GET /api/monitoring/processes – top 50 processus */
router.get('/processes', asyncHandler(handleProcesses));

/** GET /api/monitoring/all – overview + cpu cores + processes in one shot */
router.get('/all', asyncHandler(handleAll));

/** GET /api/monitoring/history?range=1h|6h|24h|7d|30d – averaged samples recorded by the server */
router.get('/history', asyncHandler(handleHistory));

/** GET /api/monitoring/pm2 – PM2 apps when a PM2 daemon runs, { available: false } otherwise */
router.get('/pm2', asyncHandler(handlePm2));

/** GET /api/monitoring/docker – containers when a Docker (or Podman) socket answers, { available: false } otherwise */
router.get('/docker', asyncHandler(handleDocker));

/** GET /api/monitoring/ollama – this server's Ollama (models, loaded models), { available: false } otherwise */
router.get('/ollama', asyncHandler(handleOllama));

/** POST /api/monitoring/drop-caches – safe kernel page-cache wipe, for the whole server: admins only */
router.post('/drop-caches', requireAdmin, asyncHandler(handleDropCaches));

/** Storage analysis reads and deletes across the whole filesystem: admins only. */
router.get('/storage/volumes', requireAdmin, asyncHandler(handleStorageVolumes));
router.get('/storage/tree', requireAdmin, asyncHandler(handleStorageTree));
router.get('/storage/index-cache', requireAdmin, asyncHandler(handleIndexCacheSize));
router.delete('/storage/index-cache', requireAdmin, asyncHandler(handleClearIndexCache));
router.get('/storage/large-files', requireAdmin, asyncHandler(handleLargeFiles));
router.delete('/storage/file', requireAdmin, asyncHandler(handleDeleteFile));
router.delete('/storage/entries', requireAdmin, asyncHandler(handleDeleteEntries));
router.post('/storage/rename', requireAdmin, asyncHandler(handleRenameEntry));
router.post('/storage/compress', requireAdmin, asyncHandler(handleCompressEntries));
router.post('/storage/duplicate', requireAdmin, asyncHandler(handleDuplicateEntries));
router.get('/storage/cleanup', requireAdmin, asyncHandler(handleCleanupList));
router.post('/storage/cleanup/:id', requireAdmin, asyncHandler(handleCleanupRun));

export { router as monitoringRouter };
