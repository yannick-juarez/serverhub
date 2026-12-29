import { Router } from 'express';
import { requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/asyncHandler';
import * as controller from './notes.controller';

const router = Router();
router.use(requireAuth);
router.get('/', asyncHandler(controller.list));
router.post('/folders', asyncHandler(controller.createFolder));
router.patch('/folders/:folderId', asyncHandler(controller.renameFolder));
router.delete('/folders/:folderId', asyncHandler(controller.removeFolder));
router.post('/', asyncHandler(controller.create));
router.get('/:id', asyncHandler(controller.get));
router.patch('/:id', asyncHandler(controller.update));
router.delete('/:id', asyncHandler(controller.remove));
export { router as notesRouter };
