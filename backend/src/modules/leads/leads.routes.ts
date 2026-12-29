import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { asyncHandler } from '../../middleware/asyncHandler';
import { requireAdmin, requireAuth } from '../../middleware/auth';
import { createLead, createLeadAccount, deleteLead, listLeads, setLeadHandled } from './leads.service';

const router = Router();

// The only public route: the forms of the landing page.
router.post('/', rateLimit({ windowMs: 60 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false }), asyncHandler(async (req, res) => {
  // A field people never see: only robots fill it. They get the same answer, and nothing is kept.
  if (!req.body?.website) await createLead(req.body);
  res.status(201).json({ success: true });
}));

router.use(requireAuth, requireAdmin);
router.get('/', asyncHandler((_req, res) => { res.json({ success: true, data: listLeads() }); }));
router.post('/:id/account', asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await createLeadAccount(req.params.id, req.body?.username) });
}));
router.patch('/:id', asyncHandler((req, res) => {
  setLeadHandled(req.params.id, req.body?.handled === true);
  res.json({ success: true });
}));
router.delete('/:id', asyncHandler((req, res) => {
  deleteLead(req.params.id);
  res.json({ success: true });
}));

export { router as leadsRouter };
