import { Router } from 'express';
import { asyncHandler } from '../../middleware/asyncHandler';
import * as controller from './feeds.controller';
import { streamFeed } from './feeds.stream';

const router = Router();
router.get('/stream', asyncHandler(streamFeed));
router.get('/', asyncHandler(controller.list));
router.post('/', asyncHandler(controller.create));
router.put('/:id', asyncHandler(controller.update));
router.delete('/:id', asyncHandler(controller.remove));
export { router as feedsRouter };
