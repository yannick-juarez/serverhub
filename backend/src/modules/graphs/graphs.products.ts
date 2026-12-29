import { imageUrl, money } from '../orders/orders.normalize';

type Row = Record<string, unknown>;


export interface ProductVariant {
  id: string;
  title: string;
  sku: string;
  barcode: string;
  price: number | null;
  compareAtPrice: number | null;
  stock: number | null;
  image: string;
}

export interface Product {
  id: string;
  title: string;
  handle: string;
  /** active, draft or archived (as the shop says). */
  status: string;
  vendor: string;
  category: string;
  tags: string[];
  /** Units in stock across variants, null when the shop does not track it. */
  stock: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  currency: string;
  /** Unit purchase price (PrestaShop wholesale price), null when not entered. */
  cost: number | null;
  reference: string;
  barcode: string;
  image: string;
  url: string;
  createdAt: string | null;
  updatedAt: string | null;
  variants: ProductVariant[];
}

const text = (value: unknown): string => value === null || value === undefined ? '' : String(value).trim();
const count = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number) : null;
};
const date = (value: unknown): string | null => {
  if (!value) return null;
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
};
const status = (value: unknown): string => {
  const raw = text(value).toLowerCase();
  return raw === 'active' || raw === 'draft' || raw === 'archived' ? raw : raw ? raw : 'active';
};

/** Product rows with their variant rows (matched by `product_id`) nested as a `variants` list: the "Products (ready)" pin. */
export function withVariants(products: Row[], variants: Row[]): Row[] {
  const byProduct = new Map<string, Row[]>();
  for (const row of variants) {
    const productId = text(row.product_id);
    if (!productId) continue;
    if (!byProduct.has(productId)) byProduct.set(productId, []);
    byProduct.get(productId)!.push(row);
  }
  return products.map((row) => ({ ...row, variants: byProduct.get(text(row.id)) ?? [] }));
}

/**
 * Product rows (Shopify or PrestaShop columns) as products with their variants: those nested in each row (a `variants`
 * list, as "Products (ready)" carries them), plus those of `variants` matched by `product_id`.
 */
export function productsFromRows(products: Row[], variants: Row[] = []): Product[] {
  const nested = products.flatMap((row): Row[] => Array.isArray(row.variants)
    ? row.variants.filter((variant): variant is Row => !!variant && typeof variant === 'object').map((variant) => ({ ...variant, product_id: variant.product_id ?? row.id }))
    : []);
  const byProduct = new Map<string, ProductVariant[]>();
  for (const row of [...nested, ...variants]) {
    const productId = text(row.product_id);
    if (!productId) continue;
    const title = text(row.title);
    const variant: ProductVariant = {
      id: text(row.id), title: title === 'Default Title' ? '' : title, sku: text(row.sku), barcode: text(row.barcode),
      price: money(row.price), compareAtPrice: money(row.compare_at_price), stock: count(row.inventory_quantity), image: imageUrl(row.image_url),
    };
    if (!byProduct.has(productId)) byProduct.set(productId, []);
    byProduct.get(productId)!.push(variant);
  }
  return products.map((row): Product => {
    const id = text(row.id);
    const own = byProduct.get(id) ?? [];
    const prices = own.map((variant) => variant.price).filter((price): price is number => price !== null);
    const stocks = own.map((variant) => variant.stock).filter((stock): stock is number => stock !== null);
    const cost = money(row.wholesale_price ?? row.cost);
    return {
      id, title: text(row.title) || text(row.name) || id, handle: text(row.handle), status: status(row.status),
      vendor: text(row.vendor), category: text(row.product_type) || text(row.category),
      tags: text(row.tags).split(',').map((tag) => tag.trim()).filter(Boolean),
      stock: count(row.total_inventory) ?? (stocks.length ? stocks.reduce((sum, stock) => sum + stock, 0) : null),
      minPrice: money(row.min_price) ?? (prices.length ? Math.min(...prices) : money(row.price)),
      maxPrice: money(row.max_price) ?? (prices.length ? Math.max(...prices) : money(row.price)),
      currency: text(row.currency).toUpperCase(), cost: cost !== null && cost > 0 ? cost : null,
      reference: text(row.reference) || (own.length === 1 ? own[0].sku : ''), barcode: text(row.barcode) || (own.length === 1 ? own[0].barcode : ''),
      image: imageUrl(row.image_url) || own.find((variant) => variant.image)?.image || '', url: imageUrl(row.url),
      createdAt: date(row.created_at), updatedAt: date(row.updated_at), variants: own,
    };
  }).sort((a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }));
}
