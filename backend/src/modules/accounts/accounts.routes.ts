import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import { config } from '../../config/env';
import { asyncHandler } from '../../middleware/asyncHandler';
import { requireAuth } from '../../middleware/auth';
import { requestOrigin } from '../../middleware/origin';
import { platformMail } from '../mail/mail.platform';
import * as accounts from './accounts.service';
import { createAppCode, signInWithAppCode } from './app-signin.service';
import * as passkeys from './passkeys.service';
import { listPeople, parseImage, readAvatar, requireProfile, saveAvatar } from './profiles.service';

const limit = (max: number, minutes = 15) => rateLimit({ windowMs: minutes * 60_000, max, standardHeaders: true, legacyHeaders: false });
const me = (req: Request): string => req.user!.username;
const field = (req: Request, name: string): unknown => (req.body as Record<string, unknown> | undefined)?.[name];

/** Mounted on /auth: what people without a session can do. */
export const publicAccountsRouter = Router();
publicAccountsRouter.get('/options', (_req, res) => {
  res.json({ success: true, data: { signUp: config.signUp, passwordReset: Boolean(platformMail()) } });
});
publicAccountsRouter.post('/signup', limit(30, 60), asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await accounts.signUp(req.body) });
}));
publicAccountsRouter.post('/passkey/options', limit(60), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await passkeys.signInOptions(requestOrigin(req)) });
}));
publicAccountsRouter.post('/passkey', limit(20), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await passkeys.signInWithPasskey(requestOrigin(req), req.body) });
}));
publicAccountsRouter.post('/app', limit(20), (req, res) => {
  res.json({ success: true, data: signInWithAppCode(field(req, 'code'), field(req, 'verifier')) });
});
publicAccountsRouter.post('/password/forgot', limit(10), (req, res) => {
  accounts.requestReset(field(req, 'email'));
  res.json({ success: true });
});
publicAccountsRouter.post('/password/reset', limit(20), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await accounts.resetPassword(field(req, 'token'), field(req, 'password')) });
}));
publicAccountsRouter.post('/email/verify', limit(20), (req, res) => {
  res.json({ success: true, data: accounts.verifyEmail(field(req, 'token')) });
});

/** Photos, loaded by <img> without a session header: their unguessable address is the permission. */
export const avatarsRouter = Router();
avatarsRouter.get('/:id', (req, res) => {
  const avatar = readAvatar(req.params.id);
  if (!avatar) { res.status(404).end(); return; }
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.type(avatar.mime).send(avatar.data);
});

/** Mounted on /account: one's own account, and the people one works with. */
export const accountRouter = Router();
accountRouter.use(requireAuth);
accountRouter.get('/', (req, res) => { res.json({ success: true, data: { ...requireProfile(me(req)), isAdmin: req.user!.is_admin } }); });
accountRouter.patch('/', limit(60), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await accounts.updateOwnProfile(me(req), req.body) });
}));
accountRouter.get('/people', (req, res) => { res.json({ success: true, data: listPeople(req.user!) }); });
accountRouter.put('/avatar', (req, res) => {
  res.json({ success: true, data: saveAvatar(requireProfile(me(req)).userId, parseImage(field(req, 'image'))) });
});
accountRouter.delete('/avatar', (req, res) => { res.json({ success: true, data: saveAvatar(requireProfile(me(req)).userId, null) }); });
accountRouter.post('/password', limit(20), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await accounts.changeOwnPassword(me(req), field(req, 'current'), field(req, 'password')) });
}));
accountRouter.post('/sessions/end', (req, res) => { res.json({ success: true, data: accounts.endOwnSessions(me(req)) }); });
accountRouter.post('/email/verify', limit(10), asyncHandler(async (req, res) => {
  res.json({ success: true, data: { sent: await accounts.sendVerification(me(req)) } });
}));
accountRouter.post('/app-code', limit(30), (req, res) => { res.json({ success: true, data: createAppCode(me(req), field(req, 'challenge')) }); });
accountRouter.get('/passkeys', (req, res) => { res.json({ success: true, data: passkeys.listPasskeys(me(req)) }); });
accountRouter.post('/passkeys/options', asyncHandler(async (req, res) => {
  res.json({ success: true, data: await passkeys.registrationOptions(me(req), requestOrigin(req)) });
}));
accountRouter.post('/passkeys', asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await passkeys.addPasskey(me(req), requestOrigin(req), req.body) });
}));
accountRouter.delete('/passkeys/:id', (req, res) => { res.json({ success: true, data: passkeys.removePasskey(me(req), req.params.id) }); });
