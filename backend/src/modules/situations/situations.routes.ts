import { Router } from 'express';
import { asyncHandler } from '../../middleware/asyncHandler';
import * as controller from './situations.controller';

const router = Router();
router.get('/', asyncHandler(controller.list));
router.post('/categories/:kind', asyncHandler(controller.create));
router.put('/categories/:kind/:id', asyncHandler(controller.update));
router.delete('/categories/:kind/:id', asyncHandler(controller.remove));
export { router as situationsRouter };
