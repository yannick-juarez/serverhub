/**
 * Shopify nodes of Graph: orders (and their lines), customers, products (and their variants) read from a store saved
 * in Sources, plus a read-only GraphQL request for everything else. Rows use column names the Order and Contact
 * bindings recognise, so Shopify orders → Bind → Order → Orders output needs no manual binding.
 *
 * Two ways to read: page by page (cursor pagination, the page size halves when Shopify finds a page too costly), or
 * a bulk operation (Shopify prepares a JSONL export asynchronously: no cost limit, meant for large stores).
 */
import { ShopifyGraphqlError, shopifyCacheGet, shopifyCacheSet, shopifyGraphql, timing } from '../connections/shopify';
import { readOrder, type ReadOrder } from './graphs.catalog';

export type Row = Record<string, unknown>;
type Node = Record<string, unknown>;
export class ShopifyNodeError extends Error {}

export const SHOPIFY_PAGED_MAX = 10_000;
export const SHOPIFY_BULK_MAX = 1_000_000;
const BULK_MAX_WAIT_MS = 10 * 60_000;
/** Lines (or variants) read with each order (or product); the few records holding more are completed one by one. */
const NESTED_PAGE = 10;
const NESTED_FOLLOW_PAGE = 50;

// ── Queries ────────────────────────────────────────────────────────────────────

const money = (field: string, withCurrency = false) => `${field} { shopMoney { amount${withCurrency ? ' currencyCode' : ''} } }`;
const ADDRESS = 'name firstName lastName company address1 address2 zip city province country countryCodeV2 phone';

type Resource = {
  root: string;
  /** GraphQL type of one record, to read the rest of its nested items. */
  type: string;
  fields: string;
  nested: { field: string; type: string; fields: string }[];
};

const RESOURCES: Record<'orders' | 'customers' | 'products', Resource> = {
  orders: {
    root: 'orders',
    type: 'Order',
    fields: `id legacyResourceId name createdAt processedAt updatedAt cancelledAt closedAt displayFinancialStatus displayFulfillmentStatus
      email phone currencyCode note tags sourceName test paymentGatewayNames shippingLine { title }
      ${money('subtotalPriceSet')} ${money('totalPriceSet', true)} ${money('totalTaxSet')} ${money('totalShippingPriceSet')} ${money('totalDiscountsSet')} ${money('totalRefundedSet')}
      customer { id legacyResourceId firstName lastName displayName createdAt defaultEmailAddress { emailAddress } defaultPhoneNumber { phoneNumber } }
      shippingAddress { ${ADDRESS} } billingAddress { ${ADDRESS} }`,
    nested: [{ field: 'lineItems', type: 'LineItem', fields: `id name title sku vendor quantity image { url } variant { id legacyResourceId } product { id legacyResourceId }
      ${money('originalUnitPriceSet')} ${money('discountedTotalSet')}` }],
  },
  customers: {
    root: 'customers',
    type: 'Customer',
    fields: `id legacyResourceId firstName lastName displayName createdAt updatedAt numberOfOrders state verifiedEmail tags note
      defaultEmailAddress { emailAddress } defaultPhoneNumber { phoneNumber } amountSpent { amount currencyCode }
      defaultAddress { company address1 address2 zip city province country countryCodeV2 }`,
    nested: [],
  },
  products: {
    root: 'products',
    type: 'Product',
    fields: `id legacyResourceId title handle status vendor productType tags createdAt updatedAt totalInventory onlineStoreUrl
      priceRangeV2 { minVariantPrice { amount currencyCode } maxVariantPrice { amount } } featuredMedia { preview { image { url } } }`,
    nested: [{ field: 'variants', type: 'ProductVariant', fields: 'id legacyResourceId title sku barcode price compareAtPrice inventoryQuantity selectedOptions { name value }' }],
  },
};

/** Sort of paged reads: Shopify sorts orders, customers and products by these keys. */
const SORTS: Record<ReadOrder, string> = {
  newest: 'sortKey: CREATED_AT, reverse: true', oldest: 'sortKey: CREATED_AT, reverse: false', updated: 'sortKey: UPDATED_AT, reverse: true',
  id_desc: 'sortKey: ID, reverse: true', id_asc: 'sortKey: ID, reverse: false',
};
/** The same order applied to records already read (a bulk export comes in Shopify's own order). */
function sortNodes(nodes: Node[], order: ReadOrder): Node[] {
  const value = (node: Node): number => order === 'id_desc' || order === 'id_asc' ? Number(node.legacyResourceId) || 0
    : Date.parse(String(order === 'updated' ? node.updatedAt : node.createdAt)) || 0;
  const direction = order === 'oldest' || order === 'id_asc' ? 1 : -1;
  return nodes.sort((a, b) => direction * (value(a) - value(b)));
}

function pagedQuery(resource: Resource, order: ReadOrder): string {
  const nested = resource.nested.map((item) => `${item.field}(first: ${NESTED_PAGE}) { pageInfo { hasNextPage endCursor } edges { node { ${item.fields} } } }`).join(' ');
  return `query ServerHubPage($first: Int!, $cursor: String, $query: String) {
    ${resource.root}(first: $first, after: $cursor, query: $query, ${SORTS[order]}) {
      pageInfo { hasNextPage endCursor } edges { node { ${resource.fields} ${nested} } }
    }
  }`;
}

function bulkQuery(resource: Resource, search: string): string {
  const nested = resource.nested.map((item) => `${item.field} { edges { node { ${item.fields} } } }`).join(' ');
  return `{ ${resource.root}${search ? `(query: ${JSON.stringify(search)})` : ''} { edges { node { ${resource.fields} ${nested} } } } }`;
}

/** Connections (edges / nodes) become arrays of their nodes, at every depth. */
function unwrap(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(unwrap);
  if (!value || typeof value !== 'object') return value;
  const object = value as Node;
  if (Array.isArray(object.edges)) return object.edges.map((edge) => unwrap((edge as Node).node));
  if (Array.isArray(object.nodes) && Object.keys(object).every((key) => key === 'nodes' || key === 'pageInfo')) return object.nodes.map(unwrap);
  return Object.fromEntries(Object.entries(object).filter(([key]) => key !== 'pageInfo').map(([key, item]) => [key, unwrap(item)]));
}

type Fetch = { environmentId: string; connectionId: string };
type ReadOptions = { search: string; limit: number; mode: 'paged' | 'bulk'; cacheTtl: number; order: ReadOrder };

type Connection = { pageInfo?: { hasNextPage?: boolean; endCursor?: string | null }; edges: { node: Node }[] };

/** Reads the nested items (lines, variants) left out of a record's first page, and adds them to the record. */
async function completeNested(target: Fetch, resource: Resource, record: Node): Promise<void> {
  for (const item of resource.nested) {
    const nested = record[item.field] as Connection | undefined;
    let pageInfo = nested?.pageInfo;
    let pageSize = NESTED_FOLLOW_PAGE;
    const query = `query ServerHubNested($id: ID!, $first: Int!, $cursor: String) { node(id: $id) { ... on ${resource.type} {
      ${item.field}(first: $first, after: $cursor) { pageInfo { hasNextPage endCursor } edges { node { ${item.fields} } } } } } }`;
    while (nested && pageInfo?.hasNextPage && pageInfo.endCursor) {
      let data: Record<string, unknown>;
      try {
        ({ data } = await shopifyGraphql(target.environmentId, target.connectionId, query, { id: record.id, first: pageSize, cursor: pageInfo.endCursor }));
      } catch (error) {
        if (error instanceof ShopifyGraphqlError && error.codes.includes('MAX_COST_EXCEEDED') && pageSize > 1) { pageSize = Math.floor(pageSize / 2); continue; }
        throw new ShopifyNodeError((error as Error).message);
      }
      const next = (data.node as Node | null | undefined)?.[item.field] as Connection | undefined;
      if (!next) throw new ShopifyNodeError(`Shopify did not return the remaining ${item.field} of ${String(record.name ?? record.title ?? record.id)}: run it again.`);
      nested.edges.push(...next.edges);
      pageInfo = next.pageInfo;
    }
  }
}

async function readPaged(target: Fetch, resource: Resource, options: ReadOptions, warnings: string[]): Promise<Node[]> {
  const query = pagedQuery(resource, options.order);
  const nodes: Node[] = [];
  let cursor: string | null = null;
  // Shopify caps one request at 1,000 cost points: nested lines make orders and products costly per item.
  let pageSize = resource.nested.length ? 10 : 100;
  while (nodes.length < options.limit) {
    let data: Record<string, unknown>;
    try {
      ({ data } = await shopifyGraphql(target.environmentId, target.connectionId, query, { first: Math.min(pageSize, options.limit - nodes.length), cursor, query: options.search || null }));
    } catch (error) {
      if (error instanceof ShopifyGraphqlError && error.codes.includes('MAX_COST_EXCEEDED') && pageSize > 1) { pageSize = Math.max(1, Math.floor(pageSize / 2)); continue; }
      throw new ShopifyNodeError((error as Error).message);
    }
    const connection = data[resource.root] as { pageInfo: { hasNextPage: boolean; endCursor: string | null }; edges: { node: Node }[] } | undefined;
    if (!connection) throw new ShopifyNodeError(`Shopify returned no ${resource.root}.`);
    for (const edge of connection.edges) {
      await completeNested(target, resource, edge.node);
      nodes.push(unwrap(edge.node) as Node);
    }
    if (!connection.pageInfo.hasNextPage || !connection.pageInfo.endCursor) break;
    cursor = connection.pageInfo.endCursor;
  }
  if (nodes.length >= options.limit) warnings.push(`Stopped at ${options.limit.toLocaleString('en')} ${resource.root} (Keep at most).`);
  return nodes;
}

const BULK_HOSTS = [/^storage\.googleapis\.com$/, /(^|\.)shopifycloud\.com$/, /(^|\.)shopify\.com$/];

async function readBulk(target: Fetch, resource: Resource, options: ReadOptions, warnings: string[]): Promise<Node[]> {
  const call = (query: string, variables?: Record<string, unknown>) => shopifyGraphql(target.environmentId, target.connectionId, query, variables)
    .catch((error: Error) => { throw new ShopifyNodeError(error.message); });
  const started = await call(`mutation ServerHubBulk($query: String!) { bulkOperationRunQuery(query: $query) { bulkOperation { id status } userErrors { field message } } }`,
    { query: bulkQuery(resource, options.search) });
  const run = (started.data as { bulkOperationRunQuery?: { bulkOperation: { id: string } | null; userErrors: { message: string }[] } }).bulkOperationRunQuery;
  if (!run?.bulkOperation) throw new ShopifyNodeError(`Shopify refused the bulk export: ${run?.userErrors.map((error) => error.message).join(' · ') || 'unknown reason'}.`);
  const deadline = Date.now() + BULK_MAX_WAIT_MS;
  type Operation = { status: string; errorCode: string | null; objectCount: string; url: string | null; partialDataUrl: string | null };
  let operation: Operation | undefined;
  for (let wait = 1000; ; wait = Math.min(wait * 1.5, 10_000)) {
    const { data } = await call(`query ServerHubBulkStatus($id: ID!) { node(id: $id) { ... on BulkOperation { status errorCode objectCount url partialDataUrl } } }`, { id: run.bulkOperation.id });
    operation = (data as { node?: Operation }).node;
    if (!operation || !['CREATED', 'RUNNING', 'CANCELING'].includes(operation.status)) break;
    if (Date.now() > deadline) throw new ShopifyNodeError('The bulk export is still running after 10 minutes: run the graph again later, it will reuse the result if it finished.');
    await timing.sleep(wait);
  }
  if (!operation || operation.status !== 'COMPLETED') {
    if (!operation?.partialDataUrl) throw new ShopifyNodeError(`The bulk export ${operation ? `ended as ${operation.status.toLowerCase()}${operation.errorCode ? ` (${operation.errorCode})` : ''}` : 'disappeared'}.`);
    warnings.push(`The bulk export ended as ${operation.status.toLowerCase()}: partial data.`);
  }
  const url = operation.url ?? operation.partialDataUrl;
  if (!url) return [];
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !BULK_HOSTS.some((host) => host.test(parsed.hostname))) throw new ShopifyNodeError('Unexpected bulk export location.');
  const response = await fetch(parsed, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new ShopifyNodeError(`The bulk export could not be downloaded (HTTP ${response.status}).`);
  const text = await response.text();
  const byId = new Map<string, Node>();
  const nodes: Node[] = [];
  const nestedFor = new Map(resource.nested.map((item) => [item.type, item.field]));
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const object = JSON.parse(line) as Node;
    const parentId = object.__parentId as string | undefined;
    if (parentId) {
      const parent = byId.get(parentId);
      const type = /^gid:\/\/shopify\/([^/]+)\//.exec(String(object.id ?? ''))?.[1] ?? '';
      const field = nestedFor.get(type);
      if (parent && field) { delete object.__parentId; ((parent[field] ??= []) as Node[]).push(unwrap(object) as Node); }
      continue;
    }
    if (nodes.length >= SHOPIFY_BULK_MAX) continue;
    const node = unwrap(object) as Node;
    for (const item of resource.nested) node[item.field] = [];
    byId.set(String(object.id), node);
    nodes.push(node);
  }
  // Every record is kept until the export is read, so that "Keep at most" keeps the first ones in the chosen order.
  if (nodes.length > options.limit) warnings.push(`Kept the first ${options.limit.toLocaleString('en')} of ${nodes.length.toLocaleString('en')} ${resource.root} (Keep at most).`);
  return sortNodes(nodes, options.order).slice(0, options.limit);
}

async function read(target: Fetch, kind: keyof typeof RESOURCES, options: ReadOptions, warnings: string[]): Promise<Node[]> {
  const key = JSON.stringify([kind, options.search, options.limit, options.mode, options.order]);
  const cached = shopifyCacheGet<{ nodes: Node[]; warnings: string[] }>(target.connectionId, key, options.cacheTtl);
  if (cached) { warnings.push(...cached.warnings); return cached.nodes; }
  const own: string[] = [];
  const nodes = options.mode === 'bulk' ? await readBulk(target, RESOURCES[kind], options, own) : await readPaged(target, RESOURCES[kind], options, own);
  if (options.cacheTtl > 0) shopifyCacheSet(target.connectionId, key, { nodes, warnings: own });
  warnings.push(...own);
  return nodes;
}

// ── Rows ───────────────────────────────────────────────────────────────────────

const amount = (value: unknown): number | null => {
  const raw = (value as { shopMoney?: { amount?: unknown }; amount?: unknown } | null | undefined);
  const number = Number(raw?.shopMoney?.amount ?? raw?.amount ?? NaN);
  return Number.isFinite(number) ? number : null;
};
const lower = (value: unknown): string => typeof value === 'string' ? value.toLowerCase() : '';
const legacy = (value: unknown): string => {
  const object = value as { legacyResourceId?: unknown; id?: unknown } | null | undefined;
  return object ? String(object.legacyResourceId ?? /\/(\d+)$/.exec(String(object.id ?? ''))?.[1] ?? '') : '';
};
/** "shopify_payments, paypal" → "Shopify Payments, Paypal". */
const gatewayNames = (value: unknown): string => (Array.isArray(value) ? value : []).map((name) => String(name).replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())).join(', ');
const list = (value: unknown): string => Array.isArray(value) ? value.join(', ') : typeof value === 'string' ? value : '';

function address(value: unknown): Row | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Node;
  return {
    name: item.name ?? '', first_name: item.firstName ?? '', last_name: item.lastName ?? '', company: item.company ?? '',
    address1: item.address1 ?? '', address2: item.address2 ?? '', zip: item.zip ?? '', city: item.city ?? '', province: item.province ?? '',
    country: item.country ?? '', country_code: item.countryCodeV2 ?? '', phone: item.phone ?? '',
  };
}

export const LINE_COLUMNS = ['order_id', 'order_reference', 'order_created_at', 'line_id', 'product_id', 'variant_id', 'sku', 'name', 'title', 'vendor', 'quantity', 'price', 'total', 'currency', 'image_url', 'cost'];
export const ORDER_COLUMNS = ['id', 'reference', 'created_at', 'processed_at', 'updated_at', 'status', 'financial_status', 'fulfillment_status', 'currency',
  'customer_id', 'customer_name', 'customer_created_at', 'email', 'phone', 'company', 'subtotal_price', 'total_shipping', 'total_tax', 'total_discounts', 'total_price', 'total_refunded',
  'line_count', 'item_count', 'shipping_address', 'billing_address', 'line_items', 'note', 'tags', 'source', 'test', 'payment_method', 'shipping_method', 'gid'];

function orderRows(nodes: Node[]): { orders: Row[]; lines: Row[] } {
  const orders: Row[] = [];
  const lines: Row[] = [];
  for (const node of nodes) {
    const customer = (node.customer ?? null) as Node | null;
    const shipping = address(node.shippingAddress);
    const currency = (node.totalPriceSet as { shopMoney?: { currencyCode?: string } } | undefined)?.shopMoney?.currencyCode ?? node.currencyCode ?? '';
    const items = ((node.lineItems ?? []) as Node[]).map((line) => {
      const quantity = Number(line.quantity ?? 0);
      const price = amount(line.originalUnitPriceSet) ?? 0;
      return {
        id: legacy({ id: line.id }), name: line.name ?? line.title ?? '', title: line.title ?? '', sku: line.sku ?? '', vendor: line.vendor ?? '', quantity, price,
        total: amount(line.discountedTotalSet) ?? Math.round(quantity * price * 100) / 100,
        product_id: legacy(line.product), variant_id: legacy(line.variant), image_url: (line.image as { url?: string } | null | undefined)?.url ?? '',
      };
    });
    const id = legacy(node);
    orders.push({
      id, reference: node.name ?? '', created_at: node.createdAt ?? null, processed_at: node.processedAt ?? null, updated_at: node.updatedAt ?? null,
      status: node.cancelledAt ? 'cancelled' : node.closedAt ? 'closed' : 'open',
      financial_status: lower(node.displayFinancialStatus), fulfillment_status: lower(node.displayFulfillmentStatus), currency,
      customer_id: legacy(customer),
      customer_name: (customer?.displayName as string | undefined) || [customer?.firstName, customer?.lastName].filter(Boolean).join(' ') || (shipping?.name as string) || '',
      customer_created_at: (customer?.createdAt as string | undefined) ?? null,
      email: node.email || (customer?.defaultEmailAddress as Node | undefined)?.emailAddress || '',
      phone: node.phone || (customer?.defaultPhoneNumber as Node | undefined)?.phoneNumber || shipping?.phone || '',
      company: shipping?.company ?? '',
      subtotal_price: amount(node.subtotalPriceSet), total_shipping: amount(node.totalShippingPriceSet), total_tax: amount(node.totalTaxSet),
      total_discounts: amount(node.totalDiscountsSet), total_price: amount(node.totalPriceSet), total_refunded: amount(node.totalRefundedSet),
      line_count: items.length, item_count: items.reduce((sum, item) => sum + item.quantity, 0),
      shipping_address: shipping, billing_address: address(node.billingAddress), line_items: items,
      note: node.note ?? '', tags: list(node.tags), source: node.sourceName ?? '', test: node.test === true,
      payment_method: gatewayNames(node.paymentGatewayNames), shipping_method: (node.shippingLine as { title?: string } | null | undefined)?.title ?? '', gid: node.id,
    });
    for (const item of items) {
      lines.push({ order_id: id, order_reference: node.name ?? '', order_created_at: node.createdAt ?? null, line_id: item.id, product_id: item.product_id, variant_id: item.variant_id,
        sku: item.sku, name: item.name, title: item.title, vendor: item.vendor, quantity: item.quantity, price: item.price, total: item.total, currency, image_url: item.image_url, cost: null });
    }
  }
  return { orders, lines };
}

export const CUSTOMER_COLUMNS = ['id', 'name', 'first_name', 'last_name', 'email', 'phone', 'company', 'address1', 'address2', 'zip', 'city', 'province', 'country', 'country_code',
  'orders_count', 'amount_spent', 'currency', 'state', 'verified_email', 'tags', 'note', 'created_at', 'updated_at', 'gid'];

function customerRows(nodes: Node[]): Row[] {
  return nodes.map((node) => {
    const place = (node.defaultAddress ?? {}) as Node;
    const spent = node.amountSpent as { amount?: string; currencyCode?: string } | undefined;
    return {
      id: legacy(node), name: node.displayName || [node.firstName, node.lastName].filter(Boolean).join(' '), first_name: node.firstName ?? '', last_name: node.lastName ?? '',
      email: (node.defaultEmailAddress as Node | undefined)?.emailAddress ?? '', phone: (node.defaultPhoneNumber as Node | undefined)?.phoneNumber ?? '',
      company: place.company ?? '', address1: place.address1 ?? '', address2: place.address2 ?? '', zip: place.zip ?? '', city: place.city ?? '', province: place.province ?? '',
      country: place.country ?? '', country_code: place.countryCodeV2 ?? '', orders_count: Number(node.numberOfOrders ?? 0), amount_spent: amount(spent),
      currency: spent?.currencyCode ?? '', state: lower(node.state), verified_email: node.verifiedEmail === true, tags: list(node.tags), note: node.note ?? '',
      created_at: node.createdAt ?? null, updated_at: node.updatedAt ?? null, gid: node.id,
    };
  });
}

export const PRODUCT_COLUMNS = ['id', 'title', 'handle', 'status', 'vendor', 'product_type', 'tags', 'total_inventory', 'min_price', 'max_price', 'currency', 'variants_count',
  'image_url', 'url', 'created_at', 'updated_at', 'gid'];
export const VARIANT_COLUMNS = ['id', 'product_id', 'product_title', 'name', 'title', 'sku', 'barcode', 'price', 'compare_at_price', 'inventory_quantity', 'options', 'image_url', 'gid'];

function productRows(nodes: Node[]): { products: Row[]; variants: Row[] } {
  const products: Row[] = [];
  const variants: Row[] = [];
  for (const node of nodes) {
    const range = (node.priceRangeV2 ?? {}) as { minVariantPrice?: { amount?: string; currencyCode?: string }; maxVariantPrice?: { amount?: string } };
    const image = ((node.featuredMedia as Node | undefined)?.preview as Node | undefined)?.image as { url?: string } | undefined;
    const items = (node.variants ?? []) as Node[];
    const id = legacy(node);
    products.push({
      id, title: node.title ?? '', handle: node.handle ?? '', status: lower(node.status), vendor: node.vendor ?? '', product_type: node.productType ?? '', tags: list(node.tags),
      total_inventory: node.totalInventory ?? null, min_price: amount(range.minVariantPrice), max_price: amount(range.maxVariantPrice), currency: range.minVariantPrice?.currencyCode ?? '',
      variants_count: items.length, image_url: image?.url ?? '', url: node.onlineStoreUrl ?? '', created_at: node.createdAt ?? null, updated_at: node.updatedAt ?? null, gid: node.id,
    });
    for (const variant of items) {
      const options = ((variant.selectedOptions ?? []) as { name: string; value: string }[]).map((option) => `${option.name}: ${option.value}`).join(' / ');
      variants.push({
        id: legacy(variant), product_id: id, product_title: node.title ?? '',
        name: variant.title && variant.title !== 'Default Title' ? `${node.title} - ${variant.title}` : node.title ?? '', title: variant.title ?? '',
        sku: variant.sku ?? '', barcode: variant.barcode ?? '', price: Number(variant.price ?? NaN) || 0,
        compare_at_price: variant.compareAtPrice ? Number(variant.compareAtPrice) : null, inventory_quantity: variant.inventoryQuantity ?? null,
        options, image_url: image?.url ?? '', gid: variant.id,
      });
    }
  }
  return { products, variants };
}

// ── Node entry points ───────────────────────────────────────────────────────────

export function readOptions(config: Record<string, unknown>, dateField?: 'created_at' | 'updated_at', fallback: ReadOrder = 'newest'): ReadOptions {
  const mode = config.mode === 'bulk' ? 'bulk' : 'paged';
  const max = mode === 'bulk' ? SHOPIFY_BULK_MAX : SHOPIFY_PAGED_MAX;
  const requested = Number(config.limit ?? 1000);
  const limit = Math.min(Math.max(Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : 1000, 1), max);
  const days = Number(config.days ?? 0);
  const terms = [typeof config.search === 'string' ? config.search.trim() : ''];
  if (dateField && Number.isFinite(days) && days > 0) terms.push(`${dateField}:>=${new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)}`);
  const ttl = Number(config.cacheTtl ?? 300);
  return { search: terms.filter(Boolean).join(' '), limit, mode, cacheTtl: Number.isFinite(ttl) && ttl >= 0 ? ttl : 300, order: readOrder(config.order, fallback) };
}

export async function shopifyOrders(target: Fetch, config: Record<string, unknown>, warnings: string[]) {
  const nodes = await read(target, 'orders', readOptions(config, 'created_at'), warnings);
  const { orders, lines } = orderRows(nodes);
  return { orders: { rows: orders, columns: ORDER_COLUMNS }, lines: { rows: lines, columns: LINE_COLUMNS } };
}
export async function shopifyCustomers(target: Fetch, config: Record<string, unknown>, warnings: string[]) {
  return { rows: customerRows(await read(target, 'customers', readOptions(config, 'created_at'), warnings)), columns: CUSTOMER_COLUMNS };
}
export async function shopifyProducts(target: Fetch, config: Record<string, unknown>, warnings: string[]) {
  const { products, variants } = productRows(await read(target, 'products', readOptions(config, undefined, 'updated'), warnings));
  return { products: { rows: products, columns: PRODUCT_COLUMNS }, variants: { rows: variants, columns: VARIANT_COLUMNS } };
}

/** GraphQL with comments and strings removed, to look for operation keywords. */
const code = (query: string) => query.replace(/"""[\s\S]*?"""/g, '""').replace(/"(?:\\.|[^"\\])*"/g, '""').replace(/#[^\n]*/g, '');

export function assertReadOnlyGraphql(query: string): string {
  const text = code(query);
  if (!text.trim()) throw new ShopifyNodeError('The GraphQL query is empty.');
  // Operation keywords only appear outside braces: collect the words found at depth 0.
  let depth = 0;
  let outside = '';
  for (const char of text) {
    if (char === '{') depth++;
    else if (char === '}') depth = Math.max(0, depth - 1);
    else if (depth === 0) outside += char;
  }
  if (/\b(mutation|subscription)\b/.test(outside)) throw new ShopifyNodeError('Graph requests are read-only: mutations and subscriptions are refused.');
  return query;
}

function at(value: unknown, path: string): unknown {
  let current = value;
  for (const segment of path.split('.').map((item) => item.trim()).filter(Boolean)) {
    if (!current || typeof current !== 'object') return undefined;
    current = (current as Node)[segment];
  }
  return current;
}

/** Nested objects become dotted columns (customer.email); lists stay values. */
export function flatten(object: Node, prefix = '', out: Row = {}, depth = 0): Row {
  for (const [key, value] of Object.entries(object)) {
    const name = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value) && depth < 4) flatten(value as Node, name, out, depth + 1);
    else out[name] = value;
  }
  return out;
}

/**
 * Runs a read-only GraphQL query. The rows are found at `path` (a connection's nodes, a list, or one object).
 * With pagination on and a `$cursor` variable in the query, pages are followed through the connection's pageInfo.
 */
export async function shopifyRequest(target: Fetch, config: Record<string, unknown>, warnings: string[]): Promise<{ rows: Row[]; columns?: string[] }> {
  const query = assertReadOnlyGraphql(typeof config.query === 'string' ? config.query : '');
  let variables: Record<string, unknown> = {};
  const raw = typeof config.variables === 'string' ? config.variables.trim() : '';
  if (raw) {
    try { variables = JSON.parse(raw) as Record<string, unknown>; } catch { throw new ShopifyNodeError('Variables must be a JSON object.'); }
    if (!variables || typeof variables !== 'object' || Array.isArray(variables)) throw new ShopifyNodeError('Variables must be a JSON object.');
  }
  const path = typeof config.path === 'string' ? config.path.trim() : '';
  const paginate = config.paginate !== false && /\$cursor\b/.test(code(query));
  const maxPages = Math.min(Math.max(Number(config.maxPages ?? 10) || 10, 1), 500);
  const ttl = Number(config.cacheTtl ?? 60);
  const key = JSON.stringify(['graphql', query, variables, path, paginate, maxPages, config.flatten !== false]);
  const cached = shopifyCacheGet<Row[]>(target.connectionId, key, Number.isFinite(ttl) ? ttl : 60);
  if (cached) return { rows: cached };

  const rows: Row[] = [];
  let cursor: string | null = (variables.cursor as string | undefined) ?? null;
  for (let page = 0; page < maxPages; page++) {
    const result = await shopifyGraphql(target.environmentId, target.connectionId, query, { ...variables, ...(paginate ? { cursor } : {}) })
      .catch((error: Error) => { throw new ShopifyNodeError(error.message); });
    for (const message of result.warnings) if (!warnings.includes(message)) warnings.push(message);
    const found = path ? at(result.data, path) : result.data;
    if (found === undefined) throw new ShopifyNodeError(`Nothing was found at "${path}" in the response: check the rows path.`);
    const items = unwrap(found);
    for (const item of Array.isArray(items) ? items : [items]) {
      const row = item && typeof item === 'object' && !Array.isArray(item) ? item as Node : { value: item };
      rows.push(config.flatten === false ? row : flatten(row));
    }
    const pageInfo = (found as { pageInfo?: { hasNextPage?: boolean; endCursor?: string } } | null)?.pageInfo;
    if (!paginate || !pageInfo?.hasNextPage || !pageInfo.endCursor) break;
    cursor = pageInfo.endCursor;
    if (page === maxPages - 1) warnings.push(`Stopped after ${maxPages} pages (Maximum pages).`);
    if (rows.length >= SHOPIFY_PAGED_MAX) { warnings.push(`Stopped at ${SHOPIFY_PAGED_MAX.toLocaleString('en')} rows.`); break; }
  }
  if (Number.isFinite(ttl) && ttl > 0) shopifyCacheSet(target.connectionId, key, rows);
  return { rows };
}
