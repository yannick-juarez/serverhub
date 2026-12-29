import { newId } from '../storage/ids';
import { getDb } from '../storage/db';
import { isVoid, type OrderLineInput, type OrderStatus, type PaymentStatus } from './orders.normalize';

export type OrderSource = 'manual' | 'graph';
export interface OrderLine extends OrderLineInput { id: string; position: number; image: string; cost: number | null }
/** The first lines of an order, for list rows (names and pictures). */
export type LinePreview = { name: string; quantity: number; image: string };
export interface OrderHistoryEntry { id: string; at: string; author: string; kind: 'created' | 'status' | 'payment' | 'note' | 'edit' | 'sync'; message: string }

/** The fields an order is written from: by the editor of the Orders app, or by a graph sync. */
export interface OrderInput {
  reference: string;
  channel: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  currency: string;
  placedAt: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  customerCompany: string;
  shippingAddress: string;
  billingAddress: string;
  shippingTotal: number;
  taxTotal: number;
  discountTotal: number;
  /** Null: the sum of the lines. */
  subtotal: number | null;
  /** Null: subtotal + shipping + tax − discount. */
  total: number | null;
  notes: string;
  /** As the shop names them: "PayPal", "Credit card"; "Colissimo", "Standard shipping". Empty when unknown. */
  paymentMethod: string;
  shippingMethod: string;
  lines: OrderLineInput[];
}

export interface OrderSummary extends Omit<OrderInput, 'lines' | 'subtotal' | 'total'> {
  id: string;
  environmentId: string;
  subtotal: number;
  total: number;
  lineCount: number;
  itemCount: number;
  externalStatus: string;
  source: OrderSource;
  graphId: string | null;
  nodeId: string | null;
  externalKey: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}
/** `customerSince`: when the customer signed up at the shop (ISO, empty when unknown); live feeds only. */
export interface Order extends OrderSummary { lines: OrderLine[]; history: OrderHistoryEntry[]; customerSince?: string }
export const PREVIEW_LINES = 5;

/** Lists match any of their values; an empty or missing list does not filter. */
export type OrderFilters = { q?: string; status?: string | string[]; paymentStatus?: string | string[]; channel?: string | string[]; from?: string; to?: string; customer?: string; limit?: number; offset?: number };

export class OrdersError extends Error {
  constructor(message: string, public readonly statusCode = 400) { super(message); }
}

let initializedDb: ReturnType<typeof getDb> | undefined;
function db(): ReturnType<typeof getDb> {
  const connection = getDb();
  if (initializedDb !== connection) {
    connection.exec(`
      CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY,
        environmentId TEXT NOT NULL,
        reference TEXT NOT NULL,
        channel TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        paymentStatus TEXT NOT NULL,
        externalStatus TEXT NOT NULL DEFAULT '',
        currency TEXT NOT NULL,
        placedAt TEXT NOT NULL,
        customerName TEXT NOT NULL DEFAULT '',
        customerEmail TEXT NOT NULL DEFAULT '',
        customerPhone TEXT NOT NULL DEFAULT '',
        customerCompany TEXT NOT NULL DEFAULT '',
        shippingAddress TEXT NOT NULL DEFAULT '',
        billingAddress TEXT NOT NULL DEFAULT '',
        subtotal REAL NOT NULL DEFAULT 0,
        shippingTotal REAL NOT NULL DEFAULT 0,
        taxTotal REAL NOT NULL DEFAULT 0,
        discountTotal REAL NOT NULL DEFAULT 0,
        total REAL NOT NULL DEFAULT 0,
        lineCount INTEGER NOT NULL DEFAULT 0,
        itemCount REAL NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL CHECK (source IN ('manual', 'graph')),
        graphId TEXT,
        nodeId TEXT,
        externalKey TEXT,
        createdBy TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_orders_environment_placed ON orders(environmentId, placedAt DESC);
      CREATE INDEX IF NOT EXISTS idx_orders_environment_email ON orders(environmentId, customerEmail);
      CREATE TABLE IF NOT EXISTS order_lines (
        id TEXT PRIMARY KEY,
        orderId TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        sku TEXT NOT NULL,
        name TEXT NOT NULL,
        quantity REAL NOT NULL,
        unitPrice REAL NOT NULL,
        total REAL NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_order_lines_order ON order_lines(orderId, position);
      CREATE TABLE IF NOT EXISTS order_history (
        id TEXT PRIMARY KEY,
        orderId TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        at TEXT NOT NULL,
        author TEXT NOT NULL,
        kind TEXT NOT NULL,
        message TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_order_history_order ON order_history(orderId, at);
    `);
    const lineColumns = connection.prepare('PRAGMA table_info(order_lines)').all() as { name: string }[];
    if (!lineColumns.some((column) => column.name === 'image')) connection.exec("ALTER TABLE order_lines ADD COLUMN image TEXT NOT NULL DEFAULT ''");
    if (!lineColumns.some((column) => column.name === 'cost')) connection.exec('ALTER TABLE order_lines ADD COLUMN cost REAL');
    const orderColumns = connection.prepare('PRAGMA table_info(orders)').all() as { name: string }[];
    for (const column of ['paymentMethod', 'shippingMethod']) {
      if (!orderColumns.some((existing) => existing.name === column)) connection.exec(`ALTER TABLE orders ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
    }
    initializedDb = connection;
  }
  return connection;
}

const round = (value: number): number => Math.round(value * 100) / 100;

function totals(input: OrderInput): { subtotal: number; total: number; lineCount: number; itemCount: number } {
  const linesTotal = round(input.lines.reduce((sum, line) => sum + line.total, 0));
  // Without lines nor subtotal, a known total gives the subtotal (a shop export with order totals only).
  const subtotal = input.subtotal ?? (!input.lines.length && input.total !== null
    ? round(input.total - input.shippingTotal - input.taxTotal + input.discountTotal) : linesTotal);
  const total = input.total ?? round(subtotal + input.shippingTotal + input.taxTotal - input.discountTotal);
  return { subtotal, total, lineCount: input.lines.length, itemCount: input.lines.reduce((sum, line) => sum + line.quantity, 0) };
}

/**
 * An order of a live feed (a graph's Orders output), built from the source's record each time it is read: nothing is
 * stored, so it has no history and cannot be edited in Orders.
 */
export function liveOrder(environmentId: string, origin: { graphId: string; nodeId: string; key: string; externalStatus: string }, input: OrderInput): Order {
  const sums = totals(input);
  const id = `live:${origin.graphId}:${origin.nodeId}:${origin.key}`;
  return {
    ...input, ...sums, id, environmentId, externalStatus: origin.externalStatus, source: 'graph', graphId: origin.graphId, nodeId: origin.nodeId, externalKey: origin.key,
    createdBy: '', createdAt: input.placedAt, updatedAt: input.placedAt,
    lines: input.lines.map((line, position) => ({ ...line, image: line.image ?? '', cost: line.cost ?? null, id: `${id}:${position}`, position })), history: [],
  };
}

/** Next free ORD-000001 style reference of the environment, for orders created without one. */
function nextReference(environmentId: string): string {
  const rows = db().prepare("SELECT reference FROM orders WHERE environmentId = ? AND reference LIKE 'ORD-%'").all(environmentId) as { reference: string }[];
  const highest = rows.reduce((max, row) => Math.max(max, Number(row.reference.slice(4)) || 0), 0);
  return `ORD-${String(highest + 1).padStart(6, '0')}`;
}

function addHistory(orderId: string, author: string, kind: OrderHistoryEntry['kind'], message: string, at = new Date().toISOString()): void {
  db().prepare('INSERT INTO order_history (id, orderId, at, author, kind, message) VALUES (?, ?, ?, ?, ?, ?)')
    .run(newId(), orderId, at, author, kind, message.slice(0, 2000));
}

function writeLines(orderId: string, lines: OrderLineInput[]): void {
  db().prepare('DELETE FROM order_lines WHERE orderId = ?').run(orderId);
  const insert = db().prepare(`INSERT INTO order_lines (id, orderId, position, sku, name, quantity, unitPrice, total, image, cost)
    VALUES (@id, @orderId, @position, @sku, @name, @quantity, @unitPrice, @total, @image, @cost)`);
  lines.forEach((line, position) => insert.run({ ...line, image: line.image ?? '', cost: line.cost ?? null, id: newId(), orderId, position }));
}

export function getOrder(environmentId: string, id: string): Order {
  const row = db().prepare('SELECT * FROM orders WHERE id = ? AND environmentId = ?').get(id, environmentId) as OrderSummary | undefined;
  if (!row) throw new OrdersError('Order not found.', 404);
  const lines = db().prepare('SELECT id, position, sku, name, quantity, unitPrice, total, image, cost FROM order_lines WHERE orderId = ? ORDER BY position').all(id) as OrderLine[];
  const history = db().prepare('SELECT id, at, author, kind, message FROM order_history WHERE orderId = ? ORDER BY at DESC, rowid DESC').all(id) as OrderHistoryEntry[];
  return { ...row, lines, history };
}

function where(environmentId: string, filters: OrderFilters): { sql: string; params: Record<string, unknown> } {
  const clauses = ['environmentId = @environmentId'];
  const params: Record<string, unknown> = { environmentId };
  const anyOf = (column: string, value: string | string[] | undefined) => {
    // One value (callers inside the server) or several (the API's repeated parameters).
    const values = value === undefined || value === '' ? [] : Array.isArray(value) ? value : [value];
    if (!values.length) return;
    const names = values.map((value, index) => { params[`${column}${index}`] = value; return `@${column}${index}`; });
    clauses.push(`${column} IN (${names.join(', ')})`);
  };
  anyOf('status', filters.status);
  anyOf('paymentStatus', filters.paymentStatus);
  anyOf('channel', filters.channel);
  if (filters.from) { clauses.push('placedAt >= @from'); params.from = filters.from; }
  if (filters.to) { clauses.push('placedAt <= @to'); params.to = filters.to; }
  if (filters.customer) { clauses.push("(lower(customerEmail) = lower(@customer) OR (customerEmail = '' AND lower(customerName) = lower(@customer)))"); params.customer = filters.customer; }
  if (filters.q?.trim()) {
    clauses.push(`(reference LIKE @q OR customerName LIKE @q OR customerEmail LIKE @q OR customerCompany LIKE @q OR customerPhone LIKE @q
      OR notes LIKE @q OR EXISTS (SELECT 1 FROM order_lines l WHERE l.orderId = orders.id AND (l.name LIKE @q OR l.sku LIKE @q)))`);
    params.q = `%${filters.q.trim().replace(/[%_]/g, (match) => `\\${match}`)}%`;
  }
  return { sql: clauses.join(' AND ').replace(/LIKE @q/g, "LIKE @q ESCAPE '\\'"), params };
}

export function listOrders(environmentId: string, filters: OrderFilters = {}): { orders: (OrderSummary & { preview: LinePreview[] })[]; total: number } {
  const { sql, params } = where(environmentId, filters);
  const limit = Math.min(Math.max(filters.limit ?? 200, 1), 2000);
  const offset = Math.max(filters.offset ?? 0, 0);
  const orders = db().prepare(`SELECT * FROM orders WHERE ${sql} ORDER BY placedAt DESC, createdAt DESC LIMIT @limit OFFSET @offset`)
    .all({ ...params, limit, offset }) as OrderSummary[];
  const { count } = db().prepare(`SELECT COUNT(*) AS count FROM orders WHERE ${sql}`).get(params) as { count: number };
  const previews = new Map<string, LinePreview[]>();
  if (orders.length) {
    const rows = db().prepare(`SELECT orderId, name, quantity, image FROM order_lines WHERE position < ${PREVIEW_LINES} AND orderId IN (${orders.map(() => '?').join(', ')})
      ORDER BY orderId, position`).all(...orders.map((order) => order.id)) as (LinePreview & { orderId: string })[];
    for (const { orderId, ...line } of rows) previews.set(orderId, [...(previews.get(orderId) ?? []), line]);
  }
  return { orders: orders.map((order) => ({ ...order, preview: previews.get(order.id) ?? [] })), total: count };
}

export function listChannels(environmentId: string): { channel: string; count: number }[] {
  return db().prepare("SELECT channel, COUNT(*) AS count FROM orders WHERE environmentId = ? GROUP BY channel ORDER BY count DESC, channel")
    .all(environmentId) as { channel: string; count: number }[];
}

function insertOrder(environmentId: string, author: string, input: OrderInput, origin: { source: OrderSource; graphId?: string; nodeId?: string; externalKey?: string; externalStatus?: string }): Order {
  const now = new Date().toISOString();
  const computed = totals(input);
  const id = newId();
  const { lines, ...fields } = input;
  db().prepare(`INSERT INTO orders (id, environmentId, reference, channel, status, paymentStatus, externalStatus, currency, placedAt,
      customerName, customerEmail, customerPhone, customerCompany, shippingAddress, billingAddress,
      subtotal, shippingTotal, taxTotal, discountTotal, total, lineCount, itemCount, notes, paymentMethod, shippingMethod, source, graphId, nodeId, externalKey, createdBy, createdAt, updatedAt)
    VALUES (@id, @environmentId, @reference, @channel, @status, @paymentStatus, @externalStatus, @currency, @placedAt,
      @customerName, @customerEmail, @customerPhone, @customerCompany, @shippingAddress, @billingAddress,
      @subtotal, @shippingTotal, @taxTotal, @discountTotal, @total, @lineCount, @itemCount, @notes, @paymentMethod, @shippingMethod, @source, @graphId, @nodeId, @externalKey, @createdBy, @createdAt, @updatedAt)`)
    .run({
      ...fields, paymentMethod: fields.paymentMethod ?? '', shippingMethod: fields.shippingMethod ?? '', ...computed, id, environmentId, reference: input.reference || nextReference(environmentId),
      externalStatus: origin.externalStatus ?? '', source: origin.source, graphId: origin.graphId ?? null, nodeId: origin.nodeId ?? null,
      externalKey: origin.externalKey ?? null, createdBy: author, createdAt: now, updatedAt: now,
    });
  writeLines(id, lines);
  return getOrder(environmentId, id);
}

function updateRow(id: string, input: OrderInput, externalStatus?: string): void {
  const computed = totals(input);
  const { lines, ...fields } = input;
  db().prepare(`UPDATE orders SET reference = @reference, channel = @channel, status = @status, paymentStatus = @paymentStatus,
      externalStatus = COALESCE(@externalStatus, externalStatus), currency = @currency, placedAt = @placedAt,
      customerName = @customerName, customerEmail = @customerEmail, customerPhone = @customerPhone, customerCompany = @customerCompany,
      shippingAddress = @shippingAddress, billingAddress = @billingAddress, subtotal = @subtotal, shippingTotal = @shippingTotal,
      taxTotal = @taxTotal, discountTotal = @discountTotal, total = @total, lineCount = @lineCount, itemCount = @itemCount,
      notes = @notes, paymentMethod = @paymentMethod, shippingMethod = @shippingMethod, updatedAt = @updatedAt WHERE id = @id`)
    .run({ ...fields, paymentMethod: fields.paymentMethod ?? '', shippingMethod: fields.shippingMethod ?? '', ...computed, id, externalStatus: externalStatus ?? null, updatedAt: new Date().toISOString() });
  writeLines(id, lines);
}

const STATUS_WORDS: Record<string, string> = {
  pending: 'Pending', confirmed: 'Confirmed', processing: 'Processing', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled', returned: 'Returned',
  unpaid: 'Unpaid', authorized: 'Authorized', partially_paid: 'Partially paid', paid: 'Paid', partially_refunded: 'Partially refunded', refunded: 'Refunded', failed: 'Failed',
};

function statusChanges(author: string, id: string, before: Pick<OrderInput, 'status' | 'paymentStatus'>, after: Pick<OrderInput, 'status' | 'paymentStatus'>, suffix = ''): void {
  if (before.status !== after.status) addHistory(id, author, 'status', `Status: ${STATUS_WORDS[before.status]} → ${STATUS_WORDS[after.status]}${suffix}`);
  if (before.paymentStatus !== after.paymentStatus) addHistory(id, author, 'payment', `Payment: ${STATUS_WORDS[before.paymentStatus]} → ${STATUS_WORDS[after.paymentStatus]}${suffix}`);
}

export function createOrder(environmentId: string, author: string, input: OrderInput): Order {
  return db().transaction(() => {
    const order = insertOrder(environmentId, author, input, { source: 'manual' });
    addHistory(order.id, author, 'created', 'Order created.');
    return getOrder(environmentId, order.id);
  })();
}

export function updateOrder(environmentId: string, author: string, id: string, input: OrderInput, expectedUpdatedAt?: string): Order {
  return db().transaction(() => {
    const previous = getOrder(environmentId, id);
    if (expectedUpdatedAt && expectedUpdatedAt !== previous.updatedAt) throw new OrdersError('This order changed since you opened it. Reload it before saving.', 409);
    updateRow(id, { ...input, reference: input.reference || previous.reference });
    statusChanges(author, id, previous, input);
    addHistory(id, author, 'edit', 'Order details edited.');
    return getOrder(environmentId, id);
  })();
}

export function setStatus(environmentId: string, author: string, id: string, change: { status?: OrderStatus; paymentStatus?: PaymentStatus; note?: string }): Order {
  return db().transaction(() => {
    const previous = getOrder(environmentId, id);
    const next = { status: change.status ?? previous.status, paymentStatus: change.paymentStatus ?? previous.paymentStatus };
    db().prepare('UPDATE orders SET status = ?, paymentStatus = ?, updatedAt = ? WHERE id = ?').run(next.status, next.paymentStatus, new Date().toISOString(), id);
    statusChanges(author, id, previous, next, change.note ? ` — ${change.note}` : '');
    if (change.note && next.status === previous.status && next.paymentStatus === previous.paymentStatus) addHistory(id, author, 'note', change.note);
    return getOrder(environmentId, id);
  })();
}

export function addNote(environmentId: string, author: string, id: string, message: string): Order {
  return db().transaction(() => {
    getOrder(environmentId, id);
    addHistory(id, author, 'note', message);
    db().prepare('UPDATE orders SET updatedAt = ? WHERE id = ?').run(new Date().toISOString(), id);
    return getOrder(environmentId, id);
  })();
}

export function deleteOrder(environmentId: string, id: string): void {
  getOrder(environmentId, id);
  db().prepare('DELETE FROM orders WHERE id = ?').run(id);
}

/**
 * Creates or updates an order pushed by a graph output. `linkedId` is the order this row created on an earlier
 * run; with `keepLocalStatus` the statuses set in the Orders app win over the source's after the first sync.
 */
export function upsertSyncedOrder(environmentId: string, author: string, origin: { graphId: string; nodeId: string; key: string; linkedId?: string; externalStatus: string; keepLocalStatus: boolean },
  input: OrderInput): { order: Order; created: boolean } {
  return db().transaction(() => {
    const previous = origin.linkedId ? (() => { try { return getOrder(environmentId, origin.linkedId!); } catch { return undefined; } })() : undefined;
    if (!previous) {
      const order = insertOrder(environmentId, author, input, { source: 'graph', graphId: origin.graphId, nodeId: origin.nodeId, externalKey: origin.key, externalStatus: origin.externalStatus });
      addHistory(order.id, author, 'sync', `Imported from a graph${input.channel ? ` (${input.channel})` : ''}${origin.externalStatus ? ` · source status “${origin.externalStatus}”` : ''}.`);
      return { order: getOrder(environmentId, order.id), created: true };
    }
    const next = origin.keepLocalStatus ? { ...input, status: previous.status, paymentStatus: previous.paymentStatus } : input;
    updateRow(previous.id, { ...next, reference: next.reference || previous.reference }, origin.externalStatus);
    statusChanges(author, previous.id, previous, next, ' (sync)');
    return { order: getOrder(environmentId, previous.id), created: false };
  })();
}

// ── Insights ───────────────────────────────────────────────────────────────────

export type OrderStats = {
  count: number;
  byStatus: Record<string, number>;
  byPayment: Record<string, number>;
  /** Revenue per currency, cancelled / returned / refunded / failed orders left out. */
  revenue: { currency: string; total: number; orders: number; average: number }[];
  byChannel: { channel: string; orders: number; total: number; currency: string }[];
  /** Revenue of the main currency per day, oldest first. */
  /** Days with orders; `orders` and `total` count the main currency, `items` every currency. */
  daily: { day: string; orders: number; total: number; items: number }[];
  /** Articles ordered (sum of quantities), void orders left out. */
  items: number;
  toShip: number;
  awaitingPayment: number;
};

export function orderStats(environmentId: string, filters: Pick<OrderFilters, 'from' | 'to' | 'channel'> = {}): OrderStats {
  const { sql, params } = where(environmentId, filters);
  const rows = db().prepare(`SELECT status, paymentStatus, currency, channel, total, itemCount, placedAt FROM orders WHERE ${sql}`).all(params) as
    Pick<OrderSummary, 'status' | 'paymentStatus' | 'currency' | 'channel' | 'total' | 'itemCount' | 'placedAt'>[];
  const byStatus: Record<string, number> = {};
  const byPayment: Record<string, number> = {};
  const revenue = new Map<string, { total: number; orders: number }>();
  for (const row of rows) {
    byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
    byPayment[row.paymentStatus] = (byPayment[row.paymentStatus] ?? 0) + 1;
    if (isVoid(row.status, row.paymentStatus)) continue;
    const entry = revenue.get(row.currency) ?? { total: 0, orders: 0 };
    entry.total += row.total; entry.orders++;
    revenue.set(row.currency, entry);
  }
  const currencies = [...revenue.entries()].map(([currency, value]) => ({ currency, total: round(value.total), orders: value.orders, average: value.orders ? round(value.total / value.orders) : 0 }))
    .sort((a, b) => b.orders - a.orders || a.currency.localeCompare(b.currency));
  const main = currencies[0]?.currency ?? 'EUR';
  const channels = new Map<string, { orders: number; total: number }>();
  const days = new Map<string, { orders: number; total: number; items: number }>();
  let items = 0;
  for (const row of rows) {
    if (isVoid(row.status, row.paymentStatus)) continue;
    items += row.itemCount;
    const day = row.placedAt.slice(0, 10);
    const daily = days.get(day) ?? { orders: 0, total: 0, items: 0 };
    daily.items += row.itemCount;
    days.set(day, daily);
    if (row.currency !== main) continue;
    const channel = channels.get(row.channel) ?? { orders: 0, total: 0 };
    channel.orders++; channel.total += row.total;
    channels.set(row.channel, channel);
    daily.orders++; daily.total += row.total;
  }
  return {
    count: rows.length, byStatus, byPayment, revenue: currencies,
    byChannel: [...channels.entries()].map(([channel, value]) => ({ channel, orders: value.orders, total: round(value.total), currency: main })).sort((a, b) => b.total - a.total),
    daily: [...days.entries()].map(([day, value]) => ({ day, orders: value.orders, total: round(value.total), items: round(value.items) })).sort((a, b) => a.day.localeCompare(b.day)),
    items: round(items),
    toShip: rows.filter((row) => (row.status === 'confirmed' || row.status === 'processing') && !isVoid(row.status, row.paymentStatus)).length,
    awaitingPayment: rows.filter((row) => (row.paymentStatus === 'unpaid' || row.paymentStatus === 'partially_paid') && row.status !== 'cancelled').length,
  };
}

export type Customer = {
  /** The email, or the name for customers ordering without one. */
  key: string;
  name: string;
  email: string;
  phone: string;
  company: string;
  orders: number;
  /** Spent per currency, void orders left out. */
  spent: { currency: string; total: number }[];
  firstOrderAt: string;
  lastOrderAt: string;
  channels: string[];
  lastAddress: string;
};

/** Customers as the orders know them: grouped by email (or by name without one), most recent buyers first. */
export function listCustomers(environmentId: string, q = ''): Customer[] {
  const rows = db().prepare(`SELECT customerName, customerEmail, customerPhone, customerCompany, shippingAddress, channel, currency, total, status, paymentStatus, placedAt
      FROM orders WHERE environmentId = ? AND (customerEmail <> '' OR customerName <> '') ORDER BY placedAt`).all(environmentId) as OrderSummary[];
  const customers = new Map<string, Customer & { spentMap: Map<string, number> }>();
  for (const row of rows) {
    const key = row.customerEmail.trim().toLowerCase() || row.customerName.trim().toLowerCase();
    const customer = customers.get(key) ?? {
      key, name: '', email: '', phone: '', company: '', orders: 0, spent: [], firstOrderAt: row.placedAt, lastOrderAt: row.placedAt, channels: [] as string[], lastAddress: '', spentMap: new Map<string, number>(),
    };
    // The latest order has the freshest details.
    customer.name = row.customerName || customer.name;
    customer.email = row.customerEmail || customer.email;
    customer.phone = row.customerPhone || customer.phone;
    customer.company = row.customerCompany || customer.company;
    customer.lastAddress = row.shippingAddress || customer.lastAddress;
    customer.orders++;
    customer.lastOrderAt = row.placedAt;
    if (row.channel && !customer.channels.includes(row.channel)) customer.channels.push(row.channel);
    if (!isVoid(row.status, row.paymentStatus)) customer.spentMap.set(row.currency, (customer.spentMap.get(row.currency) ?? 0) + row.total);
    customers.set(key, customer);
  }
  const needle = q.trim().toLowerCase();
  return [...customers.values()]
    .map(({ spentMap, ...customer }) => ({ ...customer, spent: [...spentMap.entries()].map(([currency, total]) => ({ currency, total: round(total) })) }))
    .filter((customer) => !needle || [customer.name, customer.email, customer.phone, customer.company].some((value) => value.toLowerCase().includes(needle)))
    .sort((a, b) => b.lastOrderAt.localeCompare(a.lastOrderAt));
}
