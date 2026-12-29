import { Router } from 'express';
import { requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/asyncHandler';
import * as controller from './orders.controller';

const router = Router();
router.use(requireAuth);
router.get('/', asyncHandler(controller.list));
router.post('/', asyncHandler(controller.create));
router.get('/stats', asyncHandler(controller.stats));
router.get('/channels', asyncHandler(controller.channels));
router.get('/customers', asyncHandler(controller.customers));
router.post('/customers/contact', asyncHandler(controller.customerToContact));
router.get('/:id', asyncHandler(controller.get));
router.put('/:id', asyncHandler(controller.update));
router.delete('/:id', asyncHandler(controller.remove));
router.post('/:id/status', asyncHandler(controller.status));
router.post('/:id/notes', asyncHandler(controller.note));
export { router as ordersRouter };
