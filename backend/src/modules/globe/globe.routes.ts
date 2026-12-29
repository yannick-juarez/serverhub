import { Router } from 'express';
import { asyncHandler } from '../../middleware/asyncHandler';
import * as controller from './globe.controller';

const router = Router();
router.get('/satellites', asyncHandler(controller.satellites));
router.get('/satellites/:id', asyncHandler(controller.tle));
export { router as globeRouter };
