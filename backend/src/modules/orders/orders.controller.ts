import type { Request, Response } from 'express';
import * as orders from './orders.service';
import type { OrderInput } from './orders.service';
import { currencyCode, imageUrl, isOrderStatus, isPaymentStatus, type OrderLineInput } from './orders.normalize';
import { getPrimaryEnvironmentId } from '../environments/environments.service';
import { appLevel, levelAllows, type AppLevel } from '../environments/permissions';
import { listContacts, saveContact } from '../contacts/contacts.service';
import { parseContactInput } from '../contacts/contacts.controller';

const MAX_AMOUNT = 1e12;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new orders.OrdersError('A JSON object is required.');
  return value as Record<string, unknown>;
}

function text(value: unknown, field: string, max: number, required = false): string {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw new orders.OrdersError(`${field}: ${required ? 'nonempty ' : ''}text of at most ${max} characters is required.`);
  }
  return value.trim();
}

function amount(value: unknown, field: string, allowNegative = false): number {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > MAX_AMOUNT || (!allowNegative && value < 0)) {
    throw new orders.OrdersError(`${field}: a number${allowNegative ? '' : ' of at least 0'} is required.`);
  }
  return Math.round(value * 100) / 100;
}

/** An amount left empty to be computed (subtotal, total). */
const optionalAmount = (value: unknown, field: string, allowNegative = false): number | null =>
  value === null || value === undefined || value === '' ? null : amount(value, field, allowNegative);

function date(value: unknown): string {
  if (value === undefined || value === null || value === '') return new Date().toISOString();
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new orders.OrdersError('Order date: a valid date is required.');
  return new Date(value).toISOString();
}

function lines(value: unknown): OrderLineInput[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 500) throw new orders.OrdersError('Lines: a list of at most 500 lines is required.');
  return value.map((item, index) => {
    const line = object(item);
    const name = text(line.name, `Line ${index + 1} name`, 300);
    const sku = text(line.sku, `Line ${index + 1} SKU`, 100);
    if (!name && !sku) throw new orders.OrdersError(`Line ${index + 1}: a product name or SKU is required.`);
    const quantity = amount(line.quantity, `Line ${index + 1} quantity`);
    const unitPrice = amount(line.unitPrice, `Line ${index + 1} unit price`);
    const total = line.total === undefined || line.total === null ? Math.round(quantity * unitPrice * 100) / 100 : amount(line.total, `Line ${index + 1} total`);
    const image = line.image === undefined || line.image === null || line.image === '' ? '' : imageUrl(line.image);
    if (line.image && !image) throw new orders.OrdersError(`Line ${index + 1} image: an http(s) URL is required.`);
    const cost = line.cost === undefined || line.cost === null || line.cost === '' ? null : amount(line.cost, `Line ${index + 1} purchase price`);
    return { name: name || sku, sku, quantity, unitPrice, total, image, cost };
  });
}

export function orderInput(body: unknown): OrderInput {
  const value = object(body);
  const status = value.status ?? 'pending';
  const paymentStatus = value.paymentStatus ?? 'unpaid';
  if (!isOrderStatus(status)) throw new orders.OrdersError('Invalid order status.');
  if (!isPaymentStatus(paymentStatus)) throw new orders.OrdersError('Invalid payment status.');
  const email = text(value.customerEmail, 'Customer email', 320);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new orders.OrdersError('Customer email is invalid.');
  const currency = text(value.currency, 'Currency', 3) || 'EUR';
  if (currencyCode(currency, '') !== currency.toUpperCase()) throw new orders.OrdersError('Currency: a three-letter code (EUR, USD…) is required.');
  return {
    reference: text(value.reference, 'Reference', 100),
    channel: text(value.channel, 'Channel', 100),
    status, paymentStatus, currency: currency.toUpperCase(),
    placedAt: date(value.placedAt),
    customerName: text(value.customerName, 'Customer name', 200),
    customerEmail: email,
    customerPhone: text(value.customerPhone, 'Customer phone', 50),
    customerCompany: text(value.customerCompany, 'Company', 200),
    shippingAddress: text(value.shippingAddress, 'Shipping address', 1000),
    billingAddress: text(value.billingAddress, 'Billing address', 1000),
    shippingTotal: amount(value.shippingTotal, 'Shipping'),
    taxTotal: amount(value.taxTotal, 'Tax'),
    discountTotal: amount(value.discountTotal, 'Discount'),
    subtotal: optionalAmount(value.subtotal, 'Subtotal'),
    total: optionalAmount(value.total, 'Total', true),
    notes: text(value.notes, 'Notes', 5000),
    paymentMethod: text(value.paymentMethod, 'Payment method', 100),
    shippingMethod: text(value.shippingMethod, 'Shipping method', 100),
    lines: lines(value.lines),
  };
}

function actor(req: Request): { environmentId: string; username: string } {
  if (!req.user) throw new orders.OrdersError('Authentication required.', 401);
  return { environmentId: req.environment?.id ?? getPrimaryEnvironmentId(), username: req.user.username };
}

const query = (req: Request, key: string): string | undefined => typeof req.query[key] === 'string' ? (req.query[key] as string) : undefined;
/** `?status=a&status=b`, or `?status=a,b` where values never hold commas (statuses); at most 50 values. */
function queryList(req: Request, key: string, commas = false): string[] | undefined {
  const raw = req.query[key];
  const values = (Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]).filter((value): value is string => typeof value === 'string');
  const items = commas ? values.flatMap((value) => value.split(',')).map((value) => value.trim()).filter(Boolean) : values;
  if (items.length > 50) throw new orders.OrdersError(`${key}: at most 50 values.`);
  return items.length ? [...new Set(items)] : undefined;
}

export async function list(req: Request, res: Response): Promise<void> {
  const { environmentId } = actor(req);
  const limit = Number(query(req, 'limit'));
  const offset = Number(query(req, 'offset'));
  res.json({
    success: true,
    data: orders.listOrders(environmentId, {
      q: query(req, 'q'), status: queryList(req, 'status', true), paymentStatus: queryList(req, 'paymentStatus', true), channel: queryList(req, 'channel'),
      from: query(req, 'from'), to: query(req, 'to'), customer: query(req, 'customer'),
      ...(Number.isInteger(limit) ? { limit } : {}), ...(Number.isInteger(offset) ? { offset } : {}),
    }),
  });
}

export async function stats(req: Request, res: Response): Promise<void> {
  const { environmentId } = actor(req);
  res.json({ success: true, data: orders.orderStats(environmentId, { from: query(req, 'from'), to: query(req, 'to'), channel: queryList(req, 'channel') }) });
}

export async function channels(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: orders.listChannels(actor(req).environmentId) });
}

const contactsAllow = (req: Request, level: AppLevel): boolean => !req.environment || levelAllows(appLevel(req.environment, 'contacts'), level);

export async function customers(req: Request, res: Response): Promise<void> {
  const { environmentId } = actor(req);
  const list = orders.listCustomers(environmentId, query(req, 'q') ?? '');
  // Customers already in Contacts (matched by email) link to their card.
  const byEmail = new Map<string, string>();
  if (contactsAllow(req, 'read')) {
    for (const contact of listContacts(environmentId)) for (const email of contact.emails) byEmail.set(email.value.toLowerCase(), contact.id);
  }
  res.json({ success: true, data: list.map((customer) => ({ ...customer, contactId: customer.email ? byEmail.get(customer.email.toLowerCase()) ?? null : null })) });
}

/** POST /customers/contact { key } – adds a customer to Contacts from their latest order details. */
export async function customerToContact(req: Request, res: Response): Promise<void> {
  const { environmentId, username } = actor(req);
  if (!contactsAllow(req, 'write')) throw new orders.OrdersError('You cannot add contacts in this environment.', 403);
  const key = text(object(req.body).key, 'Customer', 320, true).toLowerCase();
  const customer = orders.listCustomers(environmentId).find((item) => item.key === key);
  if (!customer) throw new orders.OrdersError('Customer not found.', 404);
  if (customer.email && listContacts(environmentId).some((contact) => contact.emails.some((email) => email.value.toLowerCase() === customer.email.toLowerCase()))) {
    throw new orders.OrdersError('A contact with this email already exists.', 409);
  }
  const [givenName, ...rest] = customer.name.split(/\s+/);
  const lines = customer.lastAddress.split('\n');
  const contact = saveContact(environmentId, username, parseContactInput({
    kind: 'person', name: customer.name || customer.email, givenName: givenName ?? '', familyName: rest.join(' '),
    jobTitle: '', company: customer.company, birthday: '',
    emails: customer.email ? [{ label: 'work', value: customer.email }] : [],
    phones: /^\+?[\d\s().-]{6,}$/.test(customer.phone) ? [{ label: 'mobile', value: customer.phone }] : [],
    socials: [],
    addresses: customer.lastAddress ? [{ label: 'shipping', street: lines.slice(1, -2).join(', ') || lines[0], postalCode: '', city: lines.at(-2) ?? '', country: lines.at(-1) ?? '' }] : [],
    relations: [], tags: ['Customer'], notes: `Customer since ${customer.firstOrderAt.slice(0, 10)} · ${customer.orders} order${customer.orders > 1 ? 's' : ''}.`, favorite: false,
  }));
  res.status(201).json({ success: true, data: { contactId: contact.id } });
}

export async function get(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: orders.getOrder(actor(req).environmentId, req.params.id) });
}

export async function create(req: Request, res: Response): Promise<void> {
  const { environmentId, username } = actor(req);
  res.status(201).json({ success: true, data: orders.createOrder(environmentId, username, orderInput(req.body)) });
}

export async function update(req: Request, res: Response): Promise<void> {
  const { environmentId, username } = actor(req);
  const expected = object(req.body).expectedUpdatedAt;
  res.json({ success: true, data: orders.updateOrder(environmentId, username, req.params.id, orderInput(req.body), typeof expected === 'string' ? expected : undefined) });
}

export async function status(req: Request, res: Response): Promise<void> {
  const { environmentId, username } = actor(req);
  const body = object(req.body);
  if (body.status !== undefined && !isOrderStatus(body.status)) throw new orders.OrdersError('Invalid order status.');
  if (body.paymentStatus !== undefined && !isPaymentStatus(body.paymentStatus)) throw new orders.OrdersError('Invalid payment status.');
  if (body.status === undefined && body.paymentStatus === undefined) throw new orders.OrdersError('Give a status or a payment status.');
  const note = text(body.note, 'Note', 500);
  res.json({ success: true, data: orders.setStatus(environmentId, username, req.params.id, { status: body.status, paymentStatus: body.paymentStatus, ...(note ? { note } : {}) }) });
}

export async function note(req: Request, res: Response): Promise<void> {
  const { environmentId, username } = actor(req);
  res.status(201).json({ success: true, data: orders.addNote(environmentId, username, req.params.id, text(object(req.body).message, 'Note', 2000, true)) });
}

export async function remove(req: Request, res: Response): Promise<void> {
  orders.deleteOrder(actor(req).environmentId, req.params.id);
  res.json({ success: true, message: 'Order deleted.' });
}
