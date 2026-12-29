import { config as serverConfig } from '../../config/env';
/**
 * Shopify stores saved in Sources, and the Admin GraphQL API client every consumer (Graph nodes) goes through.
 *
 * Three ways to authenticate, chosen per store:
 * - `token`: an Admin API access token (shpat_…) of a custom app created in the store admin. Never expires.
 * - `client_credentials`: the client ID and secret of a Dev Dashboard app installed on a store of the same
 *   organization. The server asks Shopify for a 24 h token and asks again before it expires.
 * - `oauth`: the authorization code grant, for any store (custom or public distribution). The merchant approves the
 *   app once; the server keeps an expiring offline token (1 h) and its rotating refresh token (90 days).
 * Credentials are encrypted at rest like database connections and never leave the server.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { newId } from '../storage/ids';
import { getDb } from '../storage/db';
import { decryptCredentials, encryptCredentials } from './credentials';
import { ConnectionError } from './connections.service';

export const SHOPIFY_API_VERSION = '2026-10';
export const DEFAULT_OAUTH_SCOPES = 'read_orders,read_customers,read_products,read_inventory';
const SHOP_PATTERN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;
const VERSION_PATTERN = /^(\d{4}-(01|04|07|10)|unstable)$/;
const REQUEST_TIMEOUT = 30_000;

export type ShopifyAuthMode = 'token' | 'client_credentials' | 'oauth';
type Secrets = {
  name: string;
  shop: string;
  authMode: ShopifyAuthMode;
  apiVersion: string;
  /** OAuth: scopes asked for on the consent screen. */
  scopes: string;
  clientId: string;
  clientSecret: string;
  /** OAuth through the Shopify app of this ServerHub (server settings) rather than the store's own app. */
  platformApp?: boolean;
  /** No name was given: the shop's name replaces the placeholder once connected. */
  autoName?: boolean;
  accessToken: string;
  /** ISO time, empty when the token does not expire (token mode, legacy offline tokens). */
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  /** Scopes Shopify actually granted. */
  grantedScopes: string;
};
export type ShopInfo = { name: string; email: string; currency: string; domain: string; timezone: string; scopes: string[] };
export type PublicShopifyConnection = {
  id: string;
  name: string;
  shop: string;
  authMode: ShopifyAuthMode;
  apiVersion: string;
  scopes: string;
  clientId: string;
  hasAccessToken: boolean;
  hasClientSecret: boolean;
  /** OAuth stores need the merchant's approval before any request. */
  authorized: boolean;
  platformApp: boolean;
  /** OAuth store saved without a domain: Shopify names the store when the merchant installs the app. */
  awaitingInstall: boolean;
  grantedScopes: string[];
  shopInfo: ShopInfo | null;
  lastCheck: { at: string; success: boolean; error: string | null } | null;
  created_at: string;
  updated_at: string;
};
type Row = {
  id: string; environment_id: string; config: string; shop_info: string | null; created_at: string; updated_at: string;
  checked_at: string | null; check_success: number | null; check_error: string | null;
};
type Stored = Secrets & { id: string; environmentId: string; revision: string; row: Row };

let initialized: ReturnType<typeof getDb> | undefined;
function database() {
  const db = getDb();
  if (initialized !== db) {
    db.exec(`CREATE TABLE IF NOT EXISTS environment_shopify_connections (
      id TEXT PRIMARY KEY, environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
      config TEXT NOT NULL, shop_info TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      checked_at TEXT, check_success INTEGER, check_error TEXT
    );
    CREATE INDEX IF NOT EXISTS environment_shopify_connections_scope ON environment_shopify_connections(environment_id);`);
    initialized = db;
  }
  return db;
}

const context = (environmentId: string, id: string) => `shopify:${environmentId}:${id}`;

function fromRow(row: Row): Stored {
  let secrets: Secrets;
  try { secrets = decryptCredentials(row.config, context(row.environment_id, row.id)) as Secrets; }
  catch {
    throw new ConnectionError('The saved credentials of this Shopify store cannot be decrypted (the credential key changed). Remove the store and add it again.', 409);
  }
  return { ...secrets, id: row.id, environmentId: row.environment_id, revision: row.config, row };
}

function toPublic(stored: Stored): PublicShopifyConnection {
  const { row } = stored;
  return {
    id: stored.id, name: stored.name, shop: stored.shop, authMode: stored.authMode, apiVersion: stored.apiVersion,
    scopes: stored.scopes, clientId: stored.clientId, hasAccessToken: Boolean(stored.accessToken), hasClientSecret: Boolean(stored.clientSecret),
    authorized: stored.authMode !== 'oauth' || Boolean(stored.refreshToken || stored.accessToken),
    platformApp: Boolean(stored.platformApp),
    awaitingInstall: stored.authMode === 'oauth' && !stored.shop,
    grantedScopes: stored.grantedScopes ? stored.grantedScopes.split(',').map((scope) => scope.trim()).filter(Boolean) : [],
    shopInfo: row.shop_info ? JSON.parse(row.shop_info) as ShopInfo : null,
    lastCheck: row.checked_at ? { at: row.checked_at, success: row.check_success === 1, error: row.check_error } : null,
    created_at: row.created_at, updated_at: row.updated_at,
  };
}

/** A store domain as Shopify knows it: "my-store", "my-store.myshopify.com" or its admin URL all give my-store.myshopify.com. */
export function normalizeShop(value: unknown): string {
  if (typeof value !== 'string') throw new ConnectionError('Store domain is required.');
  let shop = value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const admin = /^admin\.shopify\.com$/.test(shop) ? /store\/([a-z0-9][a-z0-9-]*)/.exec(value.toLowerCase())?.[1] : undefined;
  if (admin) shop = admin;
  if (!shop.includes('.')) shop = `${shop}.myshopify.com`;
  if (shop.includes('.') && !shop.endsWith('.myshopify.com')) {
    throw new ConnectionError(`Shopify's API only answers on the store's myshopify.com address, not on its own domain (${shop}). Find it in the Shopify admin → Settings → Domains, or in the admin address admin.shopify.com/store/<name>.`);
  }
  if (!SHOP_PATTERN.test(shop) || shop.length > 255) throw new ConnectionError('Use the store\'s myshopify.com domain, such as my-store.myshopify.com.');
  return shop;
}

const SECRET_FIELDS = ['accessToken', 'clientSecret'] as const;
const INPUT_FIELDS = ['name', 'shop', 'authMode', 'apiVersion', 'scopes', 'clientId', 'clientSecret', 'accessToken', 'platformApp'];

/** The Shopify app of this ServerHub, when the server administrator configured one. */
export function shopifyPlatformApp(): { clientId: string; clientSecret: string } | null {
  const { clientId, clientSecret } = serverConfig.shopify;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}
/** The install page of that app (App Store listing): connecting then needs no field at all. */
export function shopifyInstallPage(): string | null {
  const url = serverConfig.shopify.installUrl;
  if (!url || !shopifyPlatformApp()) return null;
  try { return new URL(url).protocol === 'https:' ? url : null; } catch { return null; }
}
/** The app credentials a store signs and exchanges with: its own, or the server's. */
function appOf(stored: Secrets): { clientId: string; clientSecret: string } {
  if (!stored.platformApp) return { clientId: stored.clientId, clientSecret: stored.clientSecret };
  const app = shopifyPlatformApp();
  if (!app) throw new ConnectionError('The Shopify app of this ServerHub is not configured anymore (SHOPIFY_CLIENT_ID / SHOPIFY_CLIENT_SECRET): ask the server administrator.', 409);
  return app;
}
export const OAUTH_INSTALL_PATH = '/shopify-oauth/install';

function validate(value: unknown, previous?: Secrets): Secrets {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ConnectionError('The Shopify store must be an object.');
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((field) => !INPUT_FIELDS.includes(field))) throw new ConnectionError('Unsupported Shopify field.');
  const text = (field: string, max: number) => {
    const raw = input[field] ?? (previous as Record<string, unknown> | undefined)?.[field] ?? '';
    if (typeof raw !== 'string' || raw.length > max || raw.includes('\0')) throw new ConnectionError(`Invalid ${field}.`);
    return raw.trim();
  };
  let name = text('name', 200);
  const authMode = input.authMode ?? previous?.authMode ?? 'token';
  if (authMode !== 'token' && authMode !== 'client_credentials' && authMode !== 'oauth') throw new ConnectionError('Authentication must be token, client_credentials or oauth.');
  // OAuth may start from Shopify (the merchant installs the app): the domain is then learnt from the install request.
  const rawShop = input.shop ?? previous?.shop;
  const shop = authMode === 'oauth' && (rawShop === undefined || rawShop === null || rawShop === '') ? '' : normalizeShop(rawShop);
  // The name is how the store appears in ServerHub: required, except for a store waiting for its install from Shopify,
  // which Shopify names once installed (then it is renamed like any other).
  const autoName = previous?.autoName === true && input.name === undefined ? true : !name && !shop && authMode === 'oauth';
  if (!name && !autoName) throw new ConnectionError('Give the store a name: it is how it appears in ServerHub.');
  const apiVersion = text('apiVersion', 20) || SHOPIFY_API_VERSION;
  if (!VERSION_PATTERN.test(apiVersion)) throw new ConnectionError('API version must look like 2026-10.');
  const scopes = (text('scopes', 2000) || DEFAULT_OAUTH_SCOPES).split(/[\s,]+/).filter(Boolean);
  if (scopes.some((scope) => !/^(unauthenticated_)?(read|write)_[a-z_]+$/.test(scope))) throw new ConnectionError('Scopes must look like read_orders, read_products…');
  // Login with Shopify through the server's app: no credentials to give (they stay in the server settings).
  const platformApp = authMode === 'oauth' && (input.platformApp ?? previous?.platformApp) === true;
  if (platformApp && !shopifyPlatformApp()) throw new ConnectionError('Login with Shopify needs the Shopify app of this ServerHub: ask the server administrator to configure it, or use your own app.');
  const clientId = platformApp ? '' : text('clientId', 200);
  // Empty secret fields keep the saved value; switching mode drops what the new mode does not use.
  const secret = (field: typeof SECRET_FIELDS[number]) => {
    const raw = input[field];
    if (raw !== undefined && (typeof raw !== 'string' || raw.length > 4000 || raw.includes('\0'))) throw new ConnectionError(`Invalid ${field}.`);
    return typeof raw === 'string' && raw.trim() ? raw.trim() : previous?.[field] ?? '';
  };
  const accessToken = authMode === 'token' ? secret('accessToken') : '';
  const clientSecret = authMode === 'token' || platformApp ? '' : secret('clientSecret');
  if (authMode === 'token' && !accessToken) throw new ConnectionError('Paste the Admin API access token of the store\'s custom app.');
  if (authMode !== 'token' && !platformApp && (!clientId || !clientSecret)) throw new ConnectionError('The client ID and client secret of the Shopify app are required.');
  // Tokens obtained for another store, app or mode are worthless now.
  const sameGrant = previous && previous.shop === shop && previous.authMode === authMode && previous.clientId === clientId && Boolean(previous.platformApp) === platformApp && authMode !== 'token';
  if (autoName && !name) name = 'Shopify store';
  return {
    name, autoName, platformApp, shop, authMode, apiVersion, scopes: scopes.join(','), clientId: authMode === 'token' ? '' : clientId, clientSecret,
    accessToken: authMode === 'token' ? accessToken : sameGrant ? previous.accessToken : '',
    accessTokenExpiresAt: sameGrant ? previous.accessTokenExpiresAt : '',
    refreshToken: sameGrant ? previous.refreshToken : '',
    refreshTokenExpiresAt: sameGrant ? previous.refreshTokenExpiresAt : '',
    grantedScopes: authMode === 'token' || sameGrant ? previous?.grantedScopes ?? '' : '',
  };
}

function rows(environmentId: string): Row[] {
  return database().prepare('SELECT * FROM environment_shopify_connections WHERE environment_id = ? ORDER BY created_at').all(environmentId) as Row[];
}
function row(environmentId: string, id: string): Row {
  const found = database().prepare('SELECT * FROM environment_shopify_connections WHERE id = ? AND environment_id = ?').get(id, environmentId) as Row | undefined;
  if (!found) throw new ConnectionError('Shopify store not found in this environment.', 404);
  return found;
}

export function listShopifyConnections(environmentId: string): { stores: PublicShopifyConnection[]; unreadable: { id: string; created_at: string }[] } {
  const stores: PublicShopifyConnection[] = [];
  const unreadable: { id: string; created_at: string }[] = [];
  for (const item of rows(environmentId)) {
    try { stores.push(toPublic(fromRow(item))); } catch { unreadable.push({ id: item.id, created_at: item.created_at }); }
  }
  return { stores, unreadable };
}

export function getShopifyConnection(environmentId: string, id: string): PublicShopifyConnection {
  return toPublic(fromRow(row(environmentId, id)));
}

/** `copyCredentialsFrom: <store id>` reuses the client ID and secret of another store of the environment (same Shopify app). */
function withCopiedCredentials(environmentId: string, input: unknown): unknown {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !('copyCredentialsFrom' in input)) return input;
  const { copyCredentialsFrom, ...rest } = input as Record<string, unknown>;
  if (typeof copyCredentialsFrom !== 'string' || !copyCredentialsFrom) throw new ConnectionError('Invalid copyCredentialsFrom.');
  const source = fromRow(row(environmentId, copyCredentialsFrom));
  if (source.platformApp) return { ...rest, platformApp: true };
  if (!source.clientId || !source.clientSecret) throw new ConnectionError('That store has no app credentials to reuse.');
  return { ...rest, clientId: source.clientId, clientSecret: source.clientSecret };
}

export function createShopifyConnection(environmentId: string, input: unknown): PublicShopifyConnection {
  const secrets = validate(withCopiedCredentials(environmentId, input));
  const id = newId();
  const now = new Date().toISOString();
  database().prepare(`INSERT INTO environment_shopify_connections (id, environment_id, config, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`)
    .run(id, environmentId, encryptCredentials(secrets, context(environmentId, id)), now, now);
  return getShopifyConnection(environmentId, id);
}

export function updateShopifyConnection(environmentId: string, id: string, input: unknown): PublicShopifyConnection {
  const previous = fromRow(row(environmentId, id));
  const secrets = validate(withCopiedCredentials(environmentId, input), previous);
  const result = database().prepare(`UPDATE environment_shopify_connections SET config = ?, updated_at = ?,
      checked_at = NULL, check_success = NULL, check_error = NULL, shop_info = CASE WHEN ? THEN shop_info ELSE NULL END
    WHERE id = ? AND environment_id = ? AND config = ?`)
    .run(encryptCredentials(secrets, context(environmentId, id)), new Date().toISOString(), Number(secrets.shop === previous.shop), id, environmentId, previous.revision);
  if (!result.changes) throw new ConnectionError('This store changed meanwhile; reload before editing.', 409);
  clearShopifyCache(id);
  return getShopifyConnection(environmentId, id);
}

export function deleteShopifyConnection(environmentId: string, id: string): void {
  const result = database().prepare('DELETE FROM environment_shopify_connections WHERE id = ? AND environment_id = ?').run(id, environmentId);
  if (!result.changes) throw new ConnectionError('Shopify store not found in this environment.', 404);
  clearShopifyCache(id);
}

/** Saves refreshed tokens; a concurrent edit of the store wins (its tokens are re-read on the next request). */
function saveSecrets(stored: Stored, patch: Partial<Secrets>): Stored {
  const secrets: Secrets = { ...pickSecrets(stored), ...patch };
  const config = encryptCredentials(secrets, context(stored.environmentId, stored.id));
  database().prepare('UPDATE environment_shopify_connections SET config = ? WHERE id = ? AND environment_id = ? AND config = ?')
    .run(config, stored.id, stored.environmentId, stored.revision);
  return { ...stored, ...secrets, revision: config, row: { ...stored.row, config } };
}
function pickSecrets(stored: Stored): Secrets {
  const { id: _id, environmentId: _environment, revision: _revision, row: _row, ...secrets } = stored;
  return secrets;
}

function recordCheck(stored: Stored, success: boolean, error: string | null, info?: ShopInfo): void {
  database().prepare(`UPDATE environment_shopify_connections SET checked_at = ?, check_success = ?, check_error = ?, shop_info = COALESCE(?, shop_info)
    WHERE id = ? AND environment_id = ?`)
    .run(new Date().toISOString(), Number(success), error, info ? JSON.stringify(info) : null, stored.id, stored.environmentId);
}

// ── Tokens ─────────────────────────────────────────────────────────────────────

type TokenResponse = { access_token?: string; scope?: string; expires_in?: number; refresh_token?: string; refresh_token_expires_in?: number; error?: string; error_description?: string };

async function tokenRequest(shop: string, form: Record<string, string>): Promise<TokenResponse> {
  const response = await fetch(`https://${shop}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT),
  }).catch((error: Error) => { throw new ConnectionError(`Shopify could not be reached: ${error.message}`, 502); });
  const body = await response.json().catch(() => ({})) as TokenResponse;
  if (!response.ok || !body.access_token) {
    const reason = (body.error_description || body.error || `HTTP ${response.status}`).replace(/\.+$/, '');
    // Shopify puts the code in `error` and a sentence in `error_description`: look at both.
    const said = `${body.error ?? ''} ${reason}`.toLowerCase();
    const hint = said.includes('shop_not_permitted') ? ' The app belongs to another organization than the store: approve it on Shopify instead (Authorize on Shopify).'
      : said.includes('app_not_installed') || said.includes('not installed') ? ' The app is not installed on this store yet: approve it on Shopify (Authorize on Shopify), which installs it.'
        : said.includes('application_cannot_be_found') || said.includes('invalid_client') ? ' Check the client ID and secret (app settings in the Dev Dashboard).' : '';
    // Never 401: that status means "your ServerHub session ended" to the browser, which then logs the user out.
    const error = new ConnectionError(`Shopify refused the token request: ${reason}.${hint}`, response.status === 401 || response.status === 400 ? 400 : 502);
    (error as ConnectionError & { oauthError?: string; refused?: boolean }).oauthError = body.error;
    (error as ConnectionError & { refused?: boolean }).refused = response.status === 401 || response.status === 400;
    throw error;
  }
  return body;
}

const expiry = (seconds: number | undefined): string => seconds ? new Date(Date.now() + seconds * 1000).toISOString() : '';
const expiresSoon = (iso: string, marginMs: number): boolean => Boolean(iso) && Date.parse(iso) - marginMs <= Date.now();

/** One refresh at a time per store: a rotated refresh token can be used only once. */
const refreshing = new Map<string, Promise<Stored>>();

async function freshToken(stored: Stored, force = false): Promise<Stored> {
  if (stored.authMode === 'token') return stored;
  const needed = force || !stored.accessToken || expiresSoon(stored.accessTokenExpiresAt, stored.authMode === 'oauth' ? 120_000 : 300_000);
  if (!needed) return stored;
  const pending = refreshing.get(stored.id);
  if (pending) return pending;
  const task = (async () => {
    // Another request may have refreshed meanwhile: start from the saved state.
    const current = fromRow(row(stored.environmentId, stored.id));
    if (!force && current.accessToken && !expiresSoon(current.accessTokenExpiresAt, 60_000)) return current;
    if (current.authMode === 'client_credentials') {
      const token = await tokenRequest(current.shop, { grant_type: 'client_credentials', client_id: current.clientId, client_secret: current.clientSecret });
      return saveSecrets(current, { accessToken: token.access_token!, accessTokenExpiresAt: expiry(token.expires_in ?? 86_399), grantedScopes: token.scope ?? current.grantedScopes });
    }
    if (!current.refreshToken) {
      if (current.accessToken && !current.accessTokenExpiresAt) return current;
      throw new ConnectionError('This store is not authorized yet (or its authorization expired): connect it again in Sources.', 409);
    }
    try {
      const token = await tokenRequest(current.shop, {
        client_id: appOf(current).clientId, client_secret: appOf(current).clientSecret, grant_type: 'refresh_token', refresh_token: current.refreshToken,
      });
      return saveSecrets(current, {
        accessToken: token.access_token!, accessTokenExpiresAt: expiry(token.expires_in),
        refreshToken: token.refresh_token ?? current.refreshToken,
        refreshTokenExpiresAt: token.refresh_token_expires_in ? expiry(token.refresh_token_expires_in) : current.refreshTokenExpiresAt,
        grantedScopes: token.scope ?? current.grantedScopes,
      });
    } catch (error) {
      if (error instanceof ConnectionError && (error as ConnectionError & { refused?: boolean }).refused) {
        saveSecrets(current, { accessToken: '', accessTokenExpiresAt: '', refreshToken: '', refreshTokenExpiresAt: '' });
        recordCheck(current, false, 'Authorization expired: connect the store again.');
        throw new ConnectionError('The Shopify authorization of this store expired: connect it again in Sources.', 409);
      }
      throw error;
    }
  })().finally(() => refreshing.delete(stored.id));
  refreshing.set(stored.id, task);
  return task;
}

// ── GraphQL ────────────────────────────────────────────────────────────────────

export type GraphqlCost = { requestedQueryCost?: number; actualQueryCost?: number; throttleStatus?: { maximumAvailable: number; currentlyAvailable: number; restoreRate: number } };
export type GraphqlResult<T = Record<string, unknown>> = { data: T; cost?: GraphqlCost; warnings: string[] };
export class ShopifyGraphqlError extends ConnectionError {
  constructor(message: string, public readonly codes: string[], statusCode = 400) { super(message, statusCode); }
}

/** Wait helper, replaceable by tests. */
export const timing = { sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)) };

function loadStore(environmentId: string, id: string): Stored {
  return fromRow(row(environmentId, id));
}

/**
 * Runs one Admin GraphQL request. Expired tokens are renewed (and a 401 retried once); throttling waits for the
 * cost bucket to refill, up to five times. Errors without data throw; errors beside data come back as warnings.
 */
export async function shopifyGraphql<T = Record<string, unknown>>(environmentId: string, id: string, query: string, variables: Record<string, unknown> = {}): Promise<GraphqlResult<T>> {
  let stored = await freshToken(loadStore(environmentId, id));
  let retried401 = false;
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(`https://${stored.shop}/admin/api/${stored.apiVersion}/graphql.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Shopify-Access-Token': stored.accessToken },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    }).catch((error: Error) => { throw new ConnectionError(`Shopify could not be reached: ${error.message}`, 502); });
    if (response.status === 401 && !retried401 && stored.authMode !== 'token') {
      retried401 = true;
      stored = await freshToken(stored, true);
      continue;
    }
    if (response.status === 401 || response.status === 403) {
      const text = await response.text().catch(() => '');
      throw new ConnectionError(response.status === 401
        ? 'Shopify rejected the access token: check it (or reconnect the store) in Sources.'
        : `Shopify denied access${text.includes('scope') ? ' (missing scope)' : ''}: grant the app the scopes this request needs.`, 403);
    }
    const body = await response.json().catch(() => null) as { data?: T; errors?: { message: string; extensions?: { code?: string } }[] | string; extensions?: { cost?: GraphqlCost } } | null;
    const errors = typeof body?.errors === 'string' ? [{ message: body.errors }] : body?.errors ?? [];
    const codes = errors.map((error) => error.extensions?.code ?? '').filter(Boolean);
    const cost = body?.extensions?.cost;
    if ((response.status === 429 || codes.includes('THROTTLED')) && attempt < 5) {
      const status = cost?.throttleStatus;
      const missing = Math.max(0, (cost?.requestedQueryCost ?? 100) - (status?.currentlyAvailable ?? 0));
      const wait = status?.restoreRate ? Math.ceil((missing / status.restoreRate) * 1000) : 2000 * (attempt + 1);
      await timing.sleep(Math.min(Math.max(wait, 250), 30_000));
      continue;
    }
    if (response.status >= 500 && attempt < 2) { await timing.sleep(1000 * (attempt + 1)); continue; }
    if (!response.ok && !body?.data) throw new ShopifyGraphqlError(`Shopify answered HTTP ${response.status}${errors[0] ? `: ${errors[0].message}` : ''}.`, codes, 502);
    if (errors.length && !body?.data) throw new ShopifyGraphqlError(errors.map((error) => error.message).join(' · ').slice(0, 1000), codes);
    return { data: (body?.data ?? {}) as T, ...(cost ? { cost } : {}), warnings: errors.map((error) => error.message) };
  }
}

const SHOP_QUERY = `query ServerHubShop { shop { name email currencyCode myshopifyDomain ianaTimezone primaryDomain { host } }
  currentAppInstallation { accessScopes { handle } } }`;

type ShopQuery = { shop: { name: string; email: string; currencyCode: string; myshopifyDomain: string; ianaTimezone: string; primaryDomain?: { host: string } };
  currentAppInstallation?: { accessScopes: { handle: string }[] } };

/** Reads the shop's name, currency and the scopes the app holds; records the result as the store's last check. */
export async function testShopifyConnection(environmentId: string, id: string): Promise<{ shop: ShopInfo; durationMs: number }> {
  const started = Date.now();
  const stored = loadStore(environmentId, id);
  try {
    const { data } = await shopifyGraphql<ShopQuery>(environmentId, id, SHOP_QUERY);
    const info: ShopInfo = {
      name: data.shop.name, email: data.shop.email, currency: data.shop.currencyCode, domain: data.shop.primaryDomain?.host ?? data.shop.myshopifyDomain,
      timezone: data.shop.ianaTimezone, scopes: data.currentAppInstallation?.accessScopes.map((scope) => scope.handle) ?? [],
    };
    recordCheck(stored, true, null, info);
    if (stored.autoName && info.name) saveSecrets(loadStore(environmentId, id), { name: info.name, autoName: false });
    return { shop: info, durationMs: Date.now() - started };
  } catch (error) {
    recordCheck(stored, false, (error as Error).message.slice(0, 500));
    throw error;
  }
}

/** Tests credentials before they are saved (token and client credentials modes). */
export async function testShopifyDraft(environmentId: string, input: unknown): Promise<{ shop: ShopInfo; durationMs: number }> {
  const secrets = validate(withCopiedCredentials(environmentId, input));
  if (secrets.authMode === 'oauth') throw new ConnectionError('OAuth stores are checked after the merchant approves the app.');
  const started = Date.now();
  let token = secrets.accessToken;
  if (secrets.authMode === 'client_credentials') {
    token = (await tokenRequest(secrets.shop, { grant_type: 'client_credentials', client_id: secrets.clientId, client_secret: secrets.clientSecret })).access_token!;
  }
  const response = await fetch(`https://${secrets.shop}/admin/api/${secrets.apiVersion}/graphql.json`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token }, body: JSON.stringify({ query: SHOP_QUERY }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT),
  }).catch((error: Error) => { throw new ConnectionError(`Shopify could not be reached: ${error.message}`, 502); });
  const body = await response.json().catch(() => null) as { data?: ShopQuery; errors?: unknown } | null;
  if (!response.ok || !body?.data?.shop) throw new ConnectionError(response.status === 401 ? 'Shopify rejected the access token.' : `Shopify answered HTTP ${response.status}.`, 400);
  const { shop } = body.data;
  return {
    shop: { name: shop.name, email: shop.email, currency: shop.currencyCode, domain: shop.primaryDomain?.host ?? shop.myshopifyDomain, timezone: shop.ianaTimezone,
      scopes: body.data.currentAppInstallation?.accessScopes.map((scope) => scope.handle) ?? [] },
    durationMs: Date.now() - started,
  };
}

// ── OAuth (authorization code grant) ─────────────────────────────────────────────

type PendingAuthorization = { environmentId: string; id: string; redirectUri: string; returnTo: string; expiresAt: number };
const pending = new Map<string, PendingAuthorization>();
export const OAUTH_CALLBACK_PATH = '/shopify-oauth/callback';

function validRedirect(value: unknown): string {
  if (typeof value !== 'string') throw new ConnectionError('The callback URL is required.');
  let url: URL;
  try { url = new URL(value); } catch { throw new ConnectionError('Invalid callback URL.'); }
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || !url.pathname.endsWith(OAUTH_CALLBACK_PATH) || url.search || url.username) {
    throw new ConnectionError(`The callback URL must be an https URL ending with ${OAUTH_CALLBACK_PATH}.`);
  }
  return url.toString();
}

function authorizeUrlFor(stored: Stored, redirectUri: string, returnTo: string): string {
  for (const [key, value] of pending) if (value.expiresAt < Date.now()) pending.delete(key);
  const state = randomBytes(24).toString('hex');
  pending.set(state, { environmentId: stored.environmentId, id: stored.id, redirectUri, returnTo, expiresAt: Date.now() + 10 * 60_000 });
  const query = new URLSearchParams({ client_id: appOf(stored).clientId, scope: stored.scopes, redirect_uri: redirectUri, state });
  return `https://${stored.shop}/admin/oauth/authorize?${query.toString()}`;
}

/** Stores saved without a domain, waiting for the merchant to install the app from Shopify (by store id). */
const awaitingInstall = new Map<string, { redirectUri: string; returnTo: string; expiresAt: number }>();
const INSTALL_WINDOW_MS = 24 * 3600_000;

/**
 * Starts the consent flow: returns the Shopify URL the browser opens. Without a store domain there is nothing to open
 * yet: the store waits (24 hours) for the app to be installed from Shopify, which calls the app URL with the domain.
 */
export function startShopifyAuthorization(environmentId: string, id: string, options: { redirectUri: unknown; returnTo: unknown; origin?: string }): { authorizeUrl: string | null } {
  const stored = loadStore(environmentId, id);
  // App credentials too: a store outside the app's organization, or one the app is not installed on yet, connects
  // through the merchant's approval (authorization code grant) with the same app.
  if (stored.authMode === 'token') throw new ConnectionError('This store uses an access token: nothing to approve.');
  if (stored.authMode === 'client_credentials' && !stored.shop) throw new ConnectionError('Give the store\'s myshopify.com name first.');
  const redirectUri = validRedirect(options.redirectUri);
  let returnTo = '';
  try {
    const url = new URL(typeof options.returnTo === 'string' ? options.returnTo : '');
    // Only back to the app that started the flow, never to another site.
    if (options.origin && url.origin === options.origin && ['http:', 'https:'].includes(url.protocol)) returnTo = url.toString();
  } catch { /* no return address: the callback answers with a small page */ }
  if (!stored.shop) {
    for (const [key, value] of awaitingInstall) if (value.expiresAt < Date.now()) awaitingInstall.delete(key);
    awaitingInstall.set(id, { redirectUri, returnTo, expiresAt: Date.now() + INSTALL_WINDOW_MS });
    return { authorizeUrl: null };
  }
  return { authorizeUrl: authorizeUrlFor(stored, redirectUri, returnTo) };
}

/** "Connect with Shopify" without any field: a store waiting for the install, named by Shopify when the merchant installs the app. */
export function inviteShopifyStore(environmentId: string, options: { redirectUri: unknown; returnTo: unknown; origin?: string }): { store: PublicShopifyConnection; installUrl: string } {
  const installUrl = shopifyInstallPage();
  if (!installUrl) throw new ConnectionError('Connecting without a store name needs the install page of this ServerHub\'s Shopify app (SHOPIFY_INSTALL_URL): ask the server administrator.', 409);
  const store = createShopifyConnection(environmentId, { authMode: 'oauth', platformApp: true, shop: '' });
  startShopifyAuthorization(environmentId, store.id, options);
  return { store, installUrl };
}

/**
 * The app URL: Shopify opens it with shop, timestamp and hmac when the merchant installs (or opens) the app. The HMAC
 * tells which saved app it is; a store waiting for its install takes the domain, then the usual consent flow starts.
 */
export function beginShopifyInstall(params: Record<string, string>, invitedId?: string): { authorizeUrl: string } | { returnTo: string; ok: boolean; message: string; id?: string; notFound?: boolean } {
  let shop: string;
  try { shop = normalizeShop(params.shop); } catch { return { returnTo: '', ok: false, message: 'Shopify did not say which store installs the app.' }; }
  if (!params.hmac || !params.timestamp || Math.abs(Date.now() / 1000 - Number(params.timestamp)) > 600) {
    return { returnTo: '', ok: false, message: 'This install link is not signed by Shopify, or expired: install the app again from Shopify.' };
  }
  const stores = (database().prepare("SELECT * FROM environment_shopify_connections ORDER BY created_at DESC").all() as Row[])
    .flatMap((item) => { try { return [fromRow(item)]; } catch { return []; } })
    .filter((item) => {
      if (item.authMode !== 'oauth' || !(item.shop === shop || (!item.shop && awaitingInstall.has(item.id)))) return false;
      try { return verifyShopifyHmac(params, appOf(item).clientSecret); } catch { return false; }
    });
  // The browser's invitation cookie names the store it started; else a store bound to this domain; else the only one waiting.
  const waitingStores = stores.filter((item) => !item.shop);
  const store = stores.find((item) => item.id === invitedId) ?? stores.find((item) => item.shop === shop) ?? (waitingStores.length === 1 ? waitingStores[0] : undefined);
  if (!store && waitingStores.length > 1) {
    return { returnTo: '', ok: false, message: 'Several stores wait for this app: start again from Sources in this browser (“Connect with Shopify”).' };
  }
  if (!store) {
    return { returnTo: '', ok: false, notFound: true, message: `To connect ${shop} to ServerHub, add it in Sources → Shopify with the client ID and secret of this app, then press Test connection.` };
  }
  const waiting = awaitingInstall.get(store.id);
  awaitingInstall.delete(store.id);
  if (store.shop === shop && (store.refreshToken || store.accessToken) && !waiting) {
    return { returnTo: '', ok: true, id: store.id, message: `${store.name} is already connected to ServerHub.` };
  }
  if (!waiting || waiting.expiresAt < Date.now()) {
    return { returnTo: '', ok: false, id: store.id, message: 'This store is not waiting for an install anymore: click “Login with Shopify” on it in Sources, then install the app again.' };
  }
  const bound = store.shop ? store : saveSecrets(store, { shop });
  return { authorizeUrl: authorizeUrlFor(bound, waiting.redirectUri, waiting.returnTo) };
}

/**
 * Shopify opens the App URL when "Install app" is pressed (and each time the app is opened). For a store connected
 * with app credentials, the signed request (HMAC with the app secret) names the shop. Already installed: ServerHub
 * fetches its token and the store is ready. Not installed yet: Shopify waits for the app to ask for the merchant's
 * approval, which installs it; the callback then fetches the token. Null when no such store uses this app.
 */
export async function confirmShopifyAppInstall(params: Record<string, string>, options: { redirectUri: string; returnTo: string }):
  Promise<{ authorizeUrl: string } | { ok: boolean; message: string; id: string } | null> {
  let shop: string;
  try { shop = normalizeShop(params.shop); } catch { return null; }
  if (!params.hmac || !params.timestamp || Math.abs(Date.now() / 1000 - Number(params.timestamp)) > 600) return null;
  const all = database().prepare("SELECT * FROM environment_shopify_connections ORDER BY created_at DESC").all() as Row[];
  const stores = all.flatMap((item) => { try { return [fromRow(item)]; } catch { return []; } })
    .filter((item) => item.authMode === 'client_credentials' && item.shop === shop && (() => { try { return verifyShopifyHmac(params, item.clientSecret); } catch { return false; } })());
  if (!stores.length) return null;
  const results = await Promise.all(stores.map(async (store) => {
    try { await testShopifyConnection(store.environmentId, store.id); return { ok: true as const, store }; }
    catch (error) { return { ok: false as const, store, error: (error as Error).message }; }
  }));
  const connected = results.find((item) => item.ok);
  if (connected) return { ok: true, id: connected.store.id, message: `${connected.store.name} is connected to ServerHub.` };
  const first = results[0];
  if (/not installed|app_not_installed|shop_not_permitted|same organization/i.test(first.error ?? '')) {
    let redirectUri: string;
    try { redirectUri = validRedirect(options.redirectUri); } catch (error) { return { ok: false, id: first.store.id, message: (error as Error).message }; }
    return { authorizeUrl: authorizeUrlFor(first.store, redirectUri, options.returnTo) };
  }
  return { ok: false, id: first.store.id, message: first.error ?? 'Shopify did not give a token for this store.' };
}

/** Shopify's signature of a callback: HMAC-SHA256 (hex) of the other parameters sorted by name, as `key=value` joined by `&`. */
export function verifyShopifyHmac(params: Record<string, string>, secret: string): boolean {
  const { hmac, signature: _signature, ...rest } = params;
  if (!hmac || !/^[a-f0-9]{64}$/i.test(hmac)) return false;
  const keys = Object.keys(rest).sort();
  // Signed as received (decoded) by most libraries, URL-encoded by others: either form is accepted.
  const messages = [keys.map((key) => `${key}=${rest[key]}`).join('&'), new URLSearchParams(keys.map((key): [string, string] => [key, rest[key]])).toString()];
  const given = Buffer.from(hmac, 'hex');
  return messages.some((message) => {
    const expected = createHmac('sha256', secret).update(message).digest();
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

/** Completes the consent flow; returns where to send the browser and the outcome. */
export async function completeShopifyAuthorization(params: Record<string, string>): Promise<{ returnTo: string; ok: boolean; message: string; id?: string }> {
  const authorization = params.state ? pending.get(params.state) : undefined;
  if (!authorization || authorization.expiresAt < Date.now()) return { returnTo: '', ok: false, message: 'This authorization link expired or was already used: start again from Sources.' };
  pending.delete(params.state);
  const fail = (message: string) => ({ returnTo: authorization.returnTo, ok: false, message, id: authorization.id });
  let stored: Stored;
  try { stored = loadStore(authorization.environmentId, authorization.id); } catch { return fail('The store was removed meanwhile.'); }
  if (params.error) return fail(params.error_description || 'The authorization was declined.');
  if (params.shop !== stored.shop) return fail('Shopify answered for another store.');
  let app: { clientId: string; clientSecret: string };
  try { app = appOf(stored); } catch (error) { return fail((error as Error).message); }
  if (!verifyShopifyHmac(params, app.clientSecret)) return fail('The callback signature is invalid: check the client secret.');
  if (!params.code) return fail('Shopify sent no authorization code.');
  try {
    const token = await tokenRequest(stored.shop, { client_id: app.clientId, client_secret: app.clientSecret, code: params.code, expiring: '1' });
    // A store saved with app credentials now holds the merchant's approval: it renews it with the refresh token
    // (expiring offline tokens, required for apps created since December 2026), whatever the app's organization.
    const saved = saveSecrets(stored, {
      authMode: 'oauth',
      accessToken: token.access_token!, accessTokenExpiresAt: expiry(token.expires_in),
      refreshToken: token.refresh_token ?? '', refreshTokenExpiresAt: expiry(token.refresh_token_expires_in), grantedScopes: token.scope ?? '',
    });
    const missing = stored.scopes.split(',').filter((scope) => !(token.scope ?? '').split(',').some((granted) => granted === scope || granted === scope.replace(/^read_/, 'write_')));
    await testShopifyConnection(saved.environmentId, saved.id).catch(() => undefined);
    return { returnTo: authorization.returnTo, ok: true, id: stored.id,
      message: `${stored.name} is connected to ServerHub${missing.length ? `, without ${missing.join(', ')}` : ''}.` };
  } catch (error) {
    return fail((error as Error).message);
  }
}

// ── Cache shared by Graph nodes ─────────────────────────────────────────────────

const cache = new Map<string, { at: number; value: unknown }>();
export function shopifyCacheGet<T>(id: string, key: string, ttlSeconds: number): T | undefined {
  const entry = cache.get(`${id}\n${key}`);
  return entry && Date.now() - entry.at < ttlSeconds * 1000 ? entry.value as T : undefined;
}
export function shopifyCacheSet(id: string, key: string, value: unknown): void {
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  cache.set(`${id}\n${key}`, { at: Date.now(), value });
}
export function clearShopifyCache(id?: string): void {
  for (const key of [...cache.keys()]) if (!id || key.startsWith(`${id}\n`)) cache.delete(key);
}

