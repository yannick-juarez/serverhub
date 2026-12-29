/**
 * Turns what shops and pipelines say about an order into the Orders app's vocabulary: lifecycle and payment
 * statuses, line items, postal addresses and amounts. Used by the API (manual orders) and by the graph sink
 * (PrestaShop, Shopify, WooCommerce or any table bound to the order schema).
 */

export const ORDER_STATUSES = ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'returned'] as const;
export const PAYMENT_STATUSES = ['unpaid', 'authorized', 'partially_paid', 'paid', 'partially_refunded', 'refunded', 'failed'] as const;
export type OrderStatus = typeof ORDER_STATUSES[number];
export type PaymentStatus = typeof PAYMENT_STATUSES[number];

export const isOrderStatus = (value: unknown): value is OrderStatus => ORDER_STATUSES.includes(value as OrderStatus);
export const isPaymentStatus = (value: unknown): value is PaymentStatus => PAYMENT_STATUSES.includes(value as PaymentStatus);

/** Orders that are not revenue: cancelled, returned, refunded or never paid because the payment failed. */
export const isVoid = (status: OrderStatus, paymentStatus: PaymentStatus): boolean =>
  status === 'cancelled' || status === 'returned' || paymentStatus === 'refunded' || paymentStatus === 'failed';

const fold = (value: string): string => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Keyword rules, first match wins. They cover the default order states of PrestaShop (French and English),
 * Shopify's financial and fulfillment statuses, WooCommerce statuses and common words.
 */
const RULES: { test: RegExp; status?: OrderStatus; payment?: PaymentStatus }[] = [
  { test: /^(unfulfilled|not fulfilled|non expedie|on hold|en suspens|scheduled|pending fulfillment|null)$/, status: 'pending' },
  { test: /^(partially refunded|partiellement rembourse|rembourse partiellement)/, payment: 'partially_refunded' },
  { test: /(refund|rembours)/, status: 'returned', payment: 'refunded' },
  { test: /(return|retour)/, status: 'returned' },
  { test: /(cancel|annul|void)/, status: 'cancelled' },
  { test: /(payment error|erreur de paiement|failed|expired|echec|echoue|declin|refus)/, payment: 'failed' },
  { test: /(deliver|livre|complete|termine|closed)/, status: 'delivered', payment: 'paid' },
  { test: /(shipped|fulfilled|expedi|in transit|en cours de livraison|envoye)/, status: 'shipped', payment: 'paid' },
  { test: /(partially paid|partiellement paye|acompte)/, payment: 'partially_paid' },
  { test: /(authori[sz]ed|autorise)/, status: 'confirmed', payment: 'authorized' },
  { test: /(processing in progress|in progress|preparation|en cours de traitement|picking|packing|partial)/, status: 'processing', payment: 'paid' },
  { test: /(backorder|reapprovisionnement)/, status: 'processing' },
  { test: /(payment accepted|paiement accepte|paiement a distance accepte|remote payment accepted|^paid$|^payee?$|^processing$|confirm)/, status: 'confirmed', payment: 'paid' },
  { test: /(awaiting|en attente|pending|unpaid|non paye|unfulfilled|^new$|^nouvelle?$|draft|brouillon|open)/, status: 'pending' },
];

/** The statuses a free-text state implies; either may be missing when the text says nothing about it. */
export function normalizeStatus(raw: unknown): { status?: OrderStatus; paymentStatus?: PaymentStatus } {
  const text = fold(typeof raw === 'string' ? raw : raw === null || raw === undefined ? '' : String(raw));
  if (!text) return {};
  const canonical = text.replace(/ /g, '_');
  // A shop says "processing", "shipped" or "delivered" once the order is paid.
  if (isOrderStatus(canonical)) return { status: canonical, ...(['processing', 'shipped', 'delivered'].includes(canonical) ? { paymentStatus: 'paid' as const } : {}) };
  if (isPaymentStatus(canonical)) return { paymentStatus: canonical };
  for (const rule of RULES) {
    if (rule.test.test(text)) return { ...(rule.status ? { status: rule.status } : {}), ...(rule.payment ? { paymentStatus: rule.payment } : {}) };
  }
  return {};
}

/** Order states of a default PrestaShop install, by id (ps_orders.current_state). */
const PRESTASHOP_STATES: Record<number, { status?: OrderStatus; paymentStatus?: PaymentStatus }> = {
  1: { status: 'pending' }, 2: { status: 'confirmed', paymentStatus: 'paid' }, 3: { status: 'processing', paymentStatus: 'paid' },
  4: { status: 'shipped', paymentStatus: 'paid' }, 5: { status: 'delivered', paymentStatus: 'paid' }, 6: { status: 'cancelled' },
  7: { status: 'returned', paymentStatus: 'refunded' }, 8: { paymentStatus: 'failed' }, 9: { status: 'processing', paymentStatus: 'paid' },
  10: { status: 'pending' }, 11: { status: 'confirmed', paymentStatus: 'paid' }, 12: { status: 'processing' }, 13: { status: 'pending' },
};

/** A payment column holding a flag (paid = 1, true, yes). */
function paymentFlag(raw: unknown): PaymentStatus | undefined {
  if (typeof raw === 'boolean') return raw ? 'paid' : 'unpaid';
  const text = fold(raw === null || raw === undefined ? '' : String(raw));
  if (/^(true|1|yes|y|oui|t)$/.test(text)) return 'paid';
  if (/^(false|0|no|n|non|f)$/.test(text)) return 'unpaid';
  return undefined;
}

/** Statuses from the source's order state and (optionally separate) payment and fulfillment states. */
export function resolveStatuses(input: { status?: unknown; paymentStatus?: unknown; fulfillmentStatus?: unknown }): { status: OrderStatus; paymentStatus: PaymentStatus } {
  const stateId = typeof input.status === 'number' ? input.status : /^\d{1,2}$/.test(String(input.status ?? '').trim()) ? Number(String(input.status).trim()) : NaN;
  const main = PRESTASHOP_STATES[stateId] ?? normalizeStatus(input.status);
  const flag = paymentFlag(input.paymentStatus);
  const payment = flag ? { paymentStatus: flag } : normalizeStatus(input.paymentStatus);
  const fulfillment = normalizeStatus(input.fulfillmentStatus);
  const paymentStatus = payment.paymentStatus ?? main.paymentStatus ?? 'unpaid';
  // A cancelled or returned order stays so, whatever its fulfillment says (Shopify keeps "unfulfilled" on cancelled orders).
  let status = main.status === 'cancelled' || main.status === 'returned' ? main.status : fulfillment.status ?? main.status ?? payment.status;
  // A paid order nobody marked otherwise is confirmed; "returned" from a refund only applies to full refunds.
  if (!status || (status === 'pending' && (paymentStatus === 'paid' || paymentStatus === 'authorized'))) status = paymentStatus === 'paid' || paymentStatus === 'authorized' ? 'confirmed' : 'pending';
  return { status, paymentStatus };
}

/** A money amount: numbers, "12.50", "12,50", "1 234,50 €", "$1,234.50". Null when nothing usable. */
export function money(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
  if (typeof value !== 'string') return null;
  let text = value.replace(/[^\d,.\-]/g, '');
  if (!text || !/\d/.test(text)) return null;
  const comma = text.lastIndexOf(',');
  const dot = text.lastIndexOf('.');
  if (comma > dot) text = text.replace(/\./g, '').replace(',', '.');
  else text = text.replace(/,/g, '');
  const number = Number(text);
  return Number.isFinite(number) ? Math.round(number * 100) / 100 : null;
}

/** `image`: a product picture's http(s) URL, empty when unknown. */
/** `cost`: the unit purchase price (from product sheets), null when unknown. */
export type OrderLineInput = { sku: string; name: string; quantity: number; unitPrice: number; total: number; image?: string; cost?: number | null };

/** An http(s) picture URL (protocol-relative ones become https), or empty. */
export function imageUrl(value: unknown): string {
  if (typeof value !== 'string') {
    // Shopify / WooCommerce style { url } or { src } objects.
    if (value && typeof value === 'object') return imageUrl((value as Record<string, unknown>).url ?? (value as Record<string, unknown>).src);
    return '';
  }
  const trimmed = value.trim();
  const url = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  return /^https?:\/\/[^\s]+$/i.test(url) && url.length <= 2000 ? url : '';
}

const firstOf = (record: Record<string, unknown>, keys: string[]): unknown => {
  for (const key of keys) if (record[key] !== undefined && record[key] !== null && record[key] !== '') return record[key];
  return undefined;
};
const text = (value: unknown): string => value === null || value === undefined ? '' : typeof value === 'object' ? '' : String(value).trim();

const NAME_KEYS = ['name', 'title', 'product_name', 'productName', 'label', 'designation', 'libelle', 'description'];
const SKU_KEYS = ['sku', 'reference', 'product_reference', 'ref', 'code', 'product_sku', 'variant_sku'];
const QUANTITY_KEYS = ['quantity', 'qty', 'product_quantity', 'quantite', 'count'];
const PRICE_KEYS = ['unitPrice', 'unit_price', 'price', 'unit_price_tax_incl', 'product_price', 'prix', 'unit_amount'];
const TOTAL_KEYS = ['total', 'total_price', 'total_price_tax_incl', 'line_total', 'amount', 'subtotal'];
const COST_KEYS = ['cost', 'unit_cost', 'cost_price', 'purchase_price', 'purchase_supplier_price', 'wholesale_price', 'original_wholesale_price', 'prix_achat', 'prix_d_achat'];
const IMAGE_KEYS = ['image', 'image_url', 'imageUrl', 'thumbnail', 'thumbnail_url', 'picture', 'photo', 'img'];

function line(record: Record<string, unknown>): OrderLineInput | null {
  const name = text(firstOf(record, NAME_KEYS)).slice(0, 300);
  const sku = text(firstOf(record, SKU_KEYS)).slice(0, 100);
  if (!name && !sku) return null;
  const quantity = money(firstOf(record, QUANTITY_KEYS)) ?? 1;
  let unitPrice = money(firstOf(record, PRICE_KEYS));
  const total = money(firstOf(record, TOTAL_KEYS));
  if (unitPrice === null) unitPrice = total !== null && quantity ? Math.round((total / quantity) * 100) / 100 : 0;
  // Shops store 0 when no purchase price was entered: unknown rather than free.
  const cost = money(firstOf(record, COST_KEYS));
  return { sku, name: name || sku, quantity, unitPrice, total: total ?? Math.round(quantity * unitPrice * 100) / 100, image: imageUrl(firstOf(record, IMAGE_KEYS)), cost: cost !== null && cost > 0 ? cost : null };
}

const asArray = (value: unknown): unknown[] => {
  if (Array.isArray(value)) return value;
  if (value === null || value === undefined || value === '') return [];
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try { return asArray(JSON.parse(trimmed)); } catch { /* not JSON: a single value */ }
    }
    if (!trimmed) return [];
    // The first separator present wins, so "Mug, blue | Poster" keeps the comma inside a name.
    const separator = ['\n', '|', ';', ','].find((candidate) => trimmed.includes(candidate));
    return separator ? trimmed.split(separator).map((item) => item.trim()) : [trimmed];
  }
  return [value];
};

/**
 * Line items from a JSON array of objects (Shopify / WooCommerce line_items, a JSON column), or from parallel
 * lists of names, SKUs, quantities and prices (a join that gathers order_detail rows into lists).
 */
export function parseLines(value: unknown, lists: { names?: unknown; skus?: unknown; quantities?: unknown; prices?: unknown } = {}): OrderLineInput[] {
  const result: OrderLineInput[] = [];
  for (const item of asArray(value)) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const parsed = line(item as Record<string, unknown>);
      if (parsed) result.push(parsed);
    } else if (text(item)) result.push({ sku: '', name: text(item).slice(0, 300), quantity: 1, unitPrice: 0, total: 0 });
  }
  if (result.length) return result.slice(0, 500);
  const names = asArray(lists.names);
  const skus = asArray(lists.skus);
  const quantities = asArray(lists.quantities);
  const prices = asArray(lists.prices);
  const count = Math.max(names.length, skus.length);
  for (let index = 0; index < count && index < 500; index++) {
    const parsed = line({ name: names[index], sku: skus[index], quantity: quantities[index], price: prices[index] });
    if (parsed) result.push(parsed);
  }
  return result;
}

const ADDRESS_KEYS = [
  ['company'], ['address1', 'address_1', 'street', 'line1', 'adresse'], ['address2', 'address_2', 'line2'],
  ['zip', 'postcode', 'postal_code', 'zipcode', 'code_postal'], ['city', 'ville'], ['province', 'state', 'region'], ['country', 'country_code', 'pays'],
];

/** A postal address as lines of text: from a string, or from a Shopify / WooCommerce / PrestaShop address object. */
export function formatAddress(value: unknown): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('{')) {
      try { return formatAddress(JSON.parse(trimmed)); } catch { /* plain text */ }
    }
    return trimmed.slice(0, 1000);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '';
  const record = value as Record<string, unknown>;
  const name = text(record.name) || [text(firstOf(record, ['first_name', 'firstname'])), text(firstOf(record, ['last_name', 'lastname']))].filter(Boolean).join(' ');
  const parts = ADDRESS_KEYS.map((keys) => text(firstOf(record, keys)));
  const [company, line1, line2, zip, city, province, country] = parts;
  return [name, company, line1, line2, [zip, city].filter(Boolean).join(' '), province, country].filter(Boolean).join('\n').slice(0, 1000);
}

/** The person named by an address object, when the source gives no customer name. */
export function addressName(value: unknown): string {
  let record = value;
  if (typeof record === 'string' && record.trim().startsWith('{')) {
    try { record = JSON.parse(record); } catch { return ''; }
  }
  if (!record || typeof record !== 'object' || Array.isArray(record)) return '';
  const object = record as Record<string, unknown>;
  return text(object.name) || [text(firstOf(object, ['first_name', 'firstname'])), text(firstOf(object, ['last_name', 'lastname']))].filter(Boolean).join(' ');
}

/** A three-letter currency code; symbols are recognised, anything else falls back. */
export function currencyCode(value: unknown, fallback = 'EUR'): string {
  const raw = text(value).toUpperCase();
  if (/^[A-Z]{3}$/.test(raw)) return raw;
  const symbols: Record<string, string> = { '€': 'EUR', '$': 'USD', '£': 'GBP', '¥': 'JPY', 'CHF': 'CHF', 'FR': 'CHF' };
  return symbols[raw] ?? fallback;
}
