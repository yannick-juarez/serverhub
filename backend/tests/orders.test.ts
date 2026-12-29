import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { Order, OrderSummary } from '../src/modules/orders/orders.service';

const originalCwd = process.cwd();
const temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'serverhub-orders-test-'));
process.chdir(temporaryDirectory);

let server: Server;
let origin: string;
let secret: string;
let closeDb: () => void;
const errors: unknown[] = [];

before(async () => {
  const { ordersRouter } = await import('../src/modules/orders/orders.routes');
  const { config } = await import('../src/config/env');
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  secret = config.jwt.secret;
  const { createUser } = await import('../src/modules/users/users.service');
  for (const name of ['alice']) await createUser(name, 'password', 'none');
  const app = express();
  app.use(express.json());
  app.use('/api/orders', ordersRouter);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    void _next;
    const status = error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : 500;
    if (status === 500) errors.push(error);
    res.status(status).json({ success: false, error: error instanceof Error ? error.message : 'Unexpected error' });
  });
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/orders`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
  assert.deepEqual(errors, [], 'No unexpected internal server errors');
});

async function request<T>(route: string, method = 'GET', body?: unknown, expected = 200, user: string | null = 'Alice'): Promise<T> {
  const response = await fetch(`${origin}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(user ? { Authorization: `Bearer ${jwt.sign({ username: user, is_admin: false }, secret)}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const envelope = await response.json() as { success: boolean; data: T; error?: string };
  assert.equal(response.status, expected, JSON.stringify(envelope));
  return envelope.data;
}

const order = (overrides: Record<string, unknown> = {}) => ({
  channel: 'Shop', customerName: 'Jeanne Martin', customerEmail: 'jeanne@example.test', currency: 'EUR',
  shippingTotal: 5, taxTotal: 0, discountTotal: 2, placedAt: '2026-12-01T10:00:00Z',
  lines: [{ name: 'Mug', sku: 'MUG-1', quantity: 2, unitPrice: 12.5 }, { name: 'Poster', sku: '', quantity: 1, unitPrice: 20 }],
  ...overrides,
});

test('requires authentication', async () => {
  for (const [route, method] of [['/', 'GET'], ['/', 'POST'], ['/stats', 'GET'], ['/customers', 'GET'], ['/x', 'GET'], ['/x', 'PUT'], ['/x/status', 'POST'], ['/x', 'DELETE']]) {
    await request(route, method, undefined, 401, null);
  }
});

test('creates orders with computed totals and sequential references', async () => {
  const created = await request<Order>('/', 'POST', order(), 201);
  assert.equal(created.reference, 'ORD-000001');
  assert.deepEqual([created.subtotal, created.total, created.lineCount, created.itemCount], [45, 48, 2, 3]);
  assert.deepEqual([created.status, created.paymentStatus, created.source], ['pending', 'unpaid', 'manual']);
  assert.equal(created.history[0].kind, 'created');
  const second = await request<Order>('/', 'POST', order({ customerEmail: 'paul@example.test', customerName: 'Paul', lines: [], total: 99, status: 'confirmed', paymentStatus: 'paid' }), 201);
  assert.equal(second.reference, 'ORD-000002');
  assert.deepEqual([second.subtotal, second.total], [96, 99], 'a total without lines gives the subtotal');
  await request('/', 'POST', order({ status: 'lost' }), 400);
  await request('/', 'POST', order({ customerEmail: 'nope' }), 400);
  await request('/', 'POST', order({ currency: 'EURO' }), 400);
  await request('/', 'POST', order({ lines: [{ name: '', sku: '', quantity: 1, unitPrice: 1 }] }), 400);
  await request('/', 'POST', order({ shippingTotal: -1 }), 400);
});

test('updates, status changes, notes and conflicts are tracked in history', async () => {
  const created = await request<Order>('/', 'POST', order({ reference: 'WEB-7' }), 201);
  const updated = await request<Order>(`/${created.id}`, 'PUT', { ...order({ reference: 'WEB-7', notes: 'Gift wrap' }), expectedUpdatedAt: created.updatedAt });
  assert.equal(updated.notes, 'Gift wrap');
  await request(`/${created.id}`, 'PUT', { ...order(), expectedUpdatedAt: created.updatedAt }, 409);
  const shipped = await request<Order>(`/${created.id}/status`, 'POST', { status: 'shipped', paymentStatus: 'paid', note: 'Colissimo 8R123' });
  assert.deepEqual([shipped.status, shipped.paymentStatus], ['shipped', 'paid']);
  assert.ok(shipped.history.some((entry) => entry.kind === 'status' && entry.message === 'Status: Pending → Shipped — Colissimo 8R123'));
  assert.ok(shipped.history.some((entry) => entry.kind === 'payment'));
  await request(`/${created.id}/status`, 'POST', {}, 400);
  await request(`/${created.id}/status`, 'POST', { status: 'nope' }, 400);
  const noted = await request<Order>(`/${created.id}/notes`, 'POST', { message: 'Customer called' }, 201);
  assert.equal(noted.history[0].message, 'Customer called');
  await request('/missing', 'GET', undefined, 404);
});

test('lists with filters, stats and customers', async () => {
  const all = await request<{ orders: OrderSummary[]; total: number }>('/');
  assert.equal(all.total, 3);
  assert.equal((await request<{ total: number }>('/?q=poster')).total, 2, 'search covers line names');
  assert.equal((await request<{ total: number }>('/?q=WEB-7')).total, 1);
  assert.equal((await request<{ total: number }>('/?status=shipped')).total, 1);
  assert.equal((await request<{ total: number }>('/?status=shipped&status=confirmed')).total, 2, 'repeated values match any of them');
  assert.equal((await request<{ total: number }>('/?status=shipped,confirmed')).total, 2, 'comma-separated statuses too');
  assert.equal((await request<{ total: number }>('/?paymentStatus=paid&paymentStatus=unpaid')).total, 3);
  assert.equal((await request<{ total: number }>('/?channel=Shop&channel=Other')).total, 3);
  assert.equal((await request<{ total: number }>('/?channel=Other')).total, 0);
  assert.equal((await request<{ count: number }>('/stats?channel=Other')).count, 0);
  assert.equal((await request<{ total: number }>(`/?from=${encodeURIComponent('2999-01-01T00:00:00.000Z')}`)).total, 0);
  assert.equal((await request<{ total: number }>('/?customer=JEANNE@example.test')).total, 2);
  assert.equal((await request<{ total: number }>('/?q=100%25')).total, 0, 'LIKE wildcards are escaped');
  const stats = await request<{ count: number; revenue: { currency: string; total: number; orders: number }[]; toShip: number; awaitingPayment: number }>('/stats');
  assert.equal(stats.count, 3);
  assert.deepEqual(stats.revenue, [{ currency: 'EUR', total: 195, orders: 3, average: 65 }]);
  assert.equal(stats.toShip, 1);
  assert.equal(stats.awaitingPayment, 1);
  const customers = await request<{ key: string; orders: number; spent: { total: number }[]; contactId: string | null }[]>('/customers');
  assert.deepEqual(customers.map((customer) => [customer.key, customer.orders, customer.spent[0].total]),
    [['jeanne@example.test', 2, 96], ['paul@example.test', 1, 99]]);
  const { contactId } = await request<{ contactId: string }>('/customers/contact', 'POST', { key: 'jeanne@example.test' }, 201);
  assert.equal((await request<{ contactId: string | null }[]>('/customers'))[0].contactId, contactId);
  await request('/customers/contact', 'POST', { key: 'jeanne@example.test' }, 409);
  await request('/customers/contact', 'POST', { key: 'nobody' }, 404);
  const channels = await request<{ channel: string; count: number }[]>('/channels');
  assert.deepEqual(channels, [{ channel: 'Shop', count: 3 }]);
});

test('keeps line pictures, previews the first lines in lists and counts items', async () => {
  const lines = Array.from({ length: 7 }, (_, index) => ({ name: `Item ${index}`, sku: '', quantity: 2, unitPrice: 1, image: index < 2 ? `https://cdn.example.test/${index}.jpg` : '' }));
  const created = await request<Order>('/', 'POST', order({ reference: 'PIC-1', lines }), 201);
  assert.deepEqual(created.lines.slice(0, 3).map((line) => line.image), ['https://cdn.example.test/0.jpg', 'https://cdn.example.test/1.jpg', '']);
  await request('/', 'POST', order({ lines: [{ name: 'X', sku: '', quantity: 1, unitPrice: 1, image: 'ftp://nope' }] }), 400);
  const methods = await request<Order>('/', 'POST', order({ paymentMethod: 'PayPal', shippingMethod: 'Colissimo', lines: [{ name: 'Y', sku: '', quantity: 2, unitPrice: 9, cost: 3.5 }] }), 201);
  assert.deepEqual([methods.paymentMethod, methods.shippingMethod, methods.lines[0].cost], ['PayPal', 'Colissimo', 3.5]);
  await request(`/${methods.id}`, 'DELETE');
  const listed = (await request<{ orders: (OrderSummary & { preview: { name: string; quantity: number; image: string }[] })[] }>('/?q=PIC-1')).orders[0];
  assert.equal(listed.preview.length, 5, 'at most five lines are previewed');
  assert.deepEqual(listed.preview[0], { name: 'Item 0', quantity: 2, image: 'https://cdn.example.test/0.jpg' });
  const stats = await request<{ items: number; daily: { day: string; items: number }[] }>('/stats');
  assert.ok(stats.items >= 14);
  assert.equal(stats.daily.reduce((sum, day) => sum + day.items, 0), stats.items);
  await request(`/${created.id}`, 'DELETE');
});

test('deletes an order with its lines and history', async () => {
  const { orders } = await request<{ orders: OrderSummary[] }>('/');
  await request(`/${orders[0].id}`, 'DELETE');
  await request(`/${orders[0].id}`, 'GET', undefined, 404);
  const { getDb } = await import('../src/modules/storage/db');
  assert.equal((getDb().prepare('SELECT COUNT(*) AS count FROM order_lines WHERE orderId = ?').get(orders[0].id) as { count: number }).count, 0);
});

test('normalizes shop statuses, amounts, lines and addresses', async () => {
  const { resolveStatuses, money, parseLines, formatAddress } = await import('../src/modules/orders/orders.normalize');
  const cases: [Record<string, unknown>, string, string][] = [
    [{ status: 'Paiement accepté' }, 'confirmed', 'paid'],
    [{ status: 'En attente de paiement par chèque' }, 'pending', 'unpaid'],
    [{ status: 'Expédié' }, 'shipped', 'paid'],
    [{ status: 'Livré' }, 'delivered', 'paid'],
    [{ status: 'Annulé' }, 'cancelled', 'unpaid'],
    [{ status: 'Remboursé' }, 'returned', 'refunded'],
    [{ status: 'Payment error' }, 'pending', 'failed'],
    [{ status: '4' }, 'shipped', 'paid'],
    [{ paymentStatus: 'paid', fulfillmentStatus: null }, 'confirmed', 'paid'],
    [{ paymentStatus: 'pending', fulfillmentStatus: 'unfulfilled' }, 'pending', 'unpaid'],
    [{ paymentStatus: 'paid', fulfillmentStatus: 'fulfilled' }, 'shipped', 'paid'],
    [{ paymentStatus: 'partially_refunded', fulfillmentStatus: 'fulfilled' }, 'shipped', 'partially_refunded'],
    [{ status: 'completed' }, 'delivered', 'paid'],
    [{ status: 'on-hold' }, 'pending', 'unpaid'],
    [{ status: 'processing' }, 'processing', 'paid'],
    [{ status: 'whatever', paymentStatus: '1' }, 'confirmed', 'paid'],
  ];
  for (const [input, status, payment] of cases) assert.deepEqual(resolveStatuses(input), { status, paymentStatus: payment }, JSON.stringify(input));
  assert.deepEqual(['1 234,50 €', '$1,234.50', '12', 'n/a', 7.456].map(money), [1234.5, 1234.5, 12, null, 7.46]);
  assert.deepEqual(parseLines('[{"product_name":"Mug","product_quantity":"3","total_price_tax_incl":"30"}]'),
    [{ sku: '', name: 'Mug', quantity: 3, unitPrice: 10, total: 30, image: '', cost: null }]);
  assert.deepEqual(parseLines([{ name: 'A', purchase_supplier_price: '4.20' }, { name: 'B', wholesale_price: 0 }, { name: 'C', cost: 1 }]).map((line) => line.cost), [4.2, null, 1],
    'a purchase price of 0 means none was entered');
  assert.deepEqual(parseLines([{ name: 'Mug', image_url: '//cdn.example.test/mug.jpg' }, { name: 'Cap', image: { url: 'https://cdn.example.test/cap.png' } }, { name: 'Bad', image: 'javascript:alert(1)' }])
    .map((line) => line.image), ['https://cdn.example.test/mug.jpg', 'https://cdn.example.test/cap.png', '']);
  assert.deepEqual(parseLines(null, { names: ['A', 'B'], quantities: ['1', '2'], prices: ['5', '2.5'] }).map((line) => line.total), [5, 5]);
  assert.equal(formatAddress({ name: 'Ann', address1: '1 Main', zip: '75001', city: 'Paris', country: 'FR' }), 'Ann\n1 Main\n75001 Paris\nFR');
});
