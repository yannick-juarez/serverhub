import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';

// The Webservice is answered by a fake shop; database mode runs only against a disposable MySQL named by
// PRESTASHOP_TEST_MYSQL=host:port (root without password), where the test creates and drops its own database.
const originalCwd = process.cwd();
const temporaryDirectory = realpathSync(mkdtempSync(path.join(tmpdir(), 'serverhub-prestashop-test-')));
const filesRoot = path.join(temporaryDirectory, 'files');
const siteRoot = path.join(filesRoot, 'shop');
mkdirSync(path.join(siteRoot, 'app', 'config'), { recursive: true });
mkdirSync(path.join(siteRoot, 'img', 'p'), { recursive: true });
process.chdir(temporaryDirectory);
const MYSQL = process.env.PRESTASHOP_TEST_MYSQL ?? '';
const DATABASE = `serverhub_ps_test_${process.pid}`;

let server: Server;
let origin: string;
let secret: string;
let closeDb: () => void;
let environmentId: string;
let prestashop: typeof import('../src/modules/connections/prestashop');
const errors: unknown[] = [];
const originalFetch = globalThis.fetch;
type Call = { url: URL; authorization: string | null };
let calls: Call[] = [];
let handler: (call: Call) => { status?: number; json?: unknown } = () => ({ status: 404 });

before(async () => {
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.hostname !== 'shop.example.test') return originalFetch(input, init);
    const call = { url, authorization: new Headers(init?.headers).get('Authorization') };
    calls.push(call);
    const answer = handler(call);
    return new Response(answer.json === undefined ? '' : JSON.stringify(answer.json), { status: answer.status ?? 200, headers: { 'Content-Type': 'application/json' } });
  };
  const { graphsRouter } = await import('../src/modules/graphs/graphs.routes');
  const { connectionsRouter } = await import('../src/modules/connections/connections.routes');
  const { config } = await import('../src/config/env');
  const { requireAuth } = await import('../src/middleware/auth');
  const { requireEnvironment } = await import('../src/middleware/environment');
  const { createUser } = await import('../src/modules/users/users.service');
  const environments = await import('../src/modules/environments/environments.service');
  prestashop = await import('../src/modules/connections/prestashop');
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  secret = config.jwt.secret;
  environments.getPrimaryEnvironmentId();
  await createUser('Alice', 'password', 'none');
  environmentId = environments.createEnvironment({ username: 'Alice', is_admin: true }, { name: 'Env PS', description: '', color: '#3b82f6', banner: null, apps: null }).id;
  const app = express();
  app.use(express.json());
  app.use('/api/graphs', requireAuth, requireEnvironment, graphsRouter);
  app.use('/api/connections', connectionsRouter);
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
  if (MYSQL) {
    const mysql = await import('mysql2/promise');
    const [host, port] = MYSQL.split(':');
    const connection = await mysql.createConnection({ host, port: Number(port), user: 'root' });
    await connection.query(`DROP DATABASE IF EXISTS ${DATABASE}`);
    await connection.end();
  }
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
  assert.deepEqual(errors, []);
});
beforeEach(() => { calls = []; prestashop.clearPrestashopCache(); });

async function call<T>(route: string, method = 'GET', body?: unknown, expected = 200, admin = false): Promise<T> {
  const response = await originalFetch(`${origin}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Environment-Id': environmentId, Authorization: `Bearer ${jwt.sign({ username: admin ? 'admin' : 'alice', is_admin: admin }, secret)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json() as { data: T; error?: string };
  assert.equal(response.status, expected, payload.error);
  return payload.data;
}
type Store = { id: string; name: string; mode: string; url: string; hasApiKey: boolean; prefix: string; shopId: number; shopInfo: { name: string; version: string; currency: string; orders: number | null } | null };
type RunResult = { nodes: Record<string, { status: string; error?: string; warnings?: string[]; output?: { type: string; label?: string; rows: Record<string, unknown>[]; total: number } }> };
const node = (id: string, kind: string, config: Record<string, unknown> = {}) => ({ id, kind, x: 0, y: 0, config });
const wire = (from: string, fromPin: string, to: string, toPin: string) => ({ id: `${from}-${to}-${toPin}`, from, fromPin, to, toPin });
const KEY = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ123456';

test('site root: the database settings of parameters.php are detected and saved as a MySQL connection, the password never shown', async () => {
  writeFileSync(path.join(siteRoot, 'app', 'config', 'parameters.php'), `<?php return array (
  'parameters' => array (
    'database_host' => '127.0.0.1',
    'database_port' => '3307',
    'database_name' => 'shop_db',
    'database_user' => 'shop_user',
    'database_password' => 'p\\'ass',
    'database_prefix' => 'ps_',
  ),
);`);
  await call('/connections/prestashop/detect', 'POST', { siteRoot }, 403);
  await call('/connections/prestashop/detect', 'POST', { siteRoot: filesRoot }, 400, true);
  const detected = await call<Record<string, unknown> & { connection?: { db_id: string; host: string; port: number; default_database: string; tls: string } }>(
    '/connections/prestashop/detect', 'POST', { siteRoot, createConnection: true, name: 'Boutique' }, 200, true);
  assert.deepEqual([detected.version, detected.host, detected.port, detected.database, detected.user, detected.prefix, detected.imagesFolder],
    ['1.7+', '127.0.0.1', 3307, 'shop_db', 'shop_user', 'ps_', path.join(siteRoot, 'img', 'p')]);
  assert.ok(!JSON.stringify(detected).includes("p'ass"), 'the password stays on the server');
  assert.deepEqual([detected.connection!.host, detected.connection!.port, detected.connection!.default_database, detected.connection!.tls], ['127.0.0.1', 3307, 'shop_db', 'disabled']);
});

test('Webservice: key checked, Basic auth then ws_key fallback, orders with states, customers, addresses and lines; ready outputs', async () => {
  const lists: Record<string, unknown[]> = {
    configurations: [{ name: 'PS_SHOP_NAME', value: 'Ma Boutique' }, { name: 'PS_VERSION_DB', value: '8.1.7' }, { name: 'PS_LANG_DEFAULT', value: '1' }, { name: 'PS_CURRENCY_DEFAULT', value: '1' }],
    currencies: [{ id: 1, iso_code: 'EUR' }],
    order_states: [
      { id: 4, name: [{ id: '1', value: 'Expédié' }], paid: '1', shipped: '1', delivery: '0' },
      { id: 6, name: [{ id: '1', value: 'Annulé' }], paid: '0', shipped: '0', delivery: '0' },
    ],
    customers: [{ id: 7, firstname: 'Jeanne', lastname: 'Martin', email: 'jeanne@example.test', company: '' }],
    addresses: [{ id: 70, id_customer: 7, firstname: 'Jeanne', lastname: 'Martin', company: '', address1: '3 rue des Lilas', address2: '', postcode: '69001', city: 'Lyon', phone: '', phone_mobile: '0612345678', id_country: 8, id_state: 0 }],
    countries: [{ id: 8, iso_code: 'FR', name: [{ id: '1', value: 'France' }] }],
    languages: [{ id: 1, name: 'Français', iso_code: 'fr', active: '1' }],
    orders: [
      { id: 12, reference: 'XKBKNABJK', date_add: '2026-12-01 10:00:00', date_upd: '2026-12-02 09:00:00', current_state: 4, valid: '1', payment: 'Carte', module: 'ps_checkout', id_customer: 7,
        id_address_delivery: 70, id_address_invoice: 70, id_currency: 1, total_paid_tax_incl: '54.90', total_paid_tax_excl: '45.75', total_products_wt: '50.00', total_shipping_tax_incl: '4.90', total_discounts_tax_incl: '0.00',
        associations: { order_rows: [
          { id: 101, product_id: 3, product_attribute_id: 31, product_quantity: '2', product_name: 'Mug - Couleur : Bleu', product_reference: 'MUG-B', product_ean13: '', unit_price_tax_incl: '10.00' },
          { id: 102, product_id: 5, product_attribute_id: 0, product_quantity: '1', product_name: 'Poster', product_reference: 'PST', product_ean13: '', unit_price_tax_incl: '30.00' },
        ] } },
      { id: 11, reference: 'OHSATSERP', date_add: '2026-11-30 08:00:00', date_upd: '2026-11-30 08:00:00', current_state: 6, valid: '0', payment: 'Virement', module: 'ps_wirepayment', id_customer: 7,
        id_address_delivery: 70, id_address_invoice: 70, id_currency: 1, total_paid_tax_incl: '20.00', total_paid_tax_excl: '16.67', total_products_wt: '20.00', total_shipping_tax_incl: '0', total_discounts_tax_incl: '0',
        associations: { order_rows: [{ id: 99, product_id: 5, product_attribute_id: 0, product_quantity: '1', product_name: 'Poster', product_reference: 'PST', unit_price_tax_incl: '20.00' }] } },
    ],
  };
  handler = ({ url, authorization }) => {
    // This server drops the Authorization header: the key only works as ws_key.
    if (url.searchParams.get('ws_key') !== KEY) return { status: 401, json: { errors: [{ code: 17, message: 'Authentication key is empty' }] } };
    assert.ok(authorization?.startsWith('Basic '));
    const resource = url.pathname.replace(/^\/api\//, '');
    const items = lists[resource];
    if (!items) return { status: 404, json: { errors: [{ message: 'Not found' }] } };
    const [offset, size] = (url.searchParams.get('limit') ?? `0,${items.length}`).split(',').map(Number);
    const filterId = url.searchParams.get('filter[id]');
    const filtered = filterId ? items.filter((item) => filterId.slice(1, -1).split('|').includes(String((item as { id: number }).id))) : items;
    const page = size === undefined ? filtered.slice(0, offset) : filtered.slice(offset, offset + size);
    return { json: page.length ? { [resource]: page } : [] };
  };
  await call('/connections/prestashop', 'POST', { name: 'Bad', mode: 'api', url: 'shop.example.test', apiKey: 'short' }, 400);
  const draft = await call<{ shop: { name: string; version: string; currency: string; languages: unknown[] } }>('/connections/prestashop/test', 'POST', { mode: 'api', url: 'https://shop.example.test/api/', apiKey: KEY });
  assert.deepEqual([draft.shop.name, draft.shop.version, draft.shop.currency], ['Ma Boutique', '8.1.7', 'EUR']);
  assert.deepEqual(draft.shop.languages, [{ id: 1, name: 'Français', iso: 'fr', active: true }]);
  await call('/connections/prestashop', 'POST', { mode: 'api', url: 'shop.example.test', apiKey: KEY }, 400);
  const store = await call<Store>('/connections/prestashop', 'POST', { name: 'Ma boutique', mode: 'api', url: 'shop.example.test', apiKey: KEY }, 201);
  assert.deepEqual([store.name, store.url, store.hasApiKey], ['Ma boutique', 'https://shop.example.test', true]);
  await call(`/connections/prestashop/${store.id}`, 'PATCH', { name: ' ' }, 400);
  assert.ok(!JSON.stringify(store).includes(KEY));
  await call(`/connections/prestashop/${store.id}/test`, 'POST');

  const document = {
    nodes: [
      node('shop', 'source.prestashop', { connectionId: store.id }),
      node('orders', 'prestashop.orders', { days: 0, limit: 100 }),
      node('out', 'output.orders', { channel: 'PrestaShop' }),
      node('customers', 'prestashop.customers', { limit: 10 }),
    ],
    edges: [wire('shop', 'shop', 'orders', 'shop'), wire('orders', 'ready', 'out', 'orders'), wire('shop', 'shop', 'customers', 'shop')],
  };
  const run = await call<RunResult>('/graphs/run', 'POST', { document });
  for (const id of ['shop', 'orders', 'out', 'customers']) assert.equal(run.nodes[id].status, 'ok', `${id}: ${run.nodes[id].error}`);
  assert.deepEqual(run.nodes.shop.output, { type: 'prestashop', label: 'Ma boutique · Webservice' });
  assert.deepEqual(run.nodes.orders.output!.rows.map((row) => [row.reference, row.status, row.financial_status, row.fulfillment_status, row.customer_name, row.currency, row.total_price, row.item_count]),
    [['XKBKNABJK', 'Expédié', 'paid', 'shipped', 'Jeanne Martin', 'EUR', 54.9, 3], ['OHSATSERP', 'Annulé', '', '', 'Jeanne Martin', 'EUR', 20, 1]]);
  assert.deepEqual((run.nodes.orders.output!.rows[0].shipping_address as Record<string, unknown>).country_code, 'FR');

  const graph = await call<{ id: string }>('/graphs', 'POST', { name: 'PrestaShop orders', document }, 201);
  // A live feed of the Orders app: listed as a source, read from the shop when opened, nothing stored.
  assert.deepEqual(await call('/graphs/order-sources'), [{ graphId: graph.id, nodeId: 'out', name: 'PrestaShop orders', products: false }]);
  type LiveOrder = { id: string; reference: string; channel: string; status: string; paymentStatus: string; total: number; customerEmail: string; customerPhone: string; source: string;
    lines: { name: string; sku: string; quantity: number; unitPrice: number; total: number }[] };
  const feed = await call<{ orders: LiveOrder[]; warnings: string[] }>(`/graphs/${graph.id}/outputs/out/orders`);
  const orders = await import('../src/modules/orders/orders.service');
  assert.equal(orders.listOrders(environmentId).total, 0, 'no copy');
  const list = feed.orders;
  const shipped = list.find((item) => item.reference === 'XKBKNABJK')!;
  assert.match(shipped.id, new RegExp(`^live:${graph.id}:out:`));
  assert.deepEqual([shipped.channel, shipped.status, shipped.paymentStatus, shipped.total, shipped.customerEmail, shipped.customerPhone],
    ['PrestaShop', 'shipped', 'paid', 54.9, 'jeanne@example.test', '0612345678']);
  assert.deepEqual(shipped.lines.map((line) => [line.name, line.sku, line.quantity, line.unitPrice, line.total]), [['Mug - Couleur : Bleu', 'MUG-B', 2, 10, 20], ['Poster', 'PST', 1, 30, 30]]);
  assert.equal(list.find((item) => item.reference === 'OHSATSERP')!.status, 'cancelled');
  assert.ok(calls.every((item) => item.url.searchParams.get('output_format') === 'JSON'));
  assert.ok(calls.every((item) => !item.url.searchParams.has('id_shop')), 'no shop chosen: no shop context');
  // Live: each run asks the shop again (no cache); the row limit can be turned off.
  const liveDocument = (config: Record<string, unknown>) => ({ document: { nodes: [node('shop', 'source.prestashop', { connectionId: store.id }), node('orders', 'prestashop.orders', config)],
    edges: [wire('shop', 'shop', 'orders', 'shop')] } });
  calls = [];
  const capped = await call<RunResult>('/graphs/run', 'POST', liveDocument({ days: 0, limit: 1, cacheTtl: 300 }));
  assert.equal(capped.nodes.orders.output!.total, 1);
  const before = calls.filter((item) => item.url.pathname === '/api/orders').length;
  const unlimited = await call<RunResult>('/graphs/run', 'POST', liveDocument({ days: 0, limit: 1, limited: false, cacheTtl: 300 }));
  assert.equal(unlimited.nodes.orders.output!.total, 2);
  assert.ok(calls.filter((item) => item.url.pathname === '/api/orders').length > before, 'read again, not from a cache');
  // Multistore through the Webservice: every request in the shop's context, orders filtered on it.
  await call(`/connections/prestashop/${store.id}`, 'PATCH', { shopId: 2 });
  calls = [];
  const shopRun = await call<RunResult>('/graphs/run', 'POST', { document: { nodes: [node('shop', 'source.prestashop', { connectionId: store.id }), node('orders', 'prestashop.orders', { days: 0 })],
    edges: [wire('shop', 'shop', 'orders', 'shop')] } });
  assert.equal(shopRun.nodes.orders.status, 'ok', shopRun.nodes.orders.error);
  assert.ok(calls.length > 0 && calls.every((item) => item.url.searchParams.get('id_shop') === '2'));
  assert.equal(calls.find((item) => item.url.pathname === '/api/orders')!.url.searchParams.get('filter[id_shop]'), '[2]');
  await call(`/connections/prestashop/${store.id}`, 'DELETE');
});

test('database mode: orders, lines, customers, products and combinations straight from the tables', { skip: !MYSQL && 'set PRESTASHOP_TEST_MYSQL=host:port to run' }, async () => {
  const mysql = await import('mysql2/promise');
  const [host, port] = MYSQL.split(':');
  const admin = await mysql.createConnection({ host, port: Number(port), user: 'root', multipleStatements: true });
  await admin.query(`DROP DATABASE IF EXISTS ${DATABASE}; CREATE DATABASE ${DATABASE} CHARACTER SET utf8mb4; USE ${DATABASE};
    CREATE TABLE ps_configuration (id_configuration INT PRIMARY KEY AUTO_INCREMENT, id_shop INT NULL, name VARCHAR(254), value TEXT);
    CREATE TABLE ps_currency (id_currency INT PRIMARY KEY, iso_code VARCHAR(3));
    CREATE TABLE ps_customer (id_customer INT PRIMARY KEY, firstname VARCHAR(255), lastname VARCHAR(255), email VARCHAR(255), company VARCHAR(255), date_add DATETIME, date_upd DATETIME,
      active TINYINT, newsletter TINYINT, birthday DATE NULL, note TEXT, deleted TINYINT DEFAULT 0);
    CREATE TABLE ps_order_state (id_order_state INT PRIMARY KEY, paid TINYINT, shipped TINYINT, delivery TINYINT);
    CREATE TABLE ps_order_state_lang (id_order_state INT, id_lang INT, name VARCHAR(64));
    CREATE TABLE ps_country (id_country INT PRIMARY KEY, iso_code VARCHAR(3));
    CREATE TABLE ps_country_lang (id_country INT, id_lang INT, name VARCHAR(64));
    CREATE TABLE ps_state (id_state INT PRIMARY KEY, name VARCHAR(64));
    CREATE TABLE ps_address (id_address INT PRIMARY KEY, id_customer INT, id_country INT, id_state INT, firstname VARCHAR(255), lastname VARCHAR(255), company VARCHAR(255),
      address1 VARCHAR(128), address2 VARCHAR(128), postcode VARCHAR(12), city VARCHAR(64), phone VARCHAR(32), phone_mobile VARCHAR(32), deleted TINYINT DEFAULT 0);
    CREATE TABLE ps_orders (id_order INT PRIMARY KEY, reference VARCHAR(9), id_currency INT, id_customer INT, id_address_delivery INT, id_address_invoice INT, current_state INT, valid TINYINT,
      payment VARCHAR(255), module VARCHAR(255), total_paid_tax_incl DECIMAL(20,6), total_paid_tax_excl DECIMAL(20,6), total_products_wt DECIMAL(20,6), total_shipping_tax_incl DECIMAL(20,6),
      total_discounts_tax_incl DECIMAL(20,6), conversion_rate DECIMAL(13,6) DEFAULT 1, date_add DATETIME, date_upd DATETIME);
    CREATE TABLE ps_order_detail (id_order_detail INT PRIMARY KEY, id_order INT, product_id INT, product_attribute_id INT, product_name VARCHAR(255), product_quantity INT,
      product_reference VARCHAR(64), product_ean13 VARCHAR(13), unit_price_tax_incl DECIMAL(20,6), total_price_tax_incl DECIMAL(20,6));
    CREATE TABLE ps_product (id_product INT PRIMARY KEY, id_manufacturer INT, id_category_default INT, id_shop_default INT, reference VARCHAR(64), ean13 VARCHAR(13), active TINYINT,
      price DECIMAL(20,6), wholesale_price DECIMAL(20,6), date_add DATETIME, date_upd DATETIME);
    CREATE TABLE ps_product_lang (id_product INT, id_shop INT, id_lang INT, name VARCHAR(128), link_rewrite VARCHAR(128));
    CREATE TABLE ps_manufacturer (id_manufacturer INT PRIMARY KEY, name VARCHAR(64));
    CREATE TABLE ps_category_lang (id_category INT, id_shop INT, id_lang INT, name VARCHAR(128));
    CREATE TABLE ps_image (id_image INT PRIMARY KEY, id_product INT, cover TINYINT NULL);
    CREATE TABLE ps_stock_available (id_stock_available INT PRIMARY KEY AUTO_INCREMENT, id_product INT, id_product_attribute INT, quantity INT);
    CREATE TABLE ps_product_attribute (id_product_attribute INT PRIMARY KEY, id_product INT, reference VARCHAR(64), ean13 VARCHAR(13), price DECIMAL(20,6));
    CREATE TABLE ps_product_attribute_combination (id_attribute INT, id_product_attribute INT);
    CREATE TABLE ps_product_attribute_image (id_product_attribute INT, id_image INT);
    CREATE TABLE ps_attribute (id_attribute INT PRIMARY KEY, id_attribute_group INT);
    CREATE TABLE ps_attribute_group (id_attribute_group INT PRIMARY KEY, position INT);
    CREATE TABLE ps_attribute_lang (id_attribute INT, id_lang INT, name VARCHAR(128));
    CREATE TABLE ps_attribute_group_lang (id_attribute_group INT, id_lang INT, public_name VARCHAR(64));
    INSERT INTO ps_configuration (id_shop, name, value) VALUES (NULL, 'PS_SHOP_NAME', 'Boutique SQL'), (NULL, 'PS_VERSION_DB', '8.1.7'), (NULL, 'PS_LANG_DEFAULT', '1'), (NULL, 'PS_CURRENCY_DEFAULT', '1');
    INSERT INTO ps_currency VALUES (1, 'EUR');
    INSERT INTO ps_customer VALUES (7, 'Jeanne', 'Martin', 'jeanne@example.test', 'Martin SARL', '2026-01-02 10:00:00', '2026-01-02 10:00:00', 1, 1, '1990-05-04', '', 0),
      (8, 'Paul', 'Durand', 'paul@example.test', '', '2026-02-02 10:00:00', '2026-02-02 10:00:00', 1, 0, NULL, '', 0);
    INSERT INTO ps_order_state VALUES (5, 1, 1, 1), (6, 0, 0, 0), (10, 0, 0, 0);
    INSERT INTO ps_order_state_lang VALUES (5, 1, 'Livré'), (6, 1, 'Annulé'), (10, 1, 'En attente de paiement par virement bancaire');
    INSERT INTO ps_country VALUES (8, 'FR'); INSERT INTO ps_country_lang VALUES (8, 1, 'France');
    INSERT INTO ps_address VALUES (70, 7, 8, 0, 'Jeanne', 'Martin', 'Martin SARL', '3 rue des Lilas', '', '69001', 'Lyon', '0478000000', '', 0),
      (80, 8, 8, 0, 'Paul', 'Durand', '', '1 place Bellecour', '', '69002', 'Lyon', '', '0611111111', 0);
    INSERT INTO ps_orders VALUES (21, 'AAAAAAAAA', 1, 7, 70, 70, 5, 1, 'Carte', 'ps_checkout', 64.9, 54.08, 60, 4.9, 0, 1, '2026-12-10 10:00:00', '2026-12-12 10:00:00'),
      (22, 'BBBBBBBBB', 1, 8, 80, 80, 10, 0, 'Virement', 'ps_wirepayment', 20, 16.67, 20, 0, 0, 1, '2026-12-11 10:00:00', '2026-12-11 10:00:00'),
      (23, 'CCCCCCCCC', 1, 8, 80, 80, 6, 0, 'Carte', 'ps_checkout', 10, 8.33, 10, 0, 0, 1, '2026-12-12 10:00:00', '2026-12-12 10:00:00');
    INSERT INTO ps_order_detail VALUES (1, 21, 3, 31, 'Mug - Couleur : Bleu', 2, 'MUG-B', '', 15, 30), (2, 21, 5, 0, 'Poster', 1, 'PST', '', 30, 30),
      (3, 22, 5, 0, 'Poster', 1, 'PST', '', 20, 20), (4, 23, 3, 32, 'Mug - Couleur : Rouge', 1, 'MUG-R', '', 10, 10);
    INSERT INTO ps_product VALUES (3, 1, 2, 1, 'MUG', '', 1, 12.5, 4, '2026-01-01 00:00:00', '2026-12-01 00:00:00'), (5, 1, 2, 1, 'PST', '1234567890123', 1, 25, 5, '2026-01-01 00:00:00', '2026-11-01 00:00:00');
    INSERT INTO ps_product_lang VALUES (3, 1, 1, 'Mug', 'mug'), (5, 1, 1, 'Poster', 'poster');
    INSERT INTO ps_manufacturer VALUES (1, 'Acme'); INSERT INTO ps_category_lang VALUES (2, 1, 1, 'Maison');
    INSERT INTO ps_image VALUES (123, 3, 1), (124, 3, NULL);
    INSERT INTO ps_stock_available (id_product, id_product_attribute, quantity) VALUES (3, 0, 12), (3, 31, 4), (3, 32, 8), (5, 0, 3);
    INSERT INTO ps_product_attribute VALUES (31, 3, 'MUG-B', '', 0), (32, 3, 'MUG-R', '', 1.5);
    INSERT INTO ps_product_attribute_combination VALUES (1, 31), (2, 32); INSERT INTO ps_product_attribute_image VALUES (32, 124);
    INSERT INTO ps_attribute VALUES (1, 1), (2, 1); INSERT INTO ps_attribute_group VALUES (1, 0);
    INSERT INTO ps_attribute_lang VALUES (1, 1, 'Bleu'), (2, 1, 'Rouge'); INSERT INTO ps_attribute_group_lang VALUES (1, 1, 'Couleur');
    -- Multistore: shop 2 in the same group (customers not shared), its own name, order, customer, price, name and stock.
    ALTER TABLE ps_configuration ADD COLUMN id_shop_group INT NULL;
    ALTER TABLE ps_orders ADD COLUMN id_shop INT NOT NULL DEFAULT 1;
    ALTER TABLE ps_customer ADD COLUMN id_shop INT NOT NULL DEFAULT 1, ADD COLUMN id_shop_group INT NOT NULL DEFAULT 1;
    ALTER TABLE ps_stock_available ADD COLUMN id_shop INT NOT NULL DEFAULT 1, ADD COLUMN id_shop_group INT NOT NULL DEFAULT 0;
    CREATE TABLE ps_shop_group (id_shop_group INT PRIMARY KEY, name VARCHAR(64), share_customer TINYINT, share_stock TINYINT);
    CREATE TABLE ps_shop (id_shop INT PRIMARY KEY, id_shop_group INT, name VARCHAR(64), active TINYINT, deleted TINYINT DEFAULT 0);
    CREATE TABLE ps_product_shop (id_product INT, id_shop INT, id_category_default INT, price DECIMAL(20,6), wholesale_price DECIMAL(20,6), active TINYINT, date_upd DATETIME);
    CREATE TABLE ps_product_attribute_shop (id_product_attribute INT, id_product INT, id_shop INT, price DECIMAL(20,6));
    CREATE TABLE ps_image_shop (id_product INT, id_image INT, id_shop INT, cover TINYINT NULL);
    CREATE TABLE ps_lang (id_lang INT PRIMARY KEY, name VARCHAR(32), iso_code VARCHAR(2), active TINYINT);
    INSERT INTO ps_lang VALUES (1, 'Français', 'fr', 1), (2, 'English', 'en', 1);
    INSERT INTO ps_shop_group VALUES (1, 'Default', 0, 0);
    INSERT INTO ps_shop VALUES (1, 1, 'Boutique SQL', 1, 0), (2, 1, 'Boutique B', 1, 0);
    INSERT INTO ps_configuration (id_shop_group, id_shop, name, value) VALUES (1, 2, 'PS_SHOP_NAME', 'Boutique B'), (2, NULL, 'PS_SHOP_NAME', 'Other group');
    INSERT INTO ps_customer (id_customer, firstname, lastname, email, company, date_add, date_upd, active, newsletter, birthday, note, deleted, id_shop, id_shop_group)
      VALUES (9, 'Lea', 'Petit', 'lea@example.test', '', '2026-03-03 10:00:00', '2026-03-03 10:00:00', 1, 0, NULL, '', 0, 2, 1);
    INSERT INTO ps_address VALUES (90, 9, 8, 0, 'Lea', 'Petit', '', '9 quai Ouest', '', '69009', 'Lyon', '0400000000', '', 0);
    INSERT INTO ps_orders (id_order, reference, id_currency, id_customer, id_address_delivery, id_address_invoice, current_state, valid, payment, module,
      total_paid_tax_incl, total_paid_tax_excl, total_products_wt, total_shipping_tax_incl, total_discounts_tax_incl, conversion_rate, date_add, date_upd, id_shop)
      VALUES (24, 'DDDDDDDDD', 1, 9, 90, 90, 5, 1, 'Carte', 'ps_checkout', 40, 33.33, 40, 0, 0, 1, '2026-12-13 10:00:00', '2026-12-13 10:00:00', 2);
    INSERT INTO ps_order_detail VALUES (5, 24, 3, 31, 'Mug B - Couleur : Bleu', 2, 'MUG-B', '', 20, 40);
    INSERT INTO ps_product_shop VALUES (3, 1, 2, 12.5, 4, 1, '2026-12-01 00:00:00'), (5, 1, 2, 25, 5, 1, '2026-11-01 00:00:00'), (3, 2, 2, 18, 4, 1, '2026-12-05 00:00:00');
    INSERT INTO ps_product_lang VALUES (3, 2, 1, 'Mug B', 'mug-b');
    INSERT INTO ps_category_lang VALUES (2, 2, 1, 'Maison B');
    INSERT INTO ps_product_attribute_shop VALUES (31, 3, 2, 2), (32, 3, 2, 2);
    INSERT INTO ps_image_shop VALUES (3, 123, 1, 1), (3, 124, 2, 1);
    INSERT INTO ps_stock_available (id_product, id_product_attribute, quantity, id_shop, id_shop_group) VALUES (3, 0, 70, 2, 0), (3, 31, 50, 2, 0), (3, 32, 20, 2, 0);`);
  await admin.end();

  const connection = await call<{ db_id: string }>('/connections/db', 'POST', { name: 'Shop DB', engine: 'mysql', host, port: Number(port), username: 'root', password: '', default_database: DATABASE, tls: 'disabled' }, 201);
  await call('/connections/prestashop', 'POST', { name: 'Wrong', mode: 'database', dbConnectionId: connection.db_id, prefix: 'wrong_' }, 201)
    .then((bad) => call(`/connections/prestashop/${(bad as Store).id}/test`, 'POST', undefined, 400).then(() => call(`/connections/prestashop/${(bad as Store).id}`, 'DELETE')));
  // Every shop (0): all the orders, the default shop's settings.
  const everything = await call<Store>('/connections/prestashop', 'POST', { name: 'All', mode: 'database', dbConnectionId: connection.db_id }, 201);
  assert.equal((await call<{ shop: { orders: number } }>(`/connections/prestashop/${everything.id}/test`, 'POST')).shop.orders, 4);
  await call(`/connections/prestashop/${everything.id}`, 'PATCH', { shopId: 7 });
  await call(`/connections/prestashop/${everything.id}/test`, 'POST', undefined, 400);
  await call(`/connections/prestashop/${everything.id}`, 'DELETE');
  const store = await call<Store>('/connections/prestashop', 'POST', { name: 'Boutique', mode: 'database', dbConnectionId: connection.db_id, prefix: 'ps_', shopId: 1, url: 'https://shop.example.test', siteRoot }, 201);
  const checked = await call<{ shop: Store['shopInfo'] }>(`/connections/prestashop/${store.id}/test`, 'POST');
  assert.deepEqual(checked.shop, { name: 'Boutique SQL', version: '8.1.7', currency: 'EUR', languageId: 1, orders: 3,
    shops: [{ id: 1, name: 'Boutique SQL', groupId: 1, active: true }, { id: 2, name: 'Boutique B', groupId: 1, active: true }],
    languages: [{ id: 1, name: 'Français', iso: 'fr', active: true }, { id: 2, name: 'English', iso: 'en', active: true }] });

  const run = await call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [
      node('shop', 'source.prestashop', { connectionId: store.id }),
      node('orders', 'prestashop.orders', { days: 0, limit: 2 }),
      node('customers', 'prestashop.customers', {}),
      node('products', 'prestashop.products', {}),
      node('join', 'transform.join', { joinType: 'left', leftKey: 'variant_id', rightKey: 'id', columns: ['inventory_quantity', 'options'], prefix: 'variant_', multiple: 'first' }),
      node('search', 'prestashop.orders', { days: 0, search: 'paul@' }),
    ],
    edges: [wire('shop', 'shop', 'orders', 'shop'), wire('shop', 'shop', 'customers', 'shop'), wire('shop', 'shop', 'products', 'shop'), wire('shop', 'shop', 'search', 'shop'),
      wire('orders', 'lines', 'join', 'left'), wire('products', 'variants', 'join', 'right')],
  } });
  for (const id of ['shop', 'orders', 'customers', 'products', 'join', 'search']) assert.equal(run.nodes[id].status, 'ok', `${id}: ${run.nodes[id].error}`);
  assert.deepEqual(run.nodes.orders.output!.rows.map((row) => [row.reference, row.status, row.financial_status, row.fulfillment_status, row.total_price, row.total_tax, row.customer_name]),
    [['CCCCCCCCC', 'Annulé', '', '', 10, 1.67, 'Paul Durand'], ['BBBBBBBBB', 'En attente de paiement par virement bancaire', 'unpaid', '', 20, 3.33, 'Paul Durand']]);
  assert.ok(run.nodes.orders.warnings?.some((message) => /Stopped at 2 orders/.test(message)));
  assert.deepEqual(run.nodes.search.output!.rows.map((row) => row.reference), ['CCCCCCCCC', 'BBBBBBBBB']);
  assert.deepEqual(run.nodes.customers.output!.rows.map((row) => [row.name, row.city, row.country_code, row.orders_count, row.amount_spent, row.phone]),
    [['Paul Durand', 'Lyon', 'FR', null, null, '0611111111'], ['Jeanne Martin', 'Lyon', 'FR', 1, 64.9, '0478000000']]);
  assert.deepEqual(run.nodes.products.output!.rows.map((row) => [row.title, row.vendor, row.product_type, row.total_inventory, row.min_price, row.max_price, row.variants_count, row.image_url]),
    [['Mug', 'Acme', 'Maison', 12, 12.5, 14, 2, 'https://shop.example.test/img/p/1/2/3/123.jpg'], ['Poster', 'Acme', 'Maison', 3, 25, 25, 0, '']]);
  assert.deepEqual(run.nodes.join.output!.rows.map((row) => [row.sku, row.variant_id, row.variant_inventory_quantity, row.variant_options]),
    [['MUG-R', '3-32', 8, 'Couleur: Rouge'], ['PST', '5-0', 3, '']]);
  await call(`/connections/prestashop/${store.id}`, 'DELETE');

  // Shop 2 of the multistore: its own name, orders, customers (not shared in the group), prices, names, image and stock.
  const second = await call<Store>('/connections/prestashop', 'POST', { name: 'B', mode: 'database', dbConnectionId: connection.db_id, shopId: 2, url: 'https://b.example.test' }, 201);
  assert.equal(second.shopId, 2);
  const checkedB = await call<{ shop: { name: string; orders: number } }>(`/connections/prestashop/${second.id}/test`, 'POST');
  assert.deepEqual([checkedB.shop.name, checkedB.shop.orders], ['Boutique B', 1]);
  const runB = await call<RunResult>('/graphs/run', 'POST', { document: {
    nodes: [node('shop', 'source.prestashop', { connectionId: second.id }), node('orders', 'prestashop.orders', { days: 0 }),
      node('customers', 'prestashop.customers', {}), node('products', 'prestashop.products', {})],
    edges: [wire('shop', 'shop', 'orders', 'shop'), wire('shop', 'shop', 'customers', 'shop'), wire('shop', 'shop', 'products', 'shop')],
  } });
  for (const id of ['orders', 'customers', 'products']) assert.equal(runB.nodes[id].status, 'ok', `${id}: ${runB.nodes[id].error}`);
  assert.deepEqual(runB.nodes.orders.output!.rows.map((row) => [row.reference, row.customer_name, row.total_price]), [['DDDDDDDDD', 'Lea Petit', 40]]);
  assert.deepEqual(runB.nodes.customers.output!.rows.map((row) => [row.name, row.orders_count, row.amount_spent]), [['Lea Petit', 1, 40]]);
  assert.deepEqual(runB.nodes.products.output!.rows.map((row) => [row.title, row.product_type, row.total_inventory, row.min_price, row.max_price, row.image_url]),
    [['Mug B', 'Maison B', 70, 20, 20, 'https://b.example.test/img/p/1/2/4/124.jpg']]);
  await call(`/connections/prestashop/${second.id}`, 'DELETE');
});
