import {
  configurationScope, langValue, prestashopApi, prestashopCacheGet, prestashopCacheSet, prestashopSql, prestashopTarget, sqlString, type PrestashopTarget,
} from '../connections/prestashop';
import { CUSTOMER_COLUMNS, LINE_COLUMNS, ORDER_COLUMNS, PRODUCT_COLUMNS, VARIANT_COLUMNS } from './graphs.shopify';
import { readOrder, type ReadOrder } from './graphs.catalog';

/**
 * Graph readers of PrestaShop stores. Database mode reads the tables with a few joined queries; API mode pages the
 * Webservice and fetches the referenced customers, addresses, states and currencies. Both build the same raw records,
 * turned into rows named like the Shopify nodes', so binds, joins and outputs work the same for every shop.
 */
export type Row = Record<string, unknown>;
type Raw = Record<string, unknown>;
type Target = { environmentId: string; connectionId: string };
export class PrestashopNodeError extends Error {}

/** Safety caps when the row limit is off (memory of a run). */
export const PRESTASHOP_MAX_ROWS = { database: 1_000_000, api: 100_000 };
const API_PAGE = 100;
const ID_CHUNK = 500;

type Options = { limit: number; days: number; search: string; cacheTtl: number; limited: boolean; order: ReadOrder };
export function prestashopOptions(config: Record<string, unknown>, mode: 'database' | 'api', fallback: ReadOrder = 'newest'): Options {
  const max = PRESTASHOP_MAX_ROWS[mode];
  const limited = config.limited !== false && config.limited !== 'false';
  const limit = limited ? Math.min(Math.max(Math.floor(Number(config.limit ?? 1000)) || 1000, 1), max) : max;
  const days = Math.max(Math.floor(Number(config.days ?? 0)) || 0, 0);
  // Live: every run reads the shop (graphs saved with a refresh interval read live too).
  return { limit, days, search: typeof config.search === 'string' ? config.search.trim().slice(0, 200) : '', cacheTtl: 0, limited, order: readOrder(config.order, fallback) };
}

/** ORDER BY of a read: the id breaks ties between records created or updated at the same second. */
function orderSql(order: ReadOrder, alias: string, id: string, updated = `${alias}.date_upd`): string {
  switch (order) {
    case 'oldest': return `${alias}.date_add ASC, ${alias}.${id} ASC`;
    case 'updated': return `${updated} DESC, ${alias}.${id} DESC`;
    case 'id_desc': return `${alias}.${id} DESC`;
    case 'id_asc': return `${alias}.${id} ASC`;
    default: return `${alias}.date_add DESC, ${alias}.${id} DESC`;
  }
}
/** The Webservice sorts on one field. */
const orderApi = (order: ReadOrder) => ({ newest: '[date_add_DESC]', oldest: '[date_add_ASC]', updated: '[date_upd_DESC]', id_desc: '[id_DESC]', id_asc: '[id_ASC]' })[order];

// ── Shared helpers ─────────────────────────────────────────────────────────────

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : null;
};
const str = (value: unknown): string => value === null || value === undefined ? '' : value instanceof Date ? value.toISOString() : String(value);
const flag = (value: unknown): boolean => value === true || value === 1 || value === '1';
/** Shop dates are local "YYYY-MM-DD HH:MM:SS" (no zone): kept as such, in ISO shape. */
const dateText = (value: unknown): string | null => {
  if (value instanceof Date) return value.toISOString();
  const text = str(value);
  return !text || text.startsWith('0000-00-00') ? null : text.replace(' ', 'T');
};
const sinceDate = (days: number): string => {
  const since = new Date(Date.now() - days * 86_400_000);
  return `${since.toISOString().slice(0, 10)} 00:00:00`;
};
const escapeLike = (text: string) => text.replace(/[\\%_]/g, '\\$&');
const fullName = (first: unknown, last: unknown) => [str(first), str(last)].filter(Boolean).join(' ');
/** img/p/1/2/3/123.jpg: PrestaShop stores image 123 in one folder per digit. */
const imagePath = (idImage: unknown): string => { const id = str(idImage); return id && id !== '0' ? `img/p/${id.split('').join('/')}/${id}.jpg` : ''; };

async function cached<T>(target: Target, key: unknown[], ttl: number, read: (warnings: string[]) => Promise<T>, warnings: string[]): Promise<T> {
  const id = JSON.stringify(key);
  const hit = prestashopCacheGet<{ value: T; warnings: string[] }>(target.connectionId, id, ttl);
  if (hit) { warnings.push(...hit.warnings); return hit.value; }
  const own: string[] = [];
  const value = await read(own).catch((error: Error) => { throw new PrestashopNodeError(error.message); });
  if (ttl > 0) prestashopCacheSet(target.connectionId, id, { value, warnings: own });
  warnings.push(...own);
  return value;
}
function store(target: Target): PrestashopTarget {
  try { return prestashopTarget(target.environmentId, target.connectionId); }
  catch (error) { throw new PrestashopNodeError((error as Error).message); }
}
/** A setting of the shop read (its own value, else its group's, else the global one). */
async function setting(shop: PrestashopTarget, name: string): Promise<string> {
  const found = await prestashopSql(shop, `SELECT value FROM ${shop.prefix}configuration WHERE name = ${sqlString(name)} AND ${configurationScope(shop.prefix, shop.shopId || 1)}`);
  return str(found.at(-1)?.value);
}
/** Multistore SQL pieces: the chosen shop, its group, and whether that group shares customers and stock. */
function scope(shop: PrestashopTarget) {
  const id = shop.shopId ?? 0;
  const group = `(SELECT sg.id_shop_group FROM ${shop.prefix}shop sg WHERE sg.id_shop = ${id})`;
  return {
    id, group,
    /** Stock rows of the shop, or of its group when the group shares its stock (then id_shop = 0). */
    stock: (alias: string) => id ? ` AND (${alias}.id_shop = ${id} OR (${alias}.id_shop = 0 AND ${alias}.id_shop_group = ${group}))` : '',
  };
}
async function language(shop: PrestashopTarget): Promise<number> {
  if (shop.languageId) return shop.languageId;
  if (shop.mode === 'database') return Number(await setting(shop, 'PS_LANG_DEFAULT')) || 1;
  const body = await prestashopApi(shop, 'configurations', { display: '[name,value]', 'filter[name]': '[PS_LANG_DEFAULT]' }).catch(() => ({}));
  return Number(((body as { configurations?: { value?: string }[] }).configurations ?? [])[0]?.value) || 1;
}
/** A product picture's public URL, from its image id; empty without the shop's URL. */
const lineImage = (shop: PrestashopTarget, idImage: unknown): string => imagePath(idImage) && shop.url ? `${shop.url}/${imagePath(idImage)}` : '';
const chunks = <T>(items: T[], size: number): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, index * size + size));

// ── Rows (shared by both modes) ───────────────────────────────────────────────────

export const PRESTASHOP_ORDER_COLUMNS = [...ORDER_COLUMNS.filter((column) => column !== 'gid'), 'current_state', 'payment', 'module', 'valid'];
/** The purchase price of a line: the supplier price PrestaShop recorded with the order (0 when none was entered). */
const lineCost = (line: Raw): number | null => { const cost = num(line.purchase_supplier_price); return cost !== null && cost > 0 ? cost : null; };

function address(raw: Raw, prefix: 'd_' | 'i_'): Row | null {
  if (!raw[`${prefix}address1`] && !raw[`${prefix}city`] && !raw[`${prefix}lastname`]) return null;
  const pick = (key: string) => str(raw[`${prefix}${key}`]);
  return {
    name: fullName(pick('firstname'), pick('lastname')), first_name: pick('firstname'), last_name: pick('lastname'), company: pick('company'),
    address1: pick('address1'), address2: pick('address2'), zip: pick('postcode'), city: pick('city'), province: pick('state'),
    country: pick('country'), country_code: pick('country_code'), phone: pick('phone') || pick('phone_mobile'),
  };
}

/** One order: `raw` holds the order, its state, customer and both addresses (d_ delivery, i_ invoice) flattened. */
function orderRows(raws: Raw[], linesByOrder: Map<string, Raw[]>): { orders: Row[]; lines: Row[] } {
  const orders: Row[] = [];
  const lines: Row[] = [];
  for (const raw of raws) {
    const id = str(raw.id_order);
    const currency = str(raw.currency_iso);
    const shipping = address(raw, 'd_');
    const stateName = str(raw.state_name);
    // Cancelled and refunded states keep their meaning from the name; the paid flag would say "paid" for them.
    const nameDecides = /(annul|cancel|rembours|refund|erreur|error|echec|failed)/i.test(stateName.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
    const items = (linesByOrder.get(id) ?? []).map((line) => {
      const quantity = Number(line.product_quantity ?? 0);
      const price = num(line.unit_price_tax_incl) ?? 0;
      const productId = str(line.product_id);
      return {
        id: str(line.id_order_detail), name: str(line.product_name), title: str(line.product_name), sku: str(line.product_reference), barcode: str(line.product_ean13),
        quantity, price, total: num(line.total_price_tax_incl) ?? Math.round(quantity * price * 100) / 100,
        product_id: productId, variant_id: `${productId}-${str(line.product_attribute_id) || '0'}`, image_url: str(line.image_url), cost: lineCost(line),
      };
    });
    const total = num(raw.total_paid_tax_incl);
    orders.push({
      id, reference: str(raw.reference), created_at: dateText(raw.date_add), processed_at: null, updated_at: dateText(raw.date_upd),
      status: stateName || str(raw.current_state),
      financial_status: nameDecides ? '' : flag(raw.state_paid) ? 'paid' : 'unpaid',
      fulfillment_status: nameDecides ? '' : flag(raw.state_delivery) ? 'delivered' : flag(raw.state_shipped) ? 'shipped' : '',
      currency, customer_id: str(raw.id_customer),
      customer_name: fullName(raw.c_firstname, raw.c_lastname) || (shipping?.name as string) || '', customer_created_at: dateText(raw.c_date_add),
      email: str(raw.c_email), phone: str(raw.d_phone) || str(raw.d_phone_mobile) || str(raw.i_phone) || str(raw.i_phone_mobile),
      company: str(raw.c_company) || str(raw.d_company),
      subtotal_price: num(raw.total_products_wt), total_shipping: num(raw.total_shipping_tax_incl),
      total_tax: total !== null && num(raw.total_paid_tax_excl) !== null ? Math.round((total - (num(raw.total_paid_tax_excl) ?? 0)) * 100) / 100 : null,
      total_discounts: num(raw.total_discounts_tax_incl), total_price: total, total_refunded: null,
      line_count: items.length, item_count: items.reduce((sum, item) => sum + item.quantity, 0),
      shipping_address: shipping, billing_address: address(raw, 'i_'), line_items: items,
      note: '', tags: '', source: str(raw.module) || 'prestashop', test: false,
      payment_method: str(raw.payment), shipping_method: str(raw.carrier_name),
      current_state: Number(raw.current_state) || null, payment: str(raw.payment), module: str(raw.module), valid: flag(raw.valid),
    });
    for (const item of items) {
      lines.push({ order_id: id, order_reference: str(raw.reference), order_created_at: dateText(raw.date_add), line_id: item.id, product_id: item.product_id,
        variant_id: item.variant_id, sku: item.sku, name: item.name, title: item.title, vendor: '', quantity: item.quantity, price: item.price, total: item.total, currency, image_url: item.image_url, cost: item.cost });
    }
  }
  return { orders, lines };
}

export const PRESTASHOP_CUSTOMER_COLUMNS = [...CUSTOMER_COLUMNS.filter((column) => column !== 'gid'), 'newsletter', 'birthday'];
function customerRows(raws: Raw[]): Row[] {
  return raws.map((raw) => ({
    id: str(raw.id_customer), name: fullName(raw.firstname, raw.lastname), first_name: str(raw.firstname), last_name: str(raw.lastname), email: str(raw.email),
    phone: str(raw.phone) || str(raw.phone_mobile), company: str(raw.company), address1: str(raw.address1), address2: str(raw.address2), zip: str(raw.postcode),
    city: str(raw.city), province: str(raw.state), country: str(raw.country), country_code: str(raw.country_code),
    orders_count: raw.orders_count === undefined || raw.orders_count === null ? null : Number(raw.orders_count), amount_spent: num(raw.amount_spent),
    currency: str(raw.currency_iso), state: flag(raw.active) ? 'enabled' : 'disabled', verified_email: null, tags: '', note: str(raw.note),
    created_at: dateText(raw.date_add), updated_at: dateText(raw.date_upd), newsletter: flag(raw.newsletter), birthday: dateText(raw.birthday)?.slice(0, 10) ?? null,
  }));
}

export const PRESTASHOP_PRODUCT_COLUMNS = [...PRODUCT_COLUMNS.filter((column) => column !== 'gid'), 'reference', 'barcode', 'price', 'wholesale_price', 'category', 'image_path'];
export const PRESTASHOP_VARIANT_COLUMNS = [...VARIANT_COLUMNS.filter((column) => column !== 'gid'), 'combination_id', 'image_path'];
function productRows(products: Raw[], combinations: Raw[], shop: PrestashopTarget, currency: string): { products: Row[]; variants: Row[] } {
  const byProduct = new Map<string, Raw[]>();
  for (const item of combinations) {
    const key = str(item.id_product);
    if (!byProduct.has(key)) byProduct.set(key, []);
    byProduct.get(key)!.push(item);
  }
  const imageUrl = (id: unknown) => imagePath(id) && shop.url ? `${shop.url}/${imagePath(id)}` : '';
  const imageFile = (id: unknown) => imagePath(id) && shop.siteRoot ? `${shop.siteRoot.replace(/\/+$/, '')}/${imagePath(id)}` : '';
  const productRowsOut: Row[] = [];
  const variants: Row[] = [];
  for (const raw of products) {
    const id = str(raw.id_product);
    const base = num(raw.price) ?? 0;
    const own = byProduct.get(id) ?? [];
    // A product without combinations sells as itself: one variant "<id>-0", as order lines name it.
    const items = own.length ? own : [{ id_product_attribute: 0, reference: raw.reference, ean13: raw.ean13, price: 0, quantity: raw.quantity, options: '' }];
    const prices = items.map((item) => Math.round((base + (num(item.price) ?? 0)) * 100) / 100);
    productRowsOut.push({
      id, title: str(raw.name), handle: str(raw.link_rewrite), status: flag(raw.active) ? 'active' : 'draft', vendor: str(raw.manufacturer), product_type: str(raw.category),
      tags: '', total_inventory: raw.quantity === null || raw.quantity === undefined ? null : Number(raw.quantity),
      min_price: Math.min(...prices), max_price: Math.max(...prices), currency, variants_count: own.length,
      image_url: imageUrl(raw.id_image), url: shop.url ? `${shop.url}/index.php?controller=product&id_product=${id}` : '',
      created_at: dateText(raw.date_add), updated_at: dateText(raw.date_upd), reference: str(raw.reference), barcode: str(raw.ean13), price: base,
      wholesale_price: num(raw.wholesale_price), category: str(raw.category), image_path: imageFile(raw.id_image),
    });
    items.forEach((item, index) => {
      const options = str(item.options);
      variants.push({
        id: `${id}-${str(item.id_product_attribute) || '0'}`, product_id: id, product_title: str(raw.name),
        name: options ? `${str(raw.name)} - ${options}` : str(raw.name), title: options, sku: str(item.reference) || str(raw.reference),
        barcode: str(item.ean13) || str(raw.ean13), price: prices[index], compare_at_price: null,
        inventory_quantity: item.quantity === null || item.quantity === undefined ? null : Number(item.quantity), options,
        image_url: imageUrl(item.id_image ?? raw.id_image), combination_id: Number(item.id_product_attribute) || null, image_path: imageFile(item.id_image ?? raw.id_image),
      });
    });
  }
  return { products: productRowsOut, variants };
}

// ── Database mode ──────────────────────────────────────────────────────────────────

function addressColumns(alias: string, prefix: string): string {
  return ['firstname', 'lastname', 'company', 'address1', 'address2', 'postcode', 'city', 'phone', 'phone_mobile']
    .map((key) => `${alias}.${key} AS ${prefix}${key}`).join(', ');
}
async function ordersFromDatabase(shop: PrestashopTarget, options: Options): Promise<{ raws: Raw[]; lines: Map<string, Raw[]> }> {
  const p = shop.prefix;
  const lang = await language(shop);
  const where = ['1 = 1'];
  if (shop.shopId) where.push(`o.id_shop = ${shop.shopId}`);
  if (options.days) where.push(`o.date_add >= ${sqlString(sinceDate(options.days))}`);
  if (options.search) {
    const like = sqlString(`%${escapeLike(options.search)}%`);
    where.push(`(o.reference LIKE ${like} OR cu.email LIKE ${like} OR CONCAT(cu.firstname, ' ', cu.lastname) LIKE ${like}${/^\d+$/.test(options.search) ? ` OR o.id_order = ${Number(options.search)}` : ''})`);
  }
  const place = (alias: string, prefix: string) => `LEFT JOIN ${p}address ${alias} ON ${alias}.id_address = o.id_address_${prefix === 'd_' ? 'delivery' : 'invoice'}
    LEFT JOIN ${p}country ${alias}c ON ${alias}c.id_country = ${alias}.id_country
    LEFT JOIN ${p}country_lang ${alias}cl ON ${alias}cl.id_country = ${alias}.id_country AND ${alias}cl.id_lang = ${lang}
    LEFT JOIN ${p}state ${alias}s ON ${alias}s.id_state = ${alias}.id_state`;
  const raws = await prestashopSql(shop, `SELECT o.id_order, o.reference, o.date_add, o.date_upd, o.current_state, o.valid, o.payment, o.module, o.id_customer, ca.name AS carrier_name,
      o.total_paid_tax_incl, o.total_paid_tax_excl, o.total_products_wt, o.total_shipping_tax_incl, o.total_discounts_tax_incl,
      cur.iso_code AS currency_iso, cu.firstname AS c_firstname, cu.lastname AS c_lastname, cu.email AS c_email, cu.company AS c_company, cu.date_add AS c_date_add,
      osl.name AS state_name, os.paid AS state_paid, os.shipped AS state_shipped, os.delivery AS state_delivery,
      ${addressColumns('ad', 'd_')}, adc.iso_code AS d_country_code, adcl.name AS d_country, ads.name AS d_state,
      ${addressColumns('ai', 'i_')}, aic.iso_code AS i_country_code, aicl.name AS i_country, ais.name AS i_state
    FROM ${p}orders o
    LEFT JOIN ${p}currency cur ON cur.id_currency = o.id_currency
    LEFT JOIN ${p}customer cu ON cu.id_customer = o.id_customer
    LEFT JOIN ${p}carrier ca ON ca.id_carrier = o.id_carrier
    LEFT JOIN ${p}order_state os ON os.id_order_state = o.current_state
    LEFT JOIN ${p}order_state_lang osl ON osl.id_order_state = o.current_state AND osl.id_lang = ${lang}
    ${place('ad', 'd_')}
    ${place('ai', 'i_')}
    WHERE ${where.join(' AND ')}
    ORDER BY ${orderSql(options.order, 'o', 'id_order')} LIMIT ${options.limit + 1}`, options.limit + 1);
  const lines = new Map<string, Raw[]>();
  for (const ids of chunks(raws.slice(0, options.limit).map((raw) => Number(raw.id_order)).filter(Number.isFinite), ID_CHUNK)) {
    // The picture: the combination's first image, else the product's cover.
    const found = await prestashopSql(shop, `SELECT od.id_order, od.id_order_detail, od.product_id, od.product_attribute_id, od.product_reference, od.product_ean13, od.product_name,
        od.product_quantity, od.unit_price_tax_incl, od.total_price_tax_incl, od.purchase_supplier_price,
        COALESCE((SELECT MIN(pai.id_image) FROM ${p}product_attribute_image pai WHERE pai.id_product_attribute = od.product_attribute_id AND od.product_attribute_id > 0),
          (SELECT MIN(img.id_image) FROM ${p}image img WHERE img.id_product = od.product_id AND img.cover = 1)) AS id_image
      FROM ${p}order_detail od WHERE od.id_order IN (${ids.join(', ')}) ORDER BY od.id_order_detail`, 1_000_000);
    for (const line of found) {
      line.image_url = lineImage(shop, line.id_image);
      const key = str(line.id_order);
      if (!lines.has(key)) lines.set(key, []);
      lines.get(key)!.push(line);
    }
  }
  return { raws, lines };
}
async function customersFromDatabase(shop: PrestashopTarget, options: Options): Promise<Raw[]> {
  const p = shop.prefix;
  const lang = await language(shop);
  const where = ['c.deleted = 0'];
  const shopScope = scope(shop);
  // Customers of the shop, or of its whole group when the group shares its customers.
  if (shopScope.id) where.push(`(c.id_shop = ${shopScope.id} OR (c.id_shop_group = ${shopScope.group}
    AND (SELECT g.share_customer FROM ${p}shop_group g WHERE g.id_shop_group = ${shopScope.group}) = 1))`);
  if (options.days) where.push(`c.date_add >= ${sqlString(sinceDate(options.days))}`);
  if (options.search) {
    const like = sqlString(`%${escapeLike(options.search)}%`);
    where.push(`(c.email LIKE ${like} OR c.company LIKE ${like} OR CONCAT(c.firstname, ' ', c.lastname) LIKE ${like})`);
  }
  return prestashopSql(shop, `SELECT c.id_customer, c.firstname, c.lastname, c.email, c.company, c.date_add, c.date_upd, c.active, c.newsletter, c.birthday, c.note,
      a.address1, a.address2, a.postcode, a.city, a.phone, a.phone_mobile, co.iso_code AS country_code, col.name AS country, st.name AS state,
      stats.orders_count, stats.amount_spent
    FROM ${p}customer c
    LEFT JOIN (SELECT id_customer, MAX(id_address) AS id_address FROM ${p}address WHERE deleted = 0 AND id_customer > 0 GROUP BY id_customer) last ON last.id_customer = c.id_customer
    LEFT JOIN ${p}address a ON a.id_address = last.id_address
    LEFT JOIN ${p}country co ON co.id_country = a.id_country
    LEFT JOIN ${p}country_lang col ON col.id_country = a.id_country AND col.id_lang = ${lang}
    LEFT JOIN ${p}state st ON st.id_state = a.id_state
    LEFT JOIN (SELECT id_customer, COUNT(*) AS orders_count, SUM(total_paid_tax_incl / IF(conversion_rate > 0, conversion_rate, 1)) AS amount_spent
      FROM ${p}orders WHERE valid = 1${shop.shopId ? ` AND id_shop = ${shop.shopId}` : ''} GROUP BY id_customer) stats ON stats.id_customer = c.id_customer
    WHERE ${where.join(' AND ')}
    ORDER BY ${orderSql(options.order, 'c', 'id_customer')} LIMIT ${options.limit + 1}`, options.limit + 1);
}
async function productsFromDatabase(shop: PrestashopTarget, options: Options): Promise<{ products: Raw[]; combinations: Raw[] }> {
  const p = shop.prefix;
  const lang = await language(shop);
  const where = ['1 = 1'];
  if (options.days) where.push(`p.date_upd >= ${sqlString(sinceDate(options.days))}`);
  if (options.search) {
    const like = sqlString(`%${escapeLike(options.search)}%`);
    where.push(`(pl.name LIKE ${like} OR p.reference LIKE ${like} OR p.ean13 LIKE ${like})`);
  }
  const shopScope = scope(shop);
  // Multistore: only the shop's products, with its own price, status, names, category and cover image.
  const own = shopScope.id
    ? { from: `JOIN ${p}product_shop ps ON ps.id_product = p.id_product AND ps.id_shop = ${shopScope.id}`, values: 'ps', langShop: String(shopScope.id),
      image: `LEFT JOIN ${p}image_shop img ON img.id_product = p.id_product AND img.id_shop = ${shopScope.id} AND img.cover = 1` }
    : { from: '', values: 'p', langShop: 'p.id_shop_default', image: `LEFT JOIN ${p}image img ON img.id_product = p.id_product AND img.cover = 1` };
  const products = await prestashopSql(shop, `SELECT p.id_product, pl.name, pl.link_rewrite, p.reference, p.ean13, ${own.values}.active, ${own.values}.price, ${own.values}.wholesale_price,
      p.date_add, ${own.values}.date_upd, m.name AS manufacturer, cl.name AS category, img.id_image,
      (SELECT SUM(sa.quantity) FROM ${p}stock_available sa WHERE sa.id_product = p.id_product AND sa.id_product_attribute = 0${shopScope.stock('sa')}) AS quantity
    FROM ${p}product p
    ${own.from}
    LEFT JOIN ${p}product_lang pl ON pl.id_product = p.id_product AND pl.id_lang = ${lang} AND pl.id_shop = ${own.langShop}
    LEFT JOIN ${p}manufacturer m ON m.id_manufacturer = p.id_manufacturer
    LEFT JOIN ${p}category_lang cl ON cl.id_category = ${own.values}.id_category_default AND cl.id_lang = ${lang} AND cl.id_shop = ${own.langShop}
    ${own.image}
    WHERE ${where.join(' AND ')}
    ORDER BY ${orderSql(options.order, 'p', 'id_product', `${own.values}.date_upd`)} LIMIT ${options.limit + 1}`, options.limit + 1);
  const combinations: Raw[] = [];
  for (const ids of chunks(products.slice(0, options.limit).map((raw) => Number(raw.id_product)).filter(Number.isFinite), ID_CHUNK)) {
    combinations.push(...await prestashopSql(shop, `SELECT pa.id_product_attribute, pa.id_product, pa.reference, pa.ean13, ${shopScope.id ? 'COALESCE(pas.price, pa.price)' : 'pa.price'} AS price,
        (SELECT SUM(sa.quantity) FROM ${p}stock_available sa WHERE sa.id_product_attribute = pa.id_product_attribute${shopScope.stock('sa')}) AS quantity,
        (SELECT MIN(pai.id_image) FROM ${p}product_attribute_image pai WHERE pai.id_product_attribute = pa.id_product_attribute) AS id_image,
        GROUP_CONCAT(CONCAT(agl.public_name, ': ', al.name) ORDER BY ag.position SEPARATOR ' / ') AS options
      FROM ${p}product_attribute pa
      ${shopScope.id ? `LEFT JOIN ${p}product_attribute_shop pas ON pas.id_product_attribute = pa.id_product_attribute AND pas.id_shop = ${shopScope.id}` : ''}
      LEFT JOIN ${p}product_attribute_combination pac ON pac.id_product_attribute = pa.id_product_attribute
      LEFT JOIN ${p}attribute a ON a.id_attribute = pac.id_attribute
      LEFT JOIN ${p}attribute_group ag ON ag.id_attribute_group = a.id_attribute_group
      LEFT JOIN ${p}attribute_lang al ON al.id_attribute = a.id_attribute AND al.id_lang = ${lang}
      LEFT JOIN ${p}attribute_group_lang agl ON agl.id_attribute_group = a.id_attribute_group AND agl.id_lang = ${lang}
      WHERE pa.id_product IN (${ids.join(', ')})
      GROUP BY pa.id_product_attribute${shopScope.id ? ', pas.price' : ''} ORDER BY pa.id_product, pa.id_product_attribute`, 1_000_000));
  }
  return { products, combinations };
}

// ── API mode ───────────────────────────────────────────────────────────────────────

type Item = Record<string, unknown>;
async function apiList(shop: PrestashopTarget, resource: string, params: Record<string, string>, limit: number): Promise<Item[]> {
  const items: Item[] = [];
  while (items.length < limit) {
    const size = Math.min(API_PAGE, limit - items.length);
    const body = await prestashopApi(shop, resource, { ...params, limit: `${items.length},${size}` });
    const page = (Object.values(body)[0] ?? []) as Item[];
    if (!Array.isArray(page) || !page.length) break;
    items.push(...page);
    if (page.length < size) break;
  }
  return items;
}
/** Resources fetched by id (customers of the orders, their addresses…), in chunks, as a map. */
async function apiByIds(shop: PrestashopTarget, resource: string, ids: unknown[], display = 'full', field = 'id'): Promise<Map<string, Item>> {
  const unique = [...new Set(ids.map(str).filter((id) => id && id !== '0'))];
  const map = new Map<string, Item>();
  for (const part of chunks(unique, 100)) {
    const body = await prestashopApi(shop, resource, { display, [`filter[${field}]`]: `[${part.join('|')}]` });
    for (const item of (Object.values(body)[0] ?? []) as Item[]) map.set(str(item[field === 'id' ? 'id' : field]), item);
  }
  return map;
}
const optional = <T>(promise: Promise<T>, fallback: T, warnings: string[], what: string): Promise<T> => promise.catch((error: Error) => {
  warnings.push(`${what} could not be read (${error.message}); the rows go without.`);
  return fallback;
});
function apiAddress(item: Item | undefined, countries: Map<string, Item>, states: Map<string, Item>, lang: number, prefix: 'd_' | 'i_'): Raw {
  if (!item) return {};
  const country = countries.get(str(item.id_country));
  return Object.fromEntries([
    ...['firstname', 'lastname', 'company', 'address1', 'address2', 'postcode', 'city', 'phone', 'phone_mobile'].map((key) => [`${prefix}${key}`, item[key]]),
    [`${prefix}country`, country ? langValue(country.name, lang) : ''], [`${prefix}country_code`, country?.iso_code ?? ''],
    [`${prefix}state`, states.get(str(item.id_state))?.name ?? ''],
  ]);
}

async function ordersFromApi(shop: PrestashopTarget, options: Options, warnings: string[]): Promise<{ raws: Raw[]; lines: Map<string, Raw[]> }> {
  const lang = await language(shop);
  const params: Record<string, string> = { display: 'full', sort: orderApi(options.order) };
  if (shop.shopId) params['filter[id_shop]'] = `[${shop.shopId}]`;
  if (options.days) { params['filter[date_add]'] = `[${sinceDate(options.days)},2999-12-31 23:59:59]`; params.date = '1'; }
  if (options.search) params['filter[reference]'] = `%[${options.search}]%`;
  const orders = await apiList(shop, 'orders', params, options.limit + 1);
  const page = orders.slice(0, options.limit);
  const [states, currencies, customers, addresses] = await Promise.all([
    optional(apiList(shop, 'order_states', { display: 'full' }, 1000).then((items) => new Map(items.map((item) => [str(item.id), item]))), new Map<string, Item>(), warnings, 'Order states'),
    optional(apiList(shop, 'currencies', { display: '[id,iso_code]' }, 1000).then((items) => new Map(items.map((item) => [str(item.id), item]))), new Map<string, Item>(), warnings, 'Currencies'),
    optional(apiByIds(shop, 'customers', page.map((order) => order.id_customer), '[id,firstname,lastname,email,company,date_add]'), new Map<string, Item>(), warnings, 'Customers'),
    optional(apiByIds(shop, 'addresses', page.flatMap((order) => [order.id_address_delivery, order.id_address_invoice])), new Map<string, Item>(), warnings, 'Addresses'),
  ]);
  // Line pictures: the products' default image (combination images are only read in database mode).
  const productIds = page.flatMap((order) => ((order.associations as { order_rows?: Item[] } | undefined)?.order_rows ?? []).map((line) => line.product_id));
  const [products, carriers] = await Promise.all([
    optional(apiByIds(shop, 'products', productIds, '[id,id_default_image,wholesale_price]'), new Map<string, Item>(), [], 'Products'),
    optional(apiByIds(shop, 'carriers', page.map((order) => order.id_carrier), '[id,name]'), new Map<string, Item>(), [], 'Carriers'),
  ]);
  const addressList = [...addresses.values()];
  const [countries, regions] = await Promise.all([
    optional(apiByIds(shop, 'countries', addressList.map((item) => item.id_country), '[id,iso_code,name]'), new Map<string, Item>(), warnings, 'Countries'),
    optional(apiByIds(shop, 'states', addressList.map((item) => item.id_state), '[id,name]'), new Map<string, Item>(), [], 'States'),
  ]);
  const lines = new Map<string, Raw[]>();
  const raws = orders.map((order): Raw => {
    const state = states.get(str(order.current_state));
    const customer = customers.get(str(order.id_customer));
    const rows = ((order.associations as { order_rows?: Item[] } | undefined)?.order_rows ?? []);
    lines.set(str(order.id), rows.map((line) => ({
      id_order_detail: line.id, product_id: line.product_id, product_attribute_id: line.product_attribute_id, product_reference: line.product_reference,
      product_ean13: line.product_ean13, product_name: line.product_name, product_quantity: line.product_quantity, unit_price_tax_incl: line.unit_price_tax_incl,
      total_price_tax_incl: num(line.unit_price_tax_incl) !== null ? (num(line.unit_price_tax_incl) ?? 0) * Number(line.product_quantity ?? 0) : null,
      image_url: lineImage(shop, products.get(str(line.product_id))?.id_default_image),
      // The API has no price recorded with the order: the product's current purchase price.
      purchase_supplier_price: products.get(str(line.product_id))?.wholesale_price,
    })));
    return {
      ...order, id_order: order.id, currency_iso: currencies.get(str(order.id_currency))?.iso_code ?? '', carrier_name: carriers.get(str(order.id_carrier))?.name ?? '',
      c_firstname: customer?.firstname, c_lastname: customer?.lastname, c_email: customer?.email, c_company: customer?.company, c_date_add: customer?.date_add,
      state_name: state ? langValue(state.name, lang) : '', state_paid: state?.paid, state_shipped: state?.shipped, state_delivery: state?.delivery,
      ...apiAddress(addresses.get(str(order.id_address_delivery)), countries, regions, lang, 'd_'),
      ...apiAddress(addresses.get(str(order.id_address_invoice)), countries, regions, lang, 'i_'),
    };
  });
  return { raws, lines };
}
async function customersFromApi(shop: PrestashopTarget, options: Options, warnings: string[]): Promise<Raw[]> {
  const lang = await language(shop);
  const params: Record<string, string> = { display: 'full', sort: orderApi(options.order), 'filter[deleted]': '[0]' };
  if (shop.shopId) params['filter[id_shop]'] = `[${shop.shopId}]`;
  if (options.days) { params['filter[date_add]'] = `[${sinceDate(options.days)},2999-12-31 23:59:59]`; params.date = '1'; }
  if (options.search) params['filter[email]'] = `%[${options.search}]%`;
  const customers = await apiList(shop, 'customers', params, options.limit + 1);
  const addresses = await optional(apiByIds(shop, 'addresses', customers.map((item) => item.id), 'full', 'id_customer').catch(() => new Map<string, Item>()), new Map<string, Item>(), warnings, 'Addresses');
  const countries = await optional(apiByIds(shop, 'countries', [...addresses.values()].map((item) => item.id_country), '[id,iso_code,name]'), new Map<string, Item>(), warnings, 'Countries');
  return customers.map((customer) => {
    const place = addresses.get(str(customer.id));
    const country = place ? countries.get(str(place.id_country)) : undefined;
    return {
      ...customer, id_customer: customer.id, address1: place?.address1, address2: place?.address2, postcode: place?.postcode, city: place?.city,
      phone: place?.phone, phone_mobile: place?.phone_mobile, country: country ? langValue(country.name, lang) : '', country_code: country?.iso_code ?? '',
      orders_count: null, amount_spent: null,
    };
  });
}
async function productsFromApi(shop: PrestashopTarget, options: Options, warnings: string[]): Promise<{ products: Raw[]; combinations: Raw[] }> {
  const lang = await language(shop);
  const params: Record<string, string> = { display: 'full', sort: orderApi(options.order) };
  if (options.days) { params['filter[date_upd]'] = `[${sinceDate(options.days)},2999-12-31 23:59:59]`; params.date = '1'; }
  if (options.search) params['filter[reference]'] = `%[${options.search}]%`;
  const items = await apiList(shop, 'products', params, options.limit + 1);
  const combinationIds = items.flatMap((item) => ((item.associations as { combinations?: { id: string }[] } | undefined)?.combinations ?? []).map((entry) => entry.id));
  const productIds = [...new Set(items.map((item) => str(item.id)))];
  const [combinations, stockRows, manufacturers] = await Promise.all([
    optional(apiByIds(shop, 'combinations', combinationIds), new Map<string, Item>(), warnings, 'Combinations'),
    // Stock per (product, combination): several rows per product, so read as lists, by chunks of products.
    optional(Promise.all(chunks(productIds, 100).map((part) => apiList(shop, 'stock_availables', {
      display: '[id_product,id_product_attribute,quantity]', 'filter[id_product]': `[${part.join('|')}]` }, 100_000)))
      .then((lists) => lists.flat()), [] as Item[], warnings, 'Stock'),
    optional(apiByIds(shop, 'manufacturers', items.map((item) => item.id_manufacturer), '[id,name]'), new Map<string, Item>(), [], 'Brands'),
  ]);
  const stock = new Map(stockRows.map((row) => [`${str(row.id_product)}-${str(row.id_product_attribute)}`, row.quantity]));
  const optionIds = [...combinations.values()].flatMap((item) => ((item.associations as { product_option_values?: { id: string }[] } | undefined)?.product_option_values ?? []).map((entry) => entry.id));
  const values = await optional(apiByIds(shop, 'product_option_values', optionIds, '[id,name,id_attribute_group]'), new Map<string, Item>(), [], 'Attributes');
  const groups = await optional(apiByIds(shop, 'product_options', [...values.values()].map((item) => item.id_attribute_group), '[id,public_name]'), new Map<string, Item>(), [], 'Attribute groups');
  const products = items.map((item): Raw => ({
    ...item, id_product: item.id, name: langValue(item.name, lang), link_rewrite: langValue(item.link_rewrite, lang), id_image: item.id_default_image,
    manufacturer: manufacturers.get(str(item.id_manufacturer))?.name ?? item.manufacturer_name ?? '', category: '', quantity: stock.get(`${str(item.id)}-0`) ?? item.quantity,
  }));
  const combinationRows = [...combinations.values()].map((item): Raw => ({
    ...item, id_product_attribute: item.id, quantity: stock.get(`${str(item.id_product)}-${str(item.id)}`) ?? item.quantity,
    id_image: ((item.associations as { images?: { id: string }[] } | undefined)?.images ?? [])[0]?.id,
    options: ((item.associations as { product_option_values?: { id: string }[] } | undefined)?.product_option_values ?? []).map((entry) => {
      const value = values.get(str(entry.id));
      return value ? `${langValue(groups.get(str(value.id_attribute_group))?.public_name, lang)}: ${langValue(value.name, lang)}` : '';
    }).filter(Boolean).join(' / '),
  }));
  return { products, combinations: combinationRows };
}

// ── Node entry points ────────────────────────────────────────────────────────────

function capped<T>(items: T[], options: Options, noun: string, warnings: string[]): T[] {
  if (items.length <= options.limit) return items;
  warnings.push(options.limited ? `Stopped at ${options.limit.toLocaleString('en')} ${noun} (Keep at most).` : `Stopped at ${options.limit.toLocaleString('en')} ${noun}, the most a run reads: narrow it with the date or the search.`);
  return items.slice(0, options.limit);
}
async function currencyOf(shop: PrestashopTarget): Promise<string> {
  if (shop.mode === 'database') {
    const id = Number(await setting(shop, 'PS_CURRENCY_DEFAULT').catch(() => '')) || 0;
    const found = id ? await prestashopSql(shop, `SELECT iso_code FROM ${shop.prefix}currency WHERE id_currency = ${id}`).catch(() => []) : [];
    return str(found[0]?.iso_code);
  }
  return '';
}

export async function prestashopOrders(target: Target, config: Record<string, unknown>, warnings: string[]) {
  const shop = store(target);
  const options = prestashopOptions(config, shop.mode);
  return cached(target, ['orders', shop.mode, options.limit, options.days, options.search, options.order], options.cacheTtl, async (own) => {
    const { raws, lines } = shop.mode === 'database' ? await ordersFromDatabase(shop, options) : await ordersFromApi(shop, options, own);
    const rows = orderRows(capped(raws, options, 'orders', own), lines);
    return { orders: { rows: rows.orders, columns: PRESTASHOP_ORDER_COLUMNS }, lines: { rows: rows.lines, columns: LINE_COLUMNS } };
  }, warnings);
}
export async function prestashopCustomers(target: Target, config: Record<string, unknown>, warnings: string[]) {
  const shop = store(target);
  const options = prestashopOptions(config, shop.mode);
  return cached(target, ['customers', shop.mode, options.limit, options.days, options.search, options.order], options.cacheTtl, async (own) => {
    const raws = shop.mode === 'database' ? await customersFromDatabase(shop, options) : await customersFromApi(shop, options, own);
    const currency = await currencyOf(shop);
    return { rows: customerRows(capped(raws, options, 'customers', own)).map((row) => ({ ...row, currency: row.currency || currency })), columns: PRESTASHOP_CUSTOMER_COLUMNS };
  }, warnings);
}
export async function prestashopProducts(target: Target, config: Record<string, unknown>, warnings: string[]) {
  const shop = store(target);
  const options = prestashopOptions(config, shop.mode, 'updated');
  return cached(target, ['products', shop.mode, options.limit, options.days, options.search, options.order], options.cacheTtl, async (own) => {
    const { products, combinations } = shop.mode === 'database' ? await productsFromDatabase(shop, options) : await productsFromApi(shop, options, own);
    const rows = productRows(capped(products, options, 'products', own), combinations, shop, await currencyOf(shop));
    return { products: { rows: rows.products, columns: PRESTASHOP_PRODUCT_COLUMNS }, variants: { rows: rows.variants, columns: PRESTASHOP_VARIANT_COLUMNS } };
  }, warnings);
}

