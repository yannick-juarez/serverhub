import { Router } from 'express';
import { asyncHandler } from '../../middleware/asyncHandler';
import * as controller from './desktop.controller';

const router = Router();
router.get('/', asyncHandler(controller.list));
router.post('/', asyncHandler(controller.create));
router.put('/:id', asyncHandler(controller.update));
router.delete('/:id', asyncHandler(controller.remove));
export { router as desktopRouter };
