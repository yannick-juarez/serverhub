import { requestOrigin } from '../../middleware/origin';
import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/asyncHandler';
import { platformMail } from '../mail/mail.platform';
import { recipients } from '../mail/mail.send';
import { actor, parseGroupId, parseRole } from './environments.controller';
import { EnvironmentError } from './environments.service';
import * as service from './invitations.service';

const MAX_INVITATIONS = 20;

function body(req: Request): Record<string, unknown> {
  return req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body as Record<string, unknown> : {};
}

function parseRequests(value: unknown): service.InvitationRequest[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_INVITATIONS) {
    throw new EnvironmentError(`Between 1 and ${MAX_INVITATIONS} invitations are expected.`);
  }
  const byEmail = new Map<string, service.InvitationRequest>();
  for (const item of value as unknown[]) {
    const { email, role, groupId } = (item ?? {}) as { email?: unknown; role?: unknown; groupId?: unknown };
    const parsed = recipients(email, 'address');
    if (parsed.length !== 1 || parsed[0].length > 254) throw new EnvironmentError('One valid address is expected per invitation.');
    byEmail.set(parsed[0], { email: parsed[0], role: parseRole(role ?? 'member'), groupId: parseGroupId(groupId) });
  }
  return [...byEmail.values()];
}

export function parseSender(value: unknown): service.InvitationSender | null {
  if (value === undefined || value === null) return null;
  const { environmentId, accountId } = value as { environmentId?: unknown; accountId?: unknown };
  if (typeof environmentId !== 'string' || typeof accountId !== 'string') throw new EnvironmentError('Invalid sender.');
  return { environmentId, accountId };
}

// ── /api/environments/:environmentId/invitations, for its administrators ─────

export async function list(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: service.listInvitations(actor(req), req.params.environmentId) });
}

export async function create(req: Request, res: Response): Promise<void> {
  const { invitations, sender } = body(req);
  const data = await service.inviteByEmail(actor(req), req.params.environmentId, parseRequests(invitations), requestOrigin(req), parseSender(sender));
  res.status(201).json({ success: true, data });
}

export async function renew(req: Request, res: Response): Promise<void> {
  const data = await service.renewInvitation(actor(req), req.params.environmentId, req.params.invitationId, requestOrigin(req), parseSender(body(req).sender));
  res.json({ success: true, data });
}

export async function revoke(req: Request, res: Response): Promise<void> {
  service.revokeInvitation(actor(req), req.params.environmentId, req.params.invitationId);
  res.json({ success: true });
}

// ── /api/invitations, for the person invited ─────────────────────────────────

const router = Router();
router.get('/senders', requireAuth, asyncHandler(async (req, res) => {
  res.json({ success: true, data: { platform: platformMail()?.from ?? null, accounts: service.listSenders(actor(req)) } });
}));
router.get('/:token', asyncHandler(async (req, res) => {
  res.json({ success: true, data: service.previewInvitation(req.params.token) });
}));
router.post('/:token/accept', requireAuth, asyncHandler(async (req, res) => {
  res.json({ success: true, data: service.acceptInvitation(actor(req), req.params.token) });
}));
export { router as invitationsRouter };
