import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createHmac } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';

// Shopify is never called for real: every *.myshopify.com request is answered by the fake shop below.
const originalCwd = process.cwd();
const temporaryDirectory = realpathSync(mkdtempSync(path.join(tmpdir(), 'serverhub-shopify-test-')));
process.chdir(temporaryDirectory);

let server: Server;
let origin: string;
let secret: string;
let closeDb: () => void;
let environmentId: string;
let shopifyModule: typeof import('../src/modules/connections/shopify');
const errors: unknown[] = [];
const originalFetch = globalThis.fetch;

type Call = { url: string; body: string; token: string | null };
let calls: Call[] = [];
let handler: (call: Call) => { status?: number; json?: unknown; text?: string } = () => ({ status: 404, json: {} });

before(async () => {
  globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    const host = new URL(url).hostname;
    if (!host.endsWith('.myshopify.com') && host !== 'storage.googleapis.com') return originalFetch(input, init);
    const headers = new Headers(init?.headers);
    const call = { url, body: typeof init?.body === 'string' ? init.body : '', token: headers.get('X-Shopify-Access-Token') };
    calls.push(call);
    const answer = handler(call);
    return answer.text !== undefined ? new Response(answer.text, { status: answer.status ?? 200 })
      : new Response(JSON.stringify(answer.json ?? {}), { status: answer.status ?? 200, headers: { 'Content-Type': 'application/json' } });
  };
  const { graphsRouter } = await import('../src/modules/graphs/graphs.routes');
  const { connectionsRouter } = await import('../src/modules/connections/connections.routes');
  const { shopifyOAuthRouter } = await import('../src/modules/connections/shopify.routes');
  const { config } = await import('../src/config/env');
  const { requireAuth } = await import('../src/middleware/auth');
  const { requireEnvironment } = await import('../src/middleware/environment');
  const { createUser } = await import('../src/modules/users/users.service');
  const environments = await import('../src/modules/environments/environments.service');
  shopifyModule = await import('../src/modules/connections/shopify');
  shopifyModule.timing.sleep = async () => undefined;
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  secret = config.jwt.secret;
  environments.getPrimaryEnvironmentId();
  await createUser('Alice', 'password', 'none');
  environmentId = environments.createEnvironment({ username: 'Alice', is_admin: false }, {
    name: 'Env Shop', description: '', color: '#3b82f6', banner: null, apps: null,
  }).id;
  const app = express();
  app.use(express.json());
  app.use('/api/graphs', requireAuth, requireEnvironment, graphsRouter);
  app.use('/api/connections', connectionsRouter);
  app.use('/api/shopify-oauth', shopifyOAuthRouter);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    void _next;
    const status = error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : 500;
    if (status === 500) errors.push(error);
    res.status(status).json({ success: false, error: error instanceof Error ? error.message : 'Unexpected error' });
  });
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});

after(async () => {
  globalThis.fetch = originalFetch;
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
  assert.deepEqual(errors, []);
});

beforeEach(() => { calls = []; shopifyModule.clearShopifyCache(); });

async function call<T>(route: string, method = 'GET', body?: unknown, expected = 200, user = 'alice'): Promise<T> {
  const response = await originalFetch(`${origin}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Environment-Id': environmentId, Origin: 'https://hub.example.test',
      Authorization: `Bearer ${jwt.sign({ username: user, is_admin: false }, secret)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json() as { data: T; error?: string };
  assert.equal(response.status, expected, payload.error);
  return payload.data;
}

type Store = { id: string; name: string; shop: string; authMode: string; authorized: boolean; hasAccessToken: boolean; hasClientSecret: boolean;
  grantedScopes: string[]; shopInfo: { name: string; currency: string; scopes: string[] } | null; lastCheck: { success: boolean; error: string | null } | null };
type RunResult = { nodes: Record<string, { status: string; error?: string; warnings?: string[]; output?: { type: string; label?: string; columns: string[]; rows: Record<string, unknown>[]; total: number } }> };
const node = (id: string, kind: string, config: Record<string, unknown> = {}) => ({ id, kind, x: 0, y: 0, config });
const wire = (from: string, fromPin: string, to: string, toPin: string) => ({ id: `${from}-${to}-${toPin}`, from, fromPin, to, toPin });

const SHOP = { shop: { name: 'Demo Shop', email: 'owner@example.test', currencyCode: 'EUR', myshopifyDomain: 'demo.myshopify.com', ianaTimezone: 'Europe/Paris', primaryDomain: { host: 'shop.example.test' } },
  currentAppInstallation: { accessScopes: [{ handle: 'read_orders' }, { handle: 'read_customers' }] } };
const money = (amount: number, currencyCode?: string) => ({ shopMoney: { amount: String(amount), ...(currencyCode ? { currencyCode } : {}) } });
const address = { name: 'Ann Lee', firstName: 'Ann', lastName: 'Lee', company: '', address1: '1 Main St', address2: '', zip: '75001', city: 'Paris', province: '', country: 'France', countryCodeV2: 'FR', phone: '' };
const order = (id: number, overrides: Record<string, unknown> = {}) => ({
  id: `gid://shopify/Order/${id}`, legacyResourceId: String(id), name: `#${id}`, createdAt: `2026-12-0${id % 9 || 1}T10:00:00Z`, processedAt: null, updatedAt: null,
  cancelledAt: null, closedAt: null, displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'FULFILLED', email: 'ann@example.test', phone: null, currencyCode: 'EUR',
  note: null, tags: ['vip'], sourceName: 'web', test: false,
  subtotalPriceSet: money(50), totalPriceSet: money(55, 'EUR'), totalTaxSet: money(9.17), totalShippingPriceSet: money(5), totalDiscountsSet: money(0), totalRefundedSet: money(0),
  customer: { id: 'gid://shopify/Customer/7', legacyResourceId: '7', firstName: 'Ann', lastName: 'Lee', displayName: 'Ann Lee',
    defaultEmailAddress: { emailAddress: 'ann@example.test' }, defaultPhoneNumber: { phoneNumber: '+33612345678' } },
  shippingAddress: address, billingAddress: address,
  lineItems: { pageInfo: { hasNextPage: false }, edges: [{ node: { id: `gid://shopify/LineItem/${id}1`, name: 'Mug - Blue', title: 'Mug', sku: 'MUG-B', vendor: 'Acme', quantity: 2,
    variant: { id: 'gid://shopify/ProductVariant/31', legacyResourceId: '31' }, product: { id: 'gid://shopify/Product/3', legacyResourceId: '3' },
    originalUnitPriceSet: money(25), discountedTotalSet: money(50) } }] },
  ...overrides,
});
const graphql = (call: Call) => JSON.parse(call.body) as { query: string; variables: Record<string, unknown> };

test('token stores: CRUD, redaction, draft test and last check', async () => {
  handler = (request) => request.token === 'shpat_good' ? { json: { data: SHOP } } : { status: 401, text: 'Invalid API key' };
  await call('/connections/shopify', 'POST', { name: 'Bad', shop: 'evil.example.test', authMode: 'token', accessToken: 'x' }, 400);
  const draft = await call<{ shop: { name: string; scopes: string[] } }>('/connections/shopify/test', 'POST', { name: 'Demo', shop: 'demo', authMode: 'token', accessToken: 'shpat_good' });
  assert.deepEqual([draft.shop.name, draft.shop.scopes], ['Demo Shop', ['read_orders', 'read_customers']]);
  await call('/connections/shopify/test', 'POST', { name: 'Demo', shop: 'demo', authMode: 'token', accessToken: 'shpat_bad' }, 400);

  const created = await call<Store>('/connections/shopify', 'POST', { name: 'Demo', shop: 'https://admin.shopify.com/store/demo', authMode: 'token', accessToken: 'shpat_good' }, 201);
  assert.equal(created.shop, 'demo.myshopify.com');
  assert.ok(created.authorized && created.hasAccessToken);
  assert.ok(!JSON.stringify(created).includes('shpat_good'), 'the token never comes back');
  await call(`/connections/shopify/${created.id}/test`, 'POST');
  const [listed] = (await call<{ stores: Store[] }>('/connections/shopify')).stores;
  assert.deepEqual([listed.shopInfo?.name, listed.shopInfo?.currency, listed.lastCheck?.success], ['Demo Shop', 'EUR', true]);
  assert.ok(!JSON.stringify(listed).includes('shpat_good'));

  // An empty secret keeps the saved one; a wrong token fails the check and records it.
  await call(`/connections/shopify/${created.id}`, 'PATCH', { name: 'Demo FR', accessToken: '' });
  await call(`/connections/shopify/${created.id}/test`, 'POST');
  await call(`/connections/shopify/${created.id}`, 'PATCH', { accessToken: 'shpat_bad' });
  await call(`/connections/shopify/${created.id}/test`, 'POST', undefined, 403);
  const failed = (await call<{ stores: Store[] }>('/connections/shopify')).stores[0];
  assert.deepEqual([failed.name, failed.lastCheck?.success], ['Demo FR', false]);
  await call(`/connections/shopify/${created.id}`, 'DELETE');
  assert.deepEqual((await call<{ stores: Store[] }>('/connections/shopify')).stores, []);
});

test('client credentials: the token is fetched once, reused, renewed after a 401; throttling waits and retries', async () => {
  let issued = 0;
  let throttled = false;
  handler = (request) => {
    if (request.url.endsWith('/admin/oauth/access_token')) {
      const form = new URLSearchParams(request.body);
      assert.deepEqual([form.get('grant_type'), form.get('client_id'), form.get('client_secret')], ['client_credentials', 'cid', 'csecret']);
      issued++;
      return { json: { access_token: `cc_${issued}`, scope: 'read_orders,read_products', expires_in: 86399 } };
    }
    if (request.token === 'cc_1' && issued === 1 && calls.filter((item) => item.url.includes('graphql')).length === 3) return { status: 401, text: '' };
    if (!throttled && request.token === 'cc_2') {
      throttled = true;
      return { json: { errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }],
        extensions: { cost: { requestedQueryCost: 50, throttleStatus: { maximumAvailable: 2000, currentlyAvailable: 0, restoreRate: 100 } } } } };
    }
    return { json: { data: SHOP } };
  };
  // Credentials Shopify refuses answer 400 with Shopify's reason: never 401, which would log the user out of ServerHub.
  const refused = handler;
  handler = (request) => request.url.endsWith('/admin/oauth/access_token')
    ? { status: 400, json: { error: 'invalid_client', error_description: 'Client authentication failed' } } : refused(request);
  const bad = await originalFetch(`${origin}/connections/shopify/test`, {
    method: 'POST', body: JSON.stringify({ name: 'CC', shop: 'cc-shop', authMode: 'client_credentials', clientId: 'cid', clientSecret: 'wrong' }),
    headers: { 'Content-Type': 'application/json', 'X-Environment-Id': environmentId, Authorization: `Bearer ${jwt.sign({ username: 'alice', is_admin: false }, secret)}` },
  });
  assert.equal(bad.status, 400);
  assert.match((await bad.json() as { error: string }).error, /Shopify refused the token request: Client authentication failed\. Check the client ID and secret/);
  handler = (request) => request.url.endsWith('/admin/oauth/access_token')
    ? { status: 400, json: { error: 'app_not_installed', error_description: 'The application is not installed on this shop.' } } : refused(request);
  const notInstalled = await originalFetch(`${origin}/connections/shopify/test`, {
    method: 'POST', body: JSON.stringify({ name: 'CC', shop: 'cc-shop', authMode: 'client_credentials', clientId: 'cid', clientSecret: 'csecret' }),
    headers: { 'Content-Type': 'application/json', 'X-Environment-Id': environmentId, Authorization: `Bearer ${jwt.sign({ username: 'alice', is_admin: false }, secret)}` },
  });
  assert.equal(notInstalled.status, 400);
  assert.match((await notInstalled.json() as { error: string }).error, /not installed on this shop\. The app is not installed on this store yet: approve it on Shopify/);
  handler = refused;
  const store = await call<Store>('/connections/shopify', 'POST', { name: 'CC', shop: 'cc-shop.myshopify.com', authMode: 'client_credentials', clientId: 'cid', clientSecret: 'csecret' }, 201);
  assert.equal(store.authorized, true);
  await call(`/connections/shopify/${store.id}/test`, 'POST');
  await call(`/connections/shopify/${store.id}/test`, 'POST');
  assert.equal(issued, 1, 'the 24-hour token is reused');
  // Third GraphQL call: Shopify revokes the token → renewed once, then a THROTTLED answer is retried.
  await call(`/connections/shopify/${store.id}/test`, 'POST');
  assert.equal(issued, 2);
  assert.ok(throttled);
  const tokens = calls.filter((item) => item.url.includes('graphql')).map((item) => item.token);
  assert.deepEqual(tokens, ['cc_1', 'cc_1', 'cc_1', 'cc_2', 'cc_2']);
  // Shopify opens the App URL after the app is installed: signed with the app secret, the store is checked and Sources opens.
  const signed = (secretKey: string, shop: string) => {
    const params: Record<string, string> = { shop, timestamp: String(Math.floor(Date.now() / 1000)) };
    return { ...params, hmac: createHmac('sha256', secretKey).update(Object.keys(params).sort().map((name) => `${name}=${params[name]}`).join('&')).digest('hex') };
  };
  const launched = await originalFetch(`${origin}/shopify-oauth/install?${new URLSearchParams(signed('csecret', 'cc-shop.myshopify.com')).toString()}`, { redirect: 'manual' });
  assert.equal(launched.status, 303);
  const back = new URL(launched.headers.get('location')!);
  assert.deepEqual([back.pathname, back.searchParams.get('shopify'), back.searchParams.get('store')], ['/sources', 'connected', store.id]);
  assert.match(back.searchParams.get('message')!, /CC is connected to ServerHub/);
  // Not installed yet: Shopify waits for the approval screen, which installs the app; the callback then connects the store.
  let installedApp = false;
  const previousHandler = handler;
  handler = (request) => {
    if (request.url.endsWith('/admin/oauth/access_token')) {
      const form = new URLSearchParams(request.body);
      if (form.get('code')) {
        assert.deepEqual([form.get('code'), form.get('expiring')], ['install-code', '1'], 'expiring offline tokens');
        installedApp = true;
        return { json: { access_token: 'offline', scope: 'read_orders,read_customers,read_products,read_inventory', expires_in: 3600, refresh_token: 'refresh', refresh_token_expires_in: 7_776_000 } };
      }
      return installedApp ? { json: { access_token: 'cc_after', scope: 'read_orders', expires_in: 86399 } }
        : { status: 400, json: { error: 'app_not_installed', error_description: 'The application is not installed on this shop.' } };
    }
    return previousHandler(request);
  };
  const newcomer = await call<Store>('/connections/shopify', 'POST', { name: 'New', shop: 'new-cc', authMode: 'client_credentials', clientId: 'cid', clientSecret: 'csecret2' }, 201);
  const fromSources = await call<{ authorizeUrl: string }>(`/connections/shopify/${newcomer.id}/oauth/start`, 'POST', { redirectUri: `${origin}/shopify-oauth/callback`, returnTo: 'https://hub.example.test/sources' });
  assert.match(fromSources.authorizeUrl, /^https:\/\/new-cc\.myshopify\.com\/admin\/oauth\/authorize\?client_id=cid&scope=read_orders/);
  const fresh = await originalFetch(`${origin}/shopify-oauth/install?${new URLSearchParams(signed('csecret2', 'new-cc.myshopify.com')).toString()}`, { redirect: 'manual' });
  assert.equal(fresh.status, 303);
  const consent = new URL(fresh.headers.get('location')!);
  assert.deepEqual([consent.host, consent.pathname, consent.searchParams.get('client_id')], ['new-cc.myshopify.com', '/admin/oauth/authorize', 'cid']);
  assert.match(consent.searchParams.get('redirect_uri')!, /\/api\/shopify-oauth\/callback$/);
  const callbackParams: Record<string, string> = { code: 'install-code', shop: 'new-cc.myshopify.com', state: consent.searchParams.get('state')!, timestamp: String(Math.floor(Date.now() / 1000)) };
  callbackParams.hmac = createHmac('sha256', 'csecret2').update(Object.keys(callbackParams).sort().map((name) => `${name}=${callbackParams[name]}`).join('&')).digest('hex');
  const returned = await originalFetch(`${origin}/shopify-oauth/callback?${new URLSearchParams(callbackParams).toString()}`, { redirect: 'manual' });
  const result = new URL(returned.headers.get('location')!);
  assert.deepEqual([result.pathname, result.searchParams.get('shopify')], ['/sources', 'connected'], result.searchParams.get('message') ?? '');
  assert.match(result.searchParams.get('message')!, /New is connected to ServerHub/);
  const after = (await call<{ stores: (Store & { authMode: string })[] }>('/connections/shopify')).stores.find((item) => item.id === newcomer.id)!;
  assert.deepEqual([after.authMode, after.authorized, after.lastCheck?.success], ['oauth', true, true], 'the approval is kept and renewed with the refresh token');
  handler = previousHandler;
  await call(`/connections/shopify/${newcomer.id}`, 'DELETE');
  // Another app's signature, or a store ServerHub does not know: a page that says how to connect it, nothing connected.
  const unknown = await originalFetch(`${origin}/shopify-oauth/install?${new URLSearchParams(signed('other-secret', 'cc-shop.myshopify.com')).toString()}`, { redirect: 'manual' });
  assert.equal(unknown.status, 200);
  assert.match(await unknown.text(), /Almost there[\s\S]*client ID and secret[\s\S]*\/sources\?add=shopify/);
  await call(`/connections/shopify/${store.id}`, 'DELETE');
});

test('OAuth: start, signed callback exchanges an expiring offline token, refresh, bad signatures rejected', async () => {
  const store = await call<Store>('/connections/shopify', 'POST', {
    name: 'Client', shop: 'client.myshopify.com', authMode: 'oauth', clientId: 'app-id', clientSecret: 'app-secret', scopes: 'read_orders,read_customers',
  }, 201);
  assert.equal(store.authorized, false);
  const redirectUri = `${origin}/shopify-oauth/callback`;
  await call(`/connections/shopify/${store.id}/oauth/start`, 'POST', { redirectUri: 'https://evil.example.test/steal' }, 400);
  const start = async () => {
    const { authorizeUrl } = await call<{ authorizeUrl: string }>(`/connections/shopify/${store.id}/oauth/start`, 'POST', { redirectUri, returnTo: 'https://hub.example.test/sources' });
    const url = new URL(authorizeUrl);
    assert.equal(`${url.origin}${url.pathname}`, 'https://client.myshopify.com/admin/oauth/authorize');
    assert.deepEqual([url.searchParams.get('client_id'), url.searchParams.get('scope'), url.searchParams.get('redirect_uri')], ['app-id', 'read_orders,read_customers', redirectUri]);
    return url.searchParams.get('state')!;
  };
  const sign = (params: Record<string, string>, key = 'app-secret') => {
    const message = Object.keys(params).sort().map((name) => `${name}=${params[name]}`).join('&');
    return { ...params, hmac: createHmac('sha256', key).update(message).digest('hex') };
  };
  const callback = async (params: Record<string, string>) => {
    const response = await originalFetch(`${origin}/shopify-oauth/callback?${new URLSearchParams(params).toString()}`, { redirect: 'manual' });
    return { status: response.status, location: new URL(response.headers.get('location') ?? 'http://none/') };
  };

  // A forged signature and another shop are refused; the state is single use.
  let state = await start();
  let outcome = await callback(sign({ code: 'c0', shop: 'client.myshopify.com', state, timestamp: '1' }, 'wrong-secret'));
  assert.deepEqual([outcome.status, outcome.location.searchParams.get('shopify')], [303, 'error']);
  assert.match(outcome.location.searchParams.get('message')!, /signature/);
  assert.equal((await originalFetch(`${origin}/shopify-oauth/callback?${new URLSearchParams(sign({ code: 'c0', shop: 'client.myshopify.com', state, timestamp: '1' })).toString()}`)).status, 400, 'used state');
  state = await start();
  outcome = await callback(sign({ code: 'c0', shop: 'other.myshopify.com', state, timestamp: '1' }));
  assert.match(outcome.location.searchParams.get('message')!, /another store/);

  let refreshes = 0;
  handler = (request) => {
    if (request.url.endsWith('/admin/oauth/access_token')) {
      const form = new URLSearchParams(request.body);
      if (form.get('code')) {
        assert.deepEqual([form.get('code'), form.get('expiring'), form.get('client_secret')], ['c1', '1', 'app-secret']);
        return { json: { access_token: 'oauth_1', scope: 'read_orders', expires_in: 1, refresh_token: 'refresh_1', refresh_token_expires_in: 7_776_000 } };
      }
      assert.deepEqual([form.get('grant_type'), form.get('refresh_token')], ['refresh_token', `refresh_${refreshes + 1}`]);
      refreshes++;
      return { json: { access_token: `oauth_${refreshes + 1}`, scope: 'read_orders', expires_in: 3600, refresh_token: `refresh_${refreshes + 1}`, refresh_token_expires_in: 7_776_000 } };
    }
    return { json: { data: SHOP } };
  };
  state = await start();
  outcome = await callback(sign({ code: 'c1', shop: 'client.myshopify.com', state, timestamp: '1', host: 'YWRtaW4' }));
  assert.deepEqual([outcome.location.origin + outcome.location.pathname, outcome.location.searchParams.get('shopify'), outcome.location.searchParams.get('store')],
    ['https://hub.example.test/sources', 'connected', store.id]);
  assert.match(outcome.location.searchParams.get('message')!, /without read_customers/);
  // The 1-second token was already near expiry: the connection test right after consent refreshed it with the rotating refresh token.
  assert.equal(refreshes, 1);
  const [authorized] = (await call<{ stores: Store[] }>('/connections/shopify')).stores.filter((item) => item.id === store.id);
  assert.deepEqual([authorized.authorized, authorized.lastCheck?.success], [true, true]);
  await call(`/connections/shopify/${store.id}/test`, 'POST');
  assert.equal(refreshes, 1, 'a valid token is reused');
  assert.deepEqual(calls.filter((item) => item.url.includes('graphql')).map((item) => item.token), ['oauth_2', 'oauth_2']);
  await call(`/connections/shopify/${store.id}`, 'DELETE');
});

test('Login with Shopify without a domain: the install from Shopify names the store, then consent; app credentials can be reused', async () => {
  const store = await call<Store & { awaitingInstall: boolean }>('/connections/shopify', 'POST', {
    name: 'From Shopify', shop: '', authMode: 'oauth', clientId: 'install-app', clientSecret: 'install-secret', scopes: 'read_orders',
  }, 201);
  assert.deepEqual([store.shop, store.awaitingInstall, store.authorized], ['', true, false]);
  const redirectUri = `${origin}/shopify-oauth/callback`;
  const sign = (params: Record<string, string>, key = 'install-secret') => {
    const message = Object.keys(params).sort().map((name) => `${name}=${params[name]}`).join('&');
    return { ...params, hmac: createHmac('sha256', key).update(message).digest('hex') };
  };
  const install = async (params: Record<string, string>) => {
    const response = await originalFetch(`${origin}/shopify-oauth/install?${new URLSearchParams(params).toString()}`, { redirect: 'manual' });
    return { status: response.status, location: response.headers.get('location') ?? '', text: await response.text() };
  };
  const now = () => String(Math.floor(Date.now() / 1000));

  // Not started from Sources yet: nothing waits for it, the page says how to connect the store.
  const early = await install(sign({ shop: 'fresh.myshopify.com', timestamp: now() }));
  assert.deepEqual([early.status, early.location], [200, '']);
  assert.match(early.text, /Almost there[\s\S]*client ID and secret/);
  const started = await call<{ authorizeUrl: string | null }>(`/connections/shopify/${store.id}/oauth/start`, 'POST', { redirectUri, returnTo: 'https://hub.example.test/sources' });
  assert.equal(started.authorizeUrl, null, 'no domain: wait for the install');
  // Forged or stale requests are refused.
  assert.deepEqual(await install(sign({ shop: 'fresh.myshopify.com', timestamp: now() }, 'other-secret')).then((item) => [item.status, item.location]), [200, ''], 'no store, no redirection');
  assert.equal((await install(sign({ shop: 'fresh.myshopify.com', timestamp: String(Number(now()) - 3600) }))).status, 400);

  const opened = await install(sign({ shop: 'fresh.myshopify.com', timestamp: now(), host: 'YWRtaW4' }));
  assert.equal(opened.status, 303);
  const authorize = new URL(opened.location);
  assert.equal(`${authorize.origin}${authorize.pathname}`, 'https://fresh.myshopify.com/admin/oauth/authorize');
  assert.deepEqual([authorize.searchParams.get('client_id'), authorize.searchParams.get('redirect_uri')], ['install-app', redirectUri]);
  const bound = (await call<{ stores: Store[] }>('/connections/shopify')).stores.find((item) => item.id === store.id)!;
  assert.equal(bound.shop, 'fresh.myshopify.com');

  handler = (request) => request.url.endsWith('/admin/oauth/access_token')
    ? { json: { access_token: 'fresh_1', scope: 'read_orders', expires_in: 3600, refresh_token: 'fresh_refresh', refresh_token_expires_in: 7_776_000 } }
    : { json: { data: SHOP } };
  const done = await originalFetch(`${origin}/shopify-oauth/callback?${new URLSearchParams(sign({ code: 'c', shop: 'fresh.myshopify.com', state: authorize.searchParams.get('state')!, timestamp: now() })).toString()}`, { redirect: 'manual' });
  assert.equal(new URL(done.headers.get('location')!).searchParams.get('shopify'), 'connected');
  // Opening the app again from the Shopify admin only says it is connected.
  const again = await install(sign({ shop: 'fresh.myshopify.com', timestamp: now() }));
  assert.equal(again.status, 200);
  assert.match(again.text, /already connected/);

  // A second store of the same app reuses its credentials without retyping the secret.
  const second = await call<Store>('/connections/shopify', 'POST', { name: 'Second', shop: 'second', authMode: 'oauth', scopes: 'read_orders', copyCredentialsFrom: store.id }, 201);
  assert.deepEqual([second.shop, (second as Store & { clientId: string }).clientId, second.hasClientSecret], ['second.myshopify.com', 'install-app', true]);
  for (const id of [store.id, second.id]) await call(`/connections/shopify/${id}`, 'DELETE');
});

test('Login with Shopify through the server app: no credentials, the name is required and kept; custom domains are explained', async () => {
  const { config } = await import('../src/config/env');
  const app = config.shopify as { clientId: string; clientSecret: string };
  assert.deepEqual(await call('/connections/shopify/app'), { platformApp: false, oneClick: false });
  await call('/connections/shopify', 'POST', { authMode: 'oauth', platformApp: true, shop: 'plat' }, 400);
  const custom = await originalFetch(`${origin}/connections/shopify`, {
    method: 'POST', body: JSON.stringify({ name: 'Mine', authMode: 'token', shop: 'shop.example.com', accessToken: 'x' }),
    headers: { 'Content-Type': 'application/json', 'X-Environment-Id': environmentId, Authorization: `Bearer ${jwt.sign({ username: 'alice', is_admin: false }, secret)}` },
  });
  assert.equal(custom.status, 400);
  assert.match((await custom.json() as { error: string }).error, /myshopify\.com address, not on its own domain \(shop\.example\.com\)/);

  app.clientId = 'hub-app'; app.clientSecret = 'hub-secret';
  try {
    assert.deepEqual(await call('/connections/shopify/app'), { platformApp: true, oneClick: false });
    await call('/connections/shopify', 'POST', { authMode: 'oauth', platformApp: true, shop: 'plat' }, 400);
    await call('/connections/shopify', 'POST', { name: '   ', authMode: 'client_credentials', shop: 'plat', clientId: 'a', clientSecret: 'b' }, 400);
    const store = await call<Store & { platformApp: boolean; clientId: string }>('/connections/shopify', 'POST', { name: 'plat', authMode: 'oauth', platformApp: true, shop: 'plat' }, 201);
    await call(`/connections/shopify/${store.id}`, 'PATCH', { name: '' }, 400);
    assert.deepEqual([store.name, store.shop, store.platformApp, store.clientId, store.hasClientSecret], ['plat', 'plat.myshopify.com', true, '', false]);
    const { authorizeUrl } = await call<{ authorizeUrl: string }>(`/connections/shopify/${store.id}/oauth/start`, 'POST', { redirectUri: `${origin}/shopify-oauth/callback`, returnTo: 'https://hub.example.test/sources' });
    const url = new URL(authorizeUrl);
    assert.equal(url.searchParams.get('client_id'), 'hub-app');
    handler = (request) => {
      if (request.url.endsWith('/admin/oauth/access_token')) {
        assert.equal(new URLSearchParams(request.body).get('client_secret'), 'hub-secret');
        return { json: { access_token: 'plat_1', scope: 'read_orders,read_customers,read_products,read_inventory', expires_in: 3600, refresh_token: 'plat_r', refresh_token_expires_in: 7_776_000 } };
      }
      return { json: { data: SHOP } };
    };
    const params: Record<string, string> = { code: 'c', shop: 'plat.myshopify.com', state: url.searchParams.get('state')!, timestamp: String(Math.floor(Date.now() / 1000)) };
    params.hmac = createHmac('sha256', 'hub-secret').update(Object.keys(params).sort().map((name) => `${name}=${params[name]}`).join('&')).digest('hex');
    const done = await originalFetch(`${origin}/shopify-oauth/callback?${new URLSearchParams(params).toString()}`, { redirect: 'manual' });
    assert.equal(new URL(done.headers.get('location')!).searchParams.get('shopify'), 'connected');
    const connected = (await call<{ stores: Store[] }>('/connections/shopify')).stores.find((item) => item.id === store.id)!;
    assert.deepEqual([connected.authorized, connected.name], [true, 'plat'], 'the name given in ServerHub stays the display name');
    await call(`/connections/shopify/${store.id}`, 'DELETE');
  } finally { app.clientId = ''; app.clientSecret = ''; }
});

test('Connect with Shopify without any field: the invitation cookie finds the store when Shopify calls the app URL', async () => {
  const { config } = await import('../src/config/env');
  const app = config.shopify as { clientId: string; clientSecret: string; installUrl: string };
  const redirectUri = `${origin}/shopify-oauth/callback`;
  await call('/connections/shopify/connect', 'POST', { redirectUri }, 409);
  Object.assign(app, { clientId: 'hub-app', clientSecret: 'hub-secret', installUrl: 'https://apps.shopify.com/serverhub' });
  const ids: string[] = [];
  try {
    assert.deepEqual(await call('/connections/shopify/app'), { platformApp: true, oneClick: true });
    const connect = async () => {
      const response = await originalFetch(`${origin}/connections/shopify/connect`, {
        method: 'POST', body: JSON.stringify({ redirectUri, returnTo: 'https://hub.example.test/sources' }),
        headers: { 'Content-Type': 'application/json', 'X-Environment-Id': environmentId, Origin: 'https://hub.example.test', Authorization: `Bearer ${jwt.sign({ username: 'alice', is_admin: false }, secret)}` },
      });
      assert.equal(response.status, 201);
      const { data } = await response.json() as { data: { store: Store & { awaitingInstall: boolean }; installUrl: string } };
      ids.push(data.store.id);
      return { data, cookie: (response.headers.get('set-cookie') ?? '').split(';')[0] };
    };
    const first = await connect();
    assert.deepEqual([first.data.installUrl, first.data.store.awaitingInstall, first.data.store.name], ['https://apps.shopify.com/serverhub', true, 'Shopify store']);
    assert.match(first.cookie, /^serverhub_shopify_invite=/);
    const second = await connect();
    const signed = (shop: string) => {
      const params: Record<string, string> = { shop, timestamp: String(Math.floor(Date.now() / 1000)) };
      params.hmac = createHmac('sha256', 'hub-secret').update(Object.keys(params).sort().map((name) => `${name}=${params[name]}`).join('&')).digest('hex');
      return new URLSearchParams(params).toString();
    };
    // Two stores wait: without the cookie nobody can tell which one Shopify means.
    const ambiguous = await originalFetch(`${origin}/shopify-oauth/install?${signed('one.myshopify.com')}`, { redirect: 'manual' });
    assert.equal(ambiguous.status, 400);
    const installed = await originalFetch(`${origin}/shopify-oauth/install?${signed('one.myshopify.com')}`, { redirect: 'manual', headers: { Cookie: first.cookie } });
    assert.equal(installed.status, 303);
    assert.equal(new URL(installed.headers.get('location')!).searchParams.get('client_id'), 'hub-app');
    const stores = (await call<{ stores: Store[] }>('/connections/shopify')).stores;
    assert.equal(stores.find((item) => item.id === first.data.store.id)!.shop, 'one.myshopify.com');
    assert.equal(stores.find((item) => item.id === second.data.store.id)!.shop, '');
  } finally {
    Object.assign(app, { clientId: '', clientSecret: '', installUrl: '' });
    for (const id of ids) await call(`/connections/shopify/${id}`, 'DELETE');
  }
});

test('Shopify nodes: paged orders → bind order → Orders sync; customers; products joined to order lines', async () => {
  const pages: Record<string, unknown> = {};
  handler = (request) => {
    const { query, variables } = graphql(request);
    if (query.includes('orders(first')) {
      pages.orderSearch = variables.query;
      return variables.cursor === 'o1'
        ? { json: { data: { orders: { pageInfo: { hasNextPage: false, endCursor: null }, edges: [{ node: order(2, {
          cancelledAt: '2026-12-03T00:00:00Z', displayFinancialStatus: 'REFUNDED', displayFulfillmentStatus: 'UNFULFILLED' }) }] } } } }
        : { json: { data: { orders: { pageInfo: { hasNextPage: true, endCursor: 'o1' }, edges: [{ node: order(1) }] } } } };
    }
    if (query.includes('customers(first')) return { json: { data: { customers: { pageInfo: { hasNextPage: false, endCursor: null }, edges: [{ node: {
      id: 'gid://shopify/Customer/7', legacyResourceId: '7', firstName: 'Ann', lastName: 'Lee', displayName: 'Ann Lee', createdAt: '2026-01-01T00:00:00Z', updatedAt: null,
      numberOfOrders: '2', state: 'ENABLED', verifiedEmail: true, tags: [], note: null, defaultEmailAddress: { emailAddress: 'ann@example.test' },
      defaultPhoneNumber: { phoneNumber: '+33612345678' }, amountSpent: { amount: '110.0', currencyCode: 'EUR' },
      defaultAddress: { company: 'Lee SARL', address1: '1 Main St', address2: '', zip: '75001', city: 'Paris', province: '', country: 'France', countryCodeV2: 'FR' } } }] } } } };
    if (query.includes('products(first')) pages.productReads = Number(pages.productReads ?? 0) + 1;
    if (query.includes('products(first')) return { json: { data: { products: { pageInfo: { hasNextPage: false, endCursor: null }, edges: [{ node: {
      id: 'gid://shopify/Product/3', legacyResourceId: '3', title: 'Mug', handle: 'mug', status: 'ACTIVE', vendor: 'Acme', productType: 'Kitchen', tags: ['ceramic'],
      createdAt: null, updatedAt: null, totalInventory: 12, onlineStoreUrl: null, priceRangeV2: { minVariantPrice: { amount: '25.0', currencyCode: 'EUR' }, maxVariantPrice: { amount: '27.0' } },
      featuredMedia: null, variants: { pageInfo: { hasNextPage: false }, edges: [
        { node: { id: 'gid://shopify/ProductVariant/31', legacyResourceId: '31', title: 'Blue', sku: 'MUG-B', barcode: '123', price: '25.0', compareAtPrice: null, inventoryQuantity: 4, selectedOptions: [{ name: 'Color', value: 'Blue' }] } },
        { node: { id: 'gid://shopify/ProductVariant/32', legacyResourceId: '32', title: 'Red', sku: 'MUG-R', barcode: '124', price: '27.0', compareAtPrice: null, inventoryQuantity: 8, selectedOptions: [{ name: 'Color', value: 'Red' }] } },
      ] } } }] } } } };
    return { json: { data: SHOP } };
  };
  const store = await call<Store>('/connections/shopify', 'POST', { name: 'Nodes', shop: 'nodes.myshopify.com', authMode: 'token', accessToken: 'shpat_nodes' }, 201);
  const document = {
    nodes: [
      node('shop', 'source.shopify', { connectionId: store.id }),
      node('orders', 'shopify.orders', { days: 0, search: 'tag:vip', limit: 100, mode: 'paged', cacheTtl: 300 }),
      node('bind', 'bind.order', { bindings: {} }),
      node('out', 'output.orders', { channel: 'Shopify', statusPolicy: 'source' }),
      node('customers', 'shopify.customers', { limit: 10 }),
      node('products', 'shopify.products', { limit: 10 }),
      node('join', 'transform.join', { joinType: 'left', leftKey: 'variant_id', rightKey: 'id', columns: ['inventory_quantity', 'barcode'], prefix: 'variant_', multiple: 'first' }),
    ],
    edges: [wire('shop', 'shop', 'orders', 'shop'), wire('orders', 'orders', 'bind', 'rows'), wire('bind', 'orders', 'out', 'orders'),
      wire('shop', 'shop', 'customers', 'shop'), wire('shop', 'shop', 'products', 'shop'), wire('orders', 'lines', 'join', 'left'), wire('products', 'variants', 'join', 'right'),
      wire('products', 'ready', 'out', 'products')],
  };
  const run = await call<RunResult>('/graphs/run', 'POST', { document });
  for (const id of ['shop', 'orders', 'bind', 'out', 'customers', 'products', 'join']) assert.equal(run.nodes[id].status, 'ok', `${id}: ${run.nodes[id].error}`);
  assert.deepEqual(run.nodes.shop.output, { type: 'shopify', label: 'Nodes · nodes.myshopify.com' });
  assert.equal(pages.orderSearch, 'tag:vip');
  assert.deepEqual(run.nodes.orders.output!.rows.map((row) => [row.reference, row.status, row.financial_status, row.fulfillment_status]),
    [['#1', 'open', 'paid', 'fulfilled'], ['#2', 'cancelled', 'refunded', 'unfulfilled']]);
  assert.deepEqual(run.nodes.customers.output!.rows.map((row) => [row.name, row.email, row.phone, row.company, row.city]), [['Ann Lee', 'ann@example.test', '+33612345678', 'Lee SARL', 'Paris']]);
  assert.deepEqual(run.nodes.products.output!.rows.map((row) => [row.title, row.variants_count]), [['Mug', 2]]);
  assert.deepEqual(run.nodes.join.output!.rows.map((row) => [row.order_reference, row.sku, row.quantity, row.variant_inventory_quantity, row.variant_barcode]),
    [['#1', 'MUG-B', 2, 4, '123'], ['#2', 'MUG-B', 2, 4, '123']]);

  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'Shopify orders', document }, 201);
  // Opened in Orders as a live feed (nothing copied).
  type LiveOrder = { reference: string; channel: string; status: string; paymentStatus: string; total: number; shippingTotal: number; customerName: string; customerEmail: string;
    currency: string; lines: { name: string; sku: string; quantity: number; unitPrice: number; total: number }[] };
  const list = (await call<{ orders: LiveOrder[] }>(`/graphs/${graph.id}/outputs/out/orders`)).orders;
  const first = list.find((item) => item.reference === '#1')!;
  assert.deepEqual([first.channel, first.status, first.paymentStatus, first.total, first.shippingTotal, first.customerName, first.customerEmail, first.currency],
    ['Shopify', 'shipped', 'paid', 55, 5, 'Ann Lee', 'ann@example.test', 'EUR']);
  assert.deepEqual(first.lines.map((line) => [line.name, line.sku, line.quantity, line.unitPrice, line.total]), [['Mug - Blue', 'MUG-B', 2, 25, 50]]);
  assert.equal(list.find((item) => item.reference === '#2')!.status, 'cancelled', 'a cancelled order stays cancelled although unfulfilled');

  // The catalog plugged into the Orders output: listed with the feed, read on its own, never with the orders.
  const sources = await call<{ graphId: string; nodeId: string; products: boolean }[]>('/graphs/order-sources');
  assert.deepEqual(sources.filter((item) => item.graphId === graph.id).map((item) => [item.nodeId, item.products]), [['out', true]]);
  type LiveProduct = { title: string; minPrice: number; maxPrice: number; stock: number; variants: { title: string; sku: string; stock: number }[] };
  const catalog = (await call<{ products: LiveProduct[] }>(`/graphs/${graph.id}/outputs/out/products`)).products;
  assert.deepEqual(catalog.map((product) => [product.title, product.minPrice, product.maxPrice, product.stock]), [['Mug', 25, 27, 12]]);
  assert.deepEqual(catalog[0].variants.map((variant) => [variant.title, variant.sku, variant.stock]), [['Blue', 'MUG-B', 4], ['Red', 'MUG-R', 8]]);
  const uncached = await call<{ id: string }>('/graphs', 'POST', { name: 'Uncached catalog', document: {
    ...document, nodes: document.nodes.map((item) => item.id === 'products' ? { ...item, config: { ...item.config, cacheTtl: 0 } } : item) } }, 201);
  const reads = Number(pages.productReads);
  await call(`/graphs/${uncached.id}/outputs/out/orders`);
  assert.equal(pages.productReads, reads, 'the order feed does not read the catalog');
  await call(`/graphs/${uncached.id}/outputs/out/products`);
  assert.equal(pages.productReads, reads + 1);
  const bare = await call<{ id: string }>('/graphs', 'POST', { name: 'No catalog', document: { ...document, edges: document.edges.filter((edge) => edge.toPin !== 'products') } }, 201);
  assert.equal((await call<{ nodeId: string; products: boolean }[]>('/graphs/order-sources')).find((item) => item.graphId === bare.id)?.products, false);
  await call(`/graphs/${bare.id}/outputs/out/products`, 'GET', undefined, 422);

  // The second run is served by the cache: Shopify is not asked again.
  const before = calls.length;
  await call<RunResult>('/graphs/run', 'POST', { document });
  assert.equal(calls.length, before);
  await call(`/connections/shopify/${store.id}`, 'DELETE');
  const orphan = await call<RunResult>('/graphs/run', 'POST', { document });
  assert.equal(orphan.nodes.shop.status, 'error');
});

test('Shopify orders: every line of a long order is read, without a warning', async () => {
  const line = (id: number) => ({ node: { id: `gid://shopify/LineItem/${id}`, name: `Item ${id}`, title: `Item ${id}`, quantity: 1, originalUnitPriceSet: money(1), discountedTotalSet: money(1) } });
  const lines = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => line(from + index));
  const follow: Record<string, unknown>[] = [];
  handler = (request) => {
    const { query, variables } = graphql(request);
    if (query.includes('orders(first')) return { json: { data: { orders: { pageInfo: { hasNextPage: false, endCursor: null }, edges: [
      { node: order(1, { lineItems: { pageInfo: { hasNextPage: true, endCursor: 'c10' }, edges: lines(1, 10) } }) }, { node: order(2) }] } } } };
    assert.match(query, /node\(id: \$id\) \{ \.\.\. on Order/);
    follow.push(variables);
    if (Number(variables.first) > 25) return { json: { errors: [{ message: 'too costly', extensions: { code: 'MAX_COST_EXCEEDED' } }] } };
    return { json: { data: { node: { lineItems: variables.cursor === 'c10'
      ? { pageInfo: { hasNextPage: true, endCursor: 'c35' }, edges: lines(11, 35) } : { pageInfo: { hasNextPage: false, endCursor: null }, edges: lines(36, 38) } } } } };
  };
  const store = await call<Store>('/connections/shopify', 'POST', { name: 'Long', shop: 'long.myshopify.com', authMode: 'token', accessToken: 'shpat_long' }, 201);
  const run = await call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [node('shop', 'source.shopify', { connectionId: store.id }), node('orders', 'shopify.orders', { cacheTtl: 0 })], edges: [wire('shop', 'shop', 'orders', 'shop')],
  } });
  assert.equal(run.nodes.orders.status, 'ok', run.nodes.orders.error);
  assert.deepEqual(run.nodes.orders.output!.rows.map((row) => row.line_count), [38, 1]);
  assert.deepEqual((run.nodes.orders as { warnings?: string[] }).warnings ?? [], []);
  assert.deepEqual(follow.map((item) => [item.id, item.first, item.cursor]), [
    ['gid://shopify/Order/1', 50, 'c10'], ['gid://shopify/Order/1', 25, 'c10'], ['gid://shopify/Order/1', 25, 'c35']]);
});

test('Shopify GraphQL node: follows $cursor pages, flattens, refuses mutations; MAX_COST_EXCEEDED halves the page', async () => {
  let attempts: number[] = [];
  handler = (request) => {
    const { query, variables } = graphql(request);
    if (query.includes('orders(first')) {
      attempts.push(Number(variables.first));
      if (Number(variables.first) > 5) return { json: { errors: [{ message: 'Query cost is 1500, exceeds 1000', extensions: { code: 'MAX_COST_EXCEEDED' } }] } };
      return { json: { data: { orders: { pageInfo: { hasNextPage: false, endCursor: null }, edges: [{ node: order(3) }] } } } };
    }
    return { json: { data: { locations: variables.cursor === 'l1'
      ? { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ id: 'gid://shopify/Location/2', name: 'Lyon', address: { city: 'Lyon' } }] }
      : { pageInfo: { hasNextPage: true, endCursor: 'l1' }, nodes: [{ id: 'gid://shopify/Location/1', name: 'Paris', address: { city: 'Paris' } }] } } } };
  };
  const store = await call<Store>('/connections/shopify', 'POST', { name: 'GQL', shop: 'gql.myshopify.com', authMode: 'token', accessToken: 'shpat_gql' }, 201);
  const request = (config: Record<string, unknown>) => call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [node('shop', 'source.shopify', { connectionId: store.id }), node('gql', 'shopify.graphql', config)], edges: [wire('shop', 'shop', 'gql', 'shop')],
  } });
  const query = `query Locations($cursor: String) { locations(first: 1, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { id name address { city } } } }`;
  const run = await request({ query, path: 'locations', paginate: true, maxPages: 5, cacheTtl: 0 });
  assert.equal(run.nodes.gql.status, 'ok', run.nodes.gql.error);
  assert.deepEqual(run.nodes.gql.output!.rows.map((row) => [row.name, row['address.city']]), [['Paris', 'Paris'], ['Lyon', 'Lyon']]);
  const one = await request({ query, path: 'locations', paginate: false, cacheTtl: 0 });
  assert.equal(one.nodes.gql.output!.total, 1);

  for (const mutation of ['mutation { productDelete(input: {id: "1"}) { deletedProductId } }', '# read\nmutation Drop { orderCancel(orderId: "1") { job { id } } }', 'subscription { x }']) {
    const refused = await request({ query: mutation });
    assert.equal(refused.nodes.gql.status, 'error');
    assert.match(refused.nodes.gql.error!, /read-only/);
  }
  const missing = await request({ query, path: 'nope', cacheTtl: 0 });
  assert.match(missing.nodes.gql.error!, /check the rows path/);

  attempts = [];
  const costly = await call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [node('shop', 'source.shopify', { connectionId: store.id }), node('orders', 'shopify.orders', { days: 0, limit: 50, cacheTtl: 0 })],
    edges: [wire('shop', 'shop', 'orders', 'shop')],
  } });
  assert.equal(costly.nodes.orders.status, 'ok', costly.nodes.orders.error);
  assert.deepEqual(attempts, [10, 5]);
  await call(`/connections/shopify/${store.id}`, 'DELETE');
});

test('Shopify bulk export: polls the operation and rebuilds nested lines from the JSONL file', async () => {
  let polls = 0;
  handler = (request) => {
    if (request.url.startsWith('https://storage.googleapis.com/')) {
      return { text: [
        JSON.stringify(order(5, { lineItems: undefined })),
        JSON.stringify({ id: 'gid://shopify/LineItem/51', name: 'Mug - Blue', title: 'Mug', sku: 'MUG-B', quantity: 1, originalUnitPriceSet: money(25), discountedTotalSet: money(25), __parentId: 'gid://shopify/Order/5' }),
        JSON.stringify({ id: 'gid://shopify/LineItem/52', name: 'Poster', title: 'Poster', sku: 'PST', quantity: 3, originalUnitPriceSet: money(10), discountedTotalSet: money(30), __parentId: 'gid://shopify/Order/5' }),
        JSON.stringify(order(6, { lineItems: undefined })),
        '',
      ].join('\n') };
    }
    const { query, variables } = graphql(request);
    if (query.includes('bulkOperationRunQuery')) {
      assert.match(String(variables.query), /orders\(query: "created_at:>=/);
      assert.match(String(variables.query), /lineItems \{ edges/);
      return { json: { data: { bulkOperationRunQuery: { bulkOperation: { id: 'gid://shopify/BulkOperation/1', status: 'CREATED' }, userErrors: [] } } } };
    }
    if (query.includes('ServerHubBulkStatus')) {
      polls++;
      return { json: { data: { node: polls < 2 ? { status: 'RUNNING', errorCode: null, objectCount: '1', url: null, partialDataUrl: null }
        : { status: 'COMPLETED', errorCode: null, objectCount: '4', url: 'https://storage.googleapis.com/bulk/result.jsonl', partialDataUrl: null } } } };
    }
    return { json: { data: SHOP } };
  };
  const store = await call<Store>('/connections/shopify', 'POST', { name: 'Bulk', shop: 'bulk.myshopify.com', authMode: 'token', accessToken: 'shpat_bulk' }, 201);
  const run = await call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [node('shop', 'source.shopify', { connectionId: store.id }), node('orders', 'shopify.orders', { days: 30, mode: 'bulk', limit: 1000, cacheTtl: 0 }),
      node('lines', 'transform.sort', { column: 'sku', direction: 'asc' })],
    edges: [wire('shop', 'shop', 'orders', 'shop'), wire('orders', 'lines', 'lines', 'rows')],
  } });
  assert.equal(run.nodes.orders.status, 'ok', run.nodes.orders.error);
  assert.equal(polls, 2);
  // The export comes in Shopify's order; the node sorts it as chosen (newest first by default) before keeping the first ones.
  assert.deepEqual(run.nodes.orders.output!.rows.map((row) => row.reference), ['#6', '#5']);
  assert.deepEqual(run.nodes.lines.output!.rows.map((row) => [row.order_reference, row.sku, row.quantity, row.total]), [['#5', 'MUG-B', 1, 25], ['#5', 'PST', 3, 30]]);
  await call(`/connections/shopify/${store.id}`, 'DELETE');
});
