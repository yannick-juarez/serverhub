import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/asyncHandler';
import { canSet, requireEnvironment } from '../../middleware/environment';
import { ConnectionError } from './connections.service';
import * as shopify from './shopify';

const INVITE_COOKIE = 'serverhub_shopify_invite';
const cookie = (req: Request, name: string): string | undefined => {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return decodeURIComponent(value.join('='));
  }
  return undefined;
};
const environmentId = (req: Request): string => {
  if (!req.environment) throw new ConnectionError('Environment required.', 400);
  return req.environment.id;
};
const manage = (req: Request, _res: Response, next: () => void): void => {
  if (!canSet(req, 'sources')) throw new ConnectionError('You are not allowed to manage the sources of this environment.', 403);
  next();
};

/** /api/connections/shopify: stores of the active environment. Members list them (Graph pickers); administrators manage them. */
const router = Router();
router.use(requireAuth, requireEnvironment);
/** Whether this ServerHub has its own Shopify app ("Login with Shopify" without credentials). Never the secret. */
router.get('/app', (_req, res) => {
  res.json({ success: true, data: { platformApp: Boolean(shopify.shopifyPlatformApp()), oneClick: Boolean(shopify.shopifyInstallPage()) } });
});
/** "Connect with Shopify" without any field: the invitation cookie lets the install from Shopify find this store again. */
router.post('/connect', manage, asyncHandler(async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const invited = shopify.inviteShopifyStore(environmentId(req), { redirectUri: body.redirectUri, returnTo: body.returnTo, origin: req.get('origin') ?? undefined });
  res.cookie(INVITE_COOKIE, invited.store.id, { httpOnly: true, sameSite: 'lax', secure: req.secure || req.get('x-forwarded-proto') === 'https', maxAge: 24 * 3600_000, path: '/' });
  res.status(201).json({ success: true, data: invited });
}));
router.get('/', asyncHandler(async (req, res) => {
  res.json({ success: true, data: shopify.listShopifyConnections(environmentId(req)) });
}));
router.post('/test', manage, asyncHandler(async (req, res) => {
  res.json({ success: true, data: await shopify.testShopifyDraft(environmentId(req), req.body) });
}));
router.post('/', manage, asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: shopify.createShopifyConnection(environmentId(req), req.body) });
}));
router.patch('/:id', manage, asyncHandler(async (req, res) => {
  res.json({ success: true, data: shopify.updateShopifyConnection(environmentId(req), req.params.id, req.body) });
}));
router.delete('/:id', manage, asyncHandler(async (req, res) => {
  shopify.deleteShopifyConnection(environmentId(req), req.params.id);
  res.json({ success: true, message: 'Shopify store removed.' });
}));
router.post('/:id/test', manage, asyncHandler(async (req, res) => {
  res.json({ success: true, data: await shopify.testShopifyConnection(environmentId(req), req.params.id) });
}));
router.post('/:id/oauth/start', manage, asyncHandler(async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  res.json({ success: true, data: shopify.startShopifyAuthorization(environmentId(req), req.params.id, {
    redirectUri: body.redirectUri, returnTo: body.returnTo, origin: req.get('origin') ?? undefined,
  }) });
}));
export { router as shopifyConnectionsRouter };

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/**
 * /api/shopify-oauth/callback: Shopify sends the merchant's browser back here after consent. No session header can
 * come with it, so the single-use state, the HMAC signed with the app secret and the shop domain authenticate it.
 */
const callback = Router();
const queryParams = (req: Request) => Object.fromEntries(Object.entries(req.query).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
function answer(res: Response, outcome: { returnTo: string; ok: boolean; message: string; id?: string }): void {
  if (outcome.returnTo) {
    const url = new URL(outcome.returnTo);
    url.searchParams.set('shopify', outcome.ok ? 'connected' : 'error');
    url.searchParams.set('message', outcome.message);
    if (outcome.id) url.searchParams.set('store', outcome.id);
    res.redirect(303, url.toString());
    return;
  }
  res.status(outcome.ok ? 200 : 400).type('html').send(`<!DOCTYPE html><meta charset="utf-8"><title>Shopify</title>
    <body style="font-family:system-ui;background:#000;color:#fff;padding:3rem"><h1>${outcome.ok ? 'Store connected' : 'Connection failed'}</h1>
    <p>${escape(outcome.message)}</p><p>You can close this tab and go back to Sources.</p></body>`);
}
/** /api/shopify-oauth/install: the "App URL" of the Shopify app. Shopify opens it when the merchant installs the app. */
callback.get('/install', asyncHandler(async (req, res) => {
  const params = queryParams(req);
  // The ServerHub address the merchant came through (Shopify opens the App URL in their browser).
  const base = `${req.get('x-forwarded-proto')?.split(',')[0] || req.protocol}://${req.get('x-forwarded-host')?.split(',')[0] || req.get('host')}`;
  const sources = `${base}/sources`;
  // Stores connected with app credentials: connected at once if installed, else the approval screen installs the app.
  const installed = await shopify.confirmShopifyAppInstall(params, { redirectUri: `${base}${req.baseUrl}/callback`, returnTo: sources });
  if (installed && 'authorizeUrl' in installed) { res.redirect(303, installed.authorizeUrl); return; }
  if (installed) { answer(res, { ...installed, returnTo: sources }); return; }
  const outcome = shopify.beginShopifyInstall(params, cookie(req, INVITE_COOKIE));
  if ('authorizeUrl' in outcome) { res.clearCookie(INVITE_COOKIE, { path: '/' }); res.redirect(303, outcome.authorizeUrl); return; }
  if (outcome.notFound) {
    res.status(200).type('html').send(`<!DOCTYPE html><meta charset="utf-8"><title>Shopify</title>
    <body style="font-family:system-ui;background:#000;color:#fff;padding:3rem;max-width:40rem"><h1>Almost there</h1>
    <p>${escape(outcome.message)}</p><p><a style="color:#a3e635" href="${escape(`${sources}?add=shopify`)}">Open Sources → Shopify</a></p></body>`);
    return;
  }
  answer(res, outcome);
}));
callback.get('/callback', asyncHandler(async (req, res) => {
  const outcome = await shopify.completeShopifyAuthorization(queryParams(req));
  answer(res, outcome);
}));
export { callback as shopifyOAuthRouter };
