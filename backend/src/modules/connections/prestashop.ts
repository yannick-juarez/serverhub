import { environmentFetch } from './network';
import fs from 'fs/promises';
import path from 'path';
import { getDb } from '../storage/db';
import { decryptCredentials, encryptCredentials } from './credentials';
import { ConnectionError, createDbConnection, requireDbConnection, type PublicDbConnection } from './connections.service';
import { runReadOnlySql } from '../database/database.service';
import { newId } from '../storage/ids';

/**
 * PrestaShop stores of an environment, read two ways:
 * - `api`: the shop's Webservice (URL + key), works anywhere, runs PHP for every request;
 * - `database`: SQL straight on the shop's MySQL database (a database connection of Sources), much faster,
 *   with the table prefix and optionally the site root (to detect the settings and locate product images).
 */
export type PrestashopMode = 'api' | 'database';
type Secrets = {
  name: string;
  mode: PrestashopMode;
  /** Public address of the shop (required by the API; in database mode, used for product links and images). */
  url: string;
  apiKey: string;
  dbConnectionId: string;
  /** Database name, when the connection has none or another one. */
  database: string;
  prefix: string;
  /** Language of names (order states, products, countries); 0 = the shop's default. */
  languageId: number;
  /** Multistore: the shop read (its orders, customers, prices, stock and settings); 0 = every shop, settings of the default. */
  shopId?: number;
  /** Shop root folder on this server (e.g. /var/www/prestashop), optional. */
  siteRoot: string;
};
export type PrestashopShop = { id: number; name: string; groupId: number; active: boolean };
export type PrestashopLanguage = { id: number; name: string; iso: string; active: boolean };
export type PrestashopInfo = {
  name: string; version: string; currency: string; languageId: number; orders: number | null; shops?: PrestashopShop[]; languages?: PrestashopLanguage[];
};
export type PublicPrestashopConnection = {
  id: string; name: string; mode: PrestashopMode; url: string; hasApiKey: boolean; dbConnectionId: string; database: string; prefix: string;
  languageId: number; shopId: number; siteRoot: string; shopInfo: PrestashopInfo | null;
  lastCheck: { at: string; success: boolean; error: string | null } | null; created_at: string; updated_at: string;
};
type Row = { id: string; environment_id: string; config: string; shop_info: string | null; created_at: string; updated_at: string;
  checked_at: string | null; check_success: number | null; check_error: string | null };
export type PrestashopTarget = Secrets & { id: string; environmentId: string };

const REQUEST_TIMEOUT = 30_000;
const PREFIX_PATTERN = /^[A-Za-z0-9_]{0,32}$/;

let initialized: ReturnType<typeof getDb> | undefined;
function database() {
  const db = getDb();
  if (initialized !== db) {
    db.exec(`CREATE TABLE IF NOT EXISTS environment_prestashop_connections (
      id TEXT PRIMARY KEY, environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
      config TEXT NOT NULL, shop_info TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      checked_at TEXT, check_success INTEGER, check_error TEXT
    );
    CREATE INDEX IF NOT EXISTS environment_prestashop_connections_scope ON environment_prestashop_connections(environment_id);`);
    initialized = db;
  }
  return db;
}
const context = (environmentId: string, id: string) => `prestashop:${environmentId}:${id}`;

function decode(row: Row): PrestashopTarget {
  try { return { ...(decryptCredentials(row.config, context(row.environment_id, row.id)) as Secrets), id: row.id, environmentId: row.environment_id }; }
  catch { throw new ConnectionError('The saved credentials of this PrestaShop store cannot be decrypted (the credential key changed). Remove it and add it again.', 409); }
}
function toPublic(row: Row): PublicPrestashopConnection {
  const stored = decode(row);
  return {
    id: row.id, name: stored.name, mode: stored.mode, url: stored.url, hasApiKey: Boolean(stored.apiKey), dbConnectionId: stored.dbConnectionId,
    database: stored.database, prefix: stored.prefix, languageId: stored.languageId, shopId: stored.shopId ?? 0, siteRoot: stored.siteRoot,
    shopInfo: row.shop_info ? JSON.parse(row.shop_info) as PrestashopInfo : null,
    lastCheck: row.checked_at ? { at: row.checked_at, success: row.check_success === 1, error: row.check_error } : null,
    created_at: row.created_at, updated_at: row.updated_at,
  };
}

/** The shop's base address: "shop.example.com", "https://shop.example.com/" or ".../api" all give https://shop.example.com. */
export function normalizeShopUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return '';
  let text = value.trim();
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
  let url: URL;
  try { url = new URL(text); } catch { throw new ConnectionError('Invalid shop address.'); }
  if (url.username || url.password) throw new ConnectionError('Put the webservice key in its own field, not in the address.');
  const pathname = url.pathname.replace(/\/+$/, '').replace(/\/api$/i, '');
  return `${url.protocol}//${url.host}${pathname}`;
}

const INPUT_FIELDS = ['name', 'mode', 'url', 'apiKey', 'dbConnectionId', 'database', 'prefix', 'languageId', 'shopId', 'siteRoot'];
async function validate(environmentId: string, value: unknown, previous?: Secrets): Promise<Secrets> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ConnectionError('The PrestaShop store must be an object.');
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((field) => !INPUT_FIELDS.includes(field))) throw new ConnectionError('Unsupported PrestaShop field.');
  const text = (field: keyof Secrets, max: number) => {
    const raw = input[field] ?? previous?.[field] ?? '';
    if (typeof raw !== 'string' || raw.length > max || raw.includes('\0')) throw new ConnectionError(`Invalid ${field}.`);
    return raw.trim();
  };
  const mode = input.mode ?? previous?.mode ?? 'api';
  if (mode !== 'api' && mode !== 'database') throw new ConnectionError('Mode must be api or database.');
  const url = normalizeShopUrl(input.url ?? previous?.url);
  const rawKey = input.apiKey;
  if (rawKey !== undefined && (typeof rawKey !== 'string' || rawKey.length > 200)) throw new ConnectionError('Invalid apiKey.');
  const apiKey = mode === 'api' ? (typeof rawKey === 'string' && rawKey.trim() ? rawKey.trim() : previous?.apiKey ?? '') : '';
  if (mode === 'api') {
    if (!url) throw new ConnectionError('The shop address is required.');
    if (!/^[A-Za-z0-9]{16,64}$/.test(apiKey)) throw new ConnectionError('Paste the webservice key (32 letters and digits, from Advanced Parameters → Webservice).');
  }
  const dbConnectionId = mode === 'database' ? text('dbConnectionId', 100) : '';
  if (mode === 'database') {
    if (!dbConnectionId) throw new ConnectionError('Choose the database connection of the shop.');
    const connection = await requireDbConnection(dbConnectionId, environmentId);
    if (connection.engine !== 'mysql') throw new ConnectionError('PrestaShop runs on MySQL / MariaDB: choose a MySQL connection.');
  }
  const prefix = input.prefix === undefined && previous ? previous.prefix : typeof input.prefix === 'string' ? input.prefix.trim() : 'ps_';
  if (!PREFIX_PATTERN.test(prefix)) throw new ConnectionError('The table prefix may only hold letters, digits and _ (e.g. ps_).');
  const languageId = Number(input.languageId ?? previous?.languageId ?? 0);
  if (!Number.isInteger(languageId) || languageId < 0 || languageId > 10_000) throw new ConnectionError('Invalid languageId.');
  const shopId = Number(input.shopId ?? previous?.shopId ?? 0);
  if (!Number.isInteger(shopId) || shopId < 0 || shopId > 100_000) throw new ConnectionError('Invalid shopId.');
  // The name is how the store appears in ServerHub: required.
  const name = text('name', 200);
  if (!name) throw new ConnectionError('Give the store a name: it is how it appears in ServerHub.');
  return { name, mode, url, apiKey, dbConnectionId, database: mode === 'database' ? text('database', 255) : '', prefix, languageId, shopId, siteRoot: text('siteRoot', 1000) };
}

function rows(environmentId: string): Row[] {
  return database().prepare('SELECT * FROM environment_prestashop_connections WHERE environment_id = ? ORDER BY created_at').all(environmentId) as Row[];
}
function row(environmentId: string, id: string): Row {
  const found = database().prepare('SELECT * FROM environment_prestashop_connections WHERE id = ? AND environment_id = ?').get(id, environmentId) as Row | undefined;
  if (!found) throw new ConnectionError('PrestaShop store not found in this environment.', 404);
  return found;
}

export function listPrestashopConnections(environmentId: string): { stores: PublicPrestashopConnection[]; unreadable: { id: string; created_at: string }[] } {
  const stores: PublicPrestashopConnection[] = [];
  const unreadable: { id: string; created_at: string }[] = [];
  for (const item of rows(environmentId)) {
    try { stores.push(toPublic(item)); } catch { unreadable.push({ id: item.id, created_at: item.created_at }); }
  }
  return { stores, unreadable };
}
export function getPrestashopConnection(environmentId: string, id: string): PublicPrestashopConnection {
  return toPublic(row(environmentId, id));
}
/** Credentials included: for the Graph readers only, never sent to the browser. */
export function prestashopTarget(environmentId: string, id: string): PrestashopTarget {
  return decode(row(environmentId, id));
}
export async function createPrestashopConnection(environmentId: string, input: unknown): Promise<PublicPrestashopConnection> {
  const secrets = await validate(environmentId, input);
  const id = newId();
  const now = new Date().toISOString();
  database().prepare('INSERT INTO environment_prestashop_connections (id, environment_id, config, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, environmentId, encryptCredentials(secrets, context(environmentId, id)), now, now);
  return getPrestashopConnection(environmentId, id);
}
export async function updatePrestashopConnection(environmentId: string, id: string, input: unknown): Promise<PublicPrestashopConnection> {
  const current = row(environmentId, id);
  const secrets = await validate(environmentId, input, decode(current));
  const result = database().prepare(`UPDATE environment_prestashop_connections SET config = ?, updated_at = ?, checked_at = NULL, check_success = NULL, check_error = NULL
    WHERE id = ? AND environment_id = ? AND config = ?`)
    .run(encryptCredentials(secrets, context(environmentId, id)), new Date().toISOString(), id, environmentId, current.config);
  if (!result.changes) throw new ConnectionError('This store changed meanwhile; reload before editing.', 409);
  clearPrestashopCache(id);
  return getPrestashopConnection(environmentId, id);
}
export function deletePrestashopConnection(environmentId: string, id: string): void {
  const result = database().prepare('DELETE FROM environment_prestashop_connections WHERE id = ? AND environment_id = ?').run(id, environmentId);
  if (!result.changes) throw new ConnectionError('PrestaShop store not found in this environment.', 404);
  clearPrestashopCache(id);
}

// ── Webservice ───────────────────────────────────────────────────────────────────

/**
 * One GET on the Webservice, as JSON. The key goes in Basic authentication; servers that drop that header
 * (PHP as CGI) are retried with ws_key in the address.
 */
export async function prestashopApi(target: Pick<PrestashopTarget, 'url' | 'apiKey' | 'shopId' | 'environmentId'>, resource: string, params: Record<string, string> = {}): Promise<Record<string, unknown>> {
  const build = (withKey: boolean) => {
    const url = new URL(`${target.url}/api/${resource}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    // Multistore: the shop's context (its names, prices, stock and settings).
    if (target.shopId && !url.searchParams.has('id_shop')) url.searchParams.set('id_shop', String(target.shopId));
    url.searchParams.set('output_format', 'JSON');
    if (withKey) url.searchParams.set('ws_key', target.apiKey);
    return url;
  };
  const headers = { Accept: 'application/json', Authorization: `Basic ${Buffer.from(`${target.apiKey}:`).toString('base64')}`, 'Io-Format': 'JSON' };
  const send = (url: URL) => environmentFetch(target.environmentId, url, { headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT) })
    .catch((error: Error) => { throw new ConnectionError(`The shop could not be reached: ${error.message}`, 502); });
  let response = await send(build(false));
  if (response.status === 401) response = await send(build(true));
  const text = await response.text();
  if (response.status === 401) throw new ConnectionError('The shop refused the webservice key: check it, and that the Webservice is enabled.', 400);
  if (response.status === 403 || response.status === 405) throw new ConnectionError(`The webservice key has no read permission on “${resource}”: tick GET for it in Advanced Parameters → Webservice.`, 400);
  if (response.status === 404 && !text.trim().startsWith('{')) throw new ConnectionError('No PrestaShop Webservice at this address (or URL rewriting is off: enable friendly URLs, or check the address).', 400);
  if (!response.ok && response.status !== 404) throw new ConnectionError(`The shop answered HTTP ${response.status}.`, 502);
  if (!text.trim() || text.trim() === '[]') return {};
  try { return JSON.parse(text) as Record<string, unknown>; }
  catch { throw new ConnectionError('The shop did not answer in JSON: is this a PrestaShop 1.6.1+ Webservice?', 502); }
}

/** A multilingual Webservice field: plain text, or [{ id, value }] by language. */
export function langValue(value: unknown, languageId: number): string {
  if (Array.isArray(value)) {
    const entries = value as { id?: string | number; value?: string }[];
    return String((entries.find((entry) => Number(entry.id) === languageId) ?? entries[0])?.value ?? '');
  }
  return value === null || value === undefined ? '' : String(value);
}

// ── Database ─────────────────────────────────────────────────────────────────────

/**
 * Configuration rows of a shop, most general first so that the shop's own values win when read into an object:
 * global (no shop, no group), then its shop group's, then its own.
 */
export function configurationScope(prefix: string, shopId: number, alias = ''): string {
  const a = alias ? `${alias}.` : '';
  const group = `(SELECT g.id_shop_group FROM ${prefix}shop g WHERE g.id_shop = ${shopId})`;
  return `((${a}id_shop IS NULL AND (${a}id_shop_group IS NULL OR ${a}id_shop_group = ${group})) OR ${a}id_shop = ${shopId})
    ORDER BY ${a}id_shop IS NOT NULL, ${a}id_shop_group IS NOT NULL`;
}

/** A MySQL string literal (quotes and backslashes escaped), for the few values a query cannot take as numbers. */
export function sqlString(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/\0/g, '')}'`;
}
export async function prestashopSql(target: PrestashopTarget, sql: string, maxRows = 100_000): Promise<Record<string, unknown>[]> {
  const result = await runReadOnlySql({ dbId: target.dbConnectionId, environmentId: target.environmentId, database: target.database || undefined, sql, maxRows })
    .catch((error: Error) => {
      const missing = /doesn't exist|ER_NO_SUCH_TABLE/i.exec(error.message);
      throw new ConnectionError(missing ? `${error.message} — check the table prefix (${target.prefix || 'none'}) and the database name.` : error.message, 400);
    });
  return result.rows;
}

/** The shop's settings read in its configuration table (database mode) or through the Webservice. */
async function readInfo(target: PrestashopTarget): Promise<PrestashopInfo> {
  const names = ['PS_SHOP_NAME', 'PS_VERSION_DB', 'PS_LANG_DEFAULT', 'PS_CURRENCY_DEFAULT'];
  if (target.mode === 'database') {
    const p = target.prefix;
    const shops = await prestashopSql(target, `SELECT id_shop, name, id_shop_group, active FROM ${p}shop WHERE deleted = 0 ORDER BY id_shop`)
      .then((items) => items.map((item) => ({ id: Number(item.id_shop), name: String(item.name ?? ''), groupId: Number(item.id_shop_group) || 0, active: Number(item.active) === 1 })))
      .catch(() => [] as PrestashopShop[]);
    if (target.shopId && shops.length && !shops.some((shop) => shop.id === target.shopId)) {
      throw new ConnectionError(`No shop ${target.shopId} in this PrestaShop: ${shops.map((shop) => `${shop.id} (${shop.name})`).join(', ')}.`);
    }
    const settings = Object.fromEntries((await prestashopSql(target, `SELECT name, value FROM ${p}configuration WHERE name IN (${names.map(sqlString).join(', ')})
        AND ${configurationScope(p, target.shopId || 1)}`)).map((item) => [String(item.name), String(item.value ?? '')]));
    const currency = settings.PS_CURRENCY_DEFAULT ? (await prestashopSql(target, `SELECT iso_code FROM ${p}currency WHERE id_currency = ${Number(settings.PS_CURRENCY_DEFAULT) || 0}`))[0]?.iso_code : '';
    const count = (await prestashopSql(target, `SELECT COUNT(*) AS n FROM ${p}orders${target.shopId ? ` WHERE id_shop = ${target.shopId}` : ''}`))[0]?.n;
    const languages = await prestashopSql(target, `SELECT id_lang, name, iso_code, active FROM ${p}lang ORDER BY id_lang`)
      .then((items) => items.map((item) => ({ id: Number(item.id_lang), name: String(item.name ?? ''), iso: String(item.iso_code ?? ''), active: Number(item.active) === 1 })))
      .catch(() => [] as PrestashopLanguage[]);
    return { name: settings.PS_SHOP_NAME ?? '', version: settings.PS_VERSION_DB ?? '', currency: String(currency ?? ''), languageId: Number(settings.PS_LANG_DEFAULT) || 1,
      orders: count === undefined ? null : Number(count), shops, languages };
  }
  const body = await prestashopApi(target, 'configurations', { display: '[name,value]', 'filter[name]': `[${names.join('|')}]` });
  const settings = Object.fromEntries(((body.configurations ?? []) as { name: string; value: string }[]).map((item) => [item.name, item.value ?? '']));
  let currency = '';
  if (settings.PS_CURRENCY_DEFAULT) {
    const found = await prestashopApi(target, 'currencies', { display: '[id,iso_code]', 'filter[id]': `[${Number(settings.PS_CURRENCY_DEFAULT) || 0}]` }).catch(() => ({}));
    currency = String(((found as { currencies?: { iso_code?: string }[] }).currencies ?? [])[0]?.iso_code ?? '');
  }
  // Orders are what the nodes read first: a key without that permission fails here rather than in a graph.
  await prestashopApi(target, 'orders', { display: '[id]', limit: '1' });
  // The shops of a multistore (needs GET on "shops"; without it, the shop id is typed by hand).
  const shops = await prestashopApi({ ...target, shopId: 0 }, 'shops', { display: '[id,name,id_shop_group,active]' })
    .then((found) => ((found.shops ?? []) as { id: number | string; name?: string; id_shop_group?: number | string; active?: number | string }[])
      .map((item) => ({ id: Number(item.id), name: String(item.name ?? ''), groupId: Number(item.id_shop_group) || 0, active: String(item.active ?? '1') === '1' })))
    .catch(() => [] as PrestashopShop[]);
  // The languages (needs GET on "languages"; without it, the language id is typed by hand).
  const languages = await prestashopApi(target, 'languages', { display: '[id,name,iso_code,active]' })
    .then((found) => ((found.languages ?? []) as { id: number | string; name?: string; iso_code?: string; active?: number | string }[])
      .map((item) => ({ id: Number(item.id), name: String(item.name ?? ''), iso: String(item.iso_code ?? ''), active: String(item.active ?? '1') === '1' })))
    .catch(() => [] as PrestashopLanguage[]);
  return { name: settings.PS_SHOP_NAME ?? '', version: settings.PS_VERSION_DB ?? '', currency, languageId: Number(settings.PS_LANG_DEFAULT) || 1, orders: null, shops, languages };
}

export async function testPrestashopConnection(environmentId: string, id: string): Promise<{ shop: PrestashopInfo; durationMs: number }> {
  const started = Date.now();
  const stored = row(environmentId, id);
  const record = (success: boolean, error: string | null, info?: PrestashopInfo) => database().prepare(`UPDATE environment_prestashop_connections
    SET checked_at = ?, check_success = ?, check_error = ?, shop_info = COALESCE(?, shop_info) WHERE id = ? AND environment_id = ?`)
    .run(new Date().toISOString(), Number(success), error, info ? JSON.stringify(info) : null, id, environmentId);
  try {
    const info = await readInfo(decode(stored));
    record(true, null, info);
    return { shop: info, durationMs: Date.now() - started };
  } catch (error) {
    record(false, (error as Error).message.slice(0, 500));
    throw error;
  }
}
export async function testPrestashopDraft(environmentId: string, input: unknown): Promise<{ shop: PrestashopInfo; durationMs: number }> {
  const started = Date.now();
  // A draft is tested before it is named (the shop's own name is then offered as the name).
  const named = input && typeof input === 'object' && !Array.isArray(input) && !(input as { name?: unknown }).name ? { ...input, name: 'Draft' } : input;
  const secrets = await validate(environmentId, named);
  return { shop: await readInfo({ ...secrets, id: 'draft', environmentId }), durationMs: Date.now() - started };
}

// ── Site root ─────────────────────────────────────────────────────────────────────

type Detected = { version: '1.7+' | '1.6'; host: string; port: number; database: string; user: string; password: string; prefix: string; imagesFolder: string | null };

/** Reads the database settings of a shop installed on this server (app/config/parameters.php, or config/settings.inc.php for 1.6). */
async function readSiteRoot(siteRoot: string): Promise<Detected & { root: string }> {
  if (!path.isAbsolute(siteRoot)) throw new ConnectionError('Use the absolute path of the shop folder (e.g. /var/www/prestashop).');
  const root = await fs.realpath(siteRoot).catch(() => { throw new ConnectionError('This folder does not exist on the server.'); });
  const read = (file: string) => fs.readFile(path.join(root, file), 'utf8').catch(() => null);
  const images = await fs.stat(path.join(root, 'img', 'p')).then((stat) => stat.isDirectory() ? path.join(root, 'img', 'p') : null).catch(() => null);
  const modern = await read('app/config/parameters.php');
  if (modern) {
    const value = (key: string) => new RegExp(`['"]${key}['"]\\s*=>\\s*(?:'((?:[^'\\\\]|\\\\.)*)'|"((?:[^"\\\\]|\\\\.)*)"|(\\d+)|NULL|null)`, 'i').exec(modern);
    const pick = (key: string) => { const match = value(key); return match ? (match[1] ?? match[2] ?? match[3] ?? '').replace(/\\(.)/g, '$1') : ''; };
    const [host, hostPort] = pick('database_host').split(':');
    return { root, version: '1.7+', host: host || '127.0.0.1', port: Number(pick('database_port') || hostPort) || 3306, database: pick('database_name'),
      user: pick('database_user'), password: pick('database_password'), prefix: pick('database_prefix'), imagesFolder: images };
  }
  const legacy = await read('config/settings.inc.php');
  if (legacy) {
    const pick = (key: string) => (new RegExp(`define\\(\\s*['"]${key}['"]\\s*,\\s*['"]((?:[^'"\\\\]|\\\\.)*)['"]`).exec(legacy)?.[1] ?? '').replace(/\\(.)/g, '$1');
    const [host, hostPort] = pick('_DB_SERVER_').split(':');
    return { root, version: '1.6', host: host || '127.0.0.1', port: Number(hostPort) || 3306, database: pick('_DB_NAME_'), user: pick('_DB_USER_'),
      password: pick('_DB_PASSWD_'), prefix: pick('_DB_PREFIX_'), imagesFolder: images };
  }
  throw new ConnectionError('No PrestaShop settings in this folder (app/config/parameters.php or config/settings.inc.php): choose the shop\'s root folder.');
}

/**
 * Detects the database settings from the site root; with `createConnection`, also saves them as a MySQL connection of
 * Sources (the password goes straight from the file to the encrypted connection, never to the browser).
 */
export async function detectPrestashopSiteRoot(environmentId: string, input: { siteRoot?: unknown; createConnection?: unknown; name?: unknown }):
  Promise<{ siteRoot: string; version: string; host: string; port: number; database: string; user: string; prefix: string; imagesFolder: string | null; connection?: PublicDbConnection }> {
  if (typeof input.siteRoot !== 'string' || !input.siteRoot.trim()) throw new ConnectionError('The shop folder is required.');
  const detected = await readSiteRoot(input.siteRoot.trim());
  const { password, root, ...visible } = detected;
  let connection: PublicDbConnection | undefined;
  if (input.createConnection === true) {
    if (!detected.database || !detected.user) throw new ConnectionError('The shop settings name no database or user.');
    const local = ['localhost', '127.0.0.1', '::1'].includes(detected.host);
    connection = await createDbConnection({
      name: typeof input.name === 'string' && input.name.trim() ? `${input.name.trim().slice(0, 180)} (PrestaShop)` : `PrestaShop ${detected.database}`,
      engine: 'mysql', host: detected.host === 'localhost' ? '127.0.0.1' : detected.host, port: detected.port, username: detected.user, password,
      default_database: detected.database, tls: local ? 'disabled' : 'verify',
    }, environmentId);
  }
  return { ...visible, siteRoot: root, ...(connection ? { connection } : {}) };
}

// ── Cache shared by Graph nodes ─────────────────────────────────────────────────

const cache = new Map<string, { at: number; value: unknown }>();
export function prestashopCacheGet<T>(id: string, key: string, ttlSeconds: number): T | undefined {
  const entry = cache.get(`${id}\n${key}`);
  return entry && Date.now() - entry.at < ttlSeconds * 1000 ? entry.value as T : undefined;
}
export function prestashopCacheSet(id: string, key: string, value: unknown): void {
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  cache.set(`${id}\n${key}`, { at: Date.now(), value });
}
export function clearPrestashopCache(id?: string): void {
  for (const key of [...cache.keys()]) if (!id || key.startsWith(`${id}\n`)) cache.delete(key);
}
