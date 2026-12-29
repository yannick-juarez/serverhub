import type { Product } from '../../api/graphs';
import type { Order } from '../../api/orders';
import type { PickerOption } from '../../ui/Select';
import type { DateRange } from '../../ui/dateRange';
import { trendOf, type Trend } from './labels';
import { isVoidOrder } from './live';

/** At or under this many units a tracked product counts as low on stock. */
export const LOW_STOCK = 5;

/** Text colour of a stock figure: muted when untracked, rose when out, amber when low. */
export const stockTone = (stock: number | null) => stock === null ? 'text-gray-500' : stock <= 0 ? 'text-rose-300' : stock <= LOW_STOCK ? 'text-amber-200' : 'text-gray-200';

export type StockLevel = 'out' | 'low' | 'in' | 'untracked';
export const stockLevel = (product: Product): StockLevel =>
  product.stock === null ? 'untracked' : product.stock <= 0 ? 'out' : product.stock <= LOW_STOCK ? 'low' : 'in';

export const productStatusLabels: Record<string, string> = { active: 'Active', draft: 'Draft', archived: 'Archived' };
export const productStatusColors: Record<string, string> = { active: '#6ee7b7', draft: '#9ca3af', archived: '#fcd34d' };
export const stockLabels: Record<StockLevel, string> = { in: 'In stock', low: `Low (≤ ${LOW_STOCK})`, out: 'Out of stock', untracked: 'Not tracked' };
const stockColors: Record<StockLevel, string> = { in: '#6ee7b7', low: '#fcd34d', out: '#fda4af', untracked: '#6b7280' };

const countBy = <T extends string>(products: Product[], key: (product: Product) => T) =>
  products.reduce<Record<string, number>>((counts, product) => { counts[key(product)] = (counts[key(product)] ?? 0) + 1; return counts; }, {});

export function productStatusOptions(products: Product[]): PickerOption<string>[] {
  const counts = countBy(products, (product) => product.status);
  const known = ['active', 'draft', 'archived'];
  return [...known, ...Object.keys(counts).filter((status) => !known.includes(status)).sort()].map((value) => ({
    value, label: productStatusLabels[value] ?? value, color: productStatusColors[value] ?? '#9ca3af', count: counts[value] ?? 0,
  }));
}
export function stockOptions(products: Product[]): PickerOption<StockLevel>[] {
  const counts = countBy(products, stockLevel);
  return (['in', 'low', 'out', 'untracked'] as StockLevel[]).map((value) => ({ value, label: stockLabels[value], color: stockColors[value], count: counts[value] ?? 0 }));
}

export type ProductSort = 'sales' | 'revenue' | 'name' | 'stock' | 'price' | 'updated';
export const PRODUCT_SORTS: PickerOption<ProductSort>[] = [
  { value: 'sales', label: 'Best sellers' },
  { value: 'revenue', label: 'Highest revenue' },
  { value: 'name', label: 'Name' },
  { value: 'stock', label: 'Lowest stock' },
  { value: 'price', label: 'Highest price' },
  { value: 'updated', label: 'Recently updated' },
];

export type ProductSales = { units: number; revenue: number; orders: Order[]; lastSold: string | null };
const key = (value: string) => value.trim().toLowerCase();

/**
 * Which product an order line belongs to: its SKU (a variant's or the product's reference), else its name (the
 * product title, or "Title - Variant" as shops name variant lines).
 */
export function matcher(products: Product[]) {
  const bySku = new Map<string, Product>();
  const byName = new Map<string, Product>();
  for (const product of products) {
    for (const sku of [product.reference, ...product.variants.map((variant) => variant.sku)]) if (sku) bySku.set(key(sku), product);
    byName.set(key(product.title), product);
    for (const variant of product.variants) if (variant.title) byName.set(key(`${product.title} - ${variant.title}`), product);
  }
  return (line: { sku: string; name: string }): Product | undefined => {
    if (line.sku && bySku.has(key(line.sku))) return bySku.get(key(line.sku));
    const name = key(line.name);
    if (byName.has(name)) return byName.get(name);
    const dash = name.indexOf(' - ');
    return dash > 0 ? byName.get(name.slice(0, dash)) : undefined;
  };
}

/** Units, revenue (in `currency`) and orders of each product among `orders` (void orders left out), newest order first. */
export function salesOf(products: Product[], orders: Order[], currency: string): Map<string, ProductSales> {
  const find = matcher(products);
  const sales = new Map<string, ProductSales>();
  const sorted = [...orders].sort((a, b) => b.placedAt.localeCompare(a.placedAt));
  for (const order of sorted) {
    if (isVoidOrder(order)) continue;
    for (const line of order.lines) {
      const product = find(line);
      if (!product) continue;
      const entry = sales.get(product.id) ?? { units: 0, revenue: 0, orders: [], lastSold: null };
      entry.units += line.quantity;
      if (order.currency === currency) entry.revenue = Math.round((entry.revenue + line.total) * 100) / 100;
      if (entry.orders[entry.orders.length - 1] !== order) entry.orders.push(order);
      entry.lastSold ??= order.placedAt;
      sales.set(product.id, entry);
    }
  }
  return sales;
}

/** The product's units and revenue over the period, bucketed like the Orders charts. */
export function productTrend(product: Product, sales: ProductSales | undefined, range: DateRange | null, currency: string): Trend {
  const find = matcher([product]);
  const orders = (sales?.orders ?? []).map((order) => {
    const lines = order.lines.filter((line) => find(line));
    const total = lines.reduce((sum, line) => sum + line.total, 0);
    return { ...order, lines: [], itemCount: lines.reduce((sum, line) => sum + line.quantity, 0), total, taxTotal: 0, shippingTotal: 0 };
  });
  return trendOf(orders, range, currency);
}

export function sortProducts(products: Product[], sort: ProductSort, sales: Map<string, ProductSales>): Product[] {
  const units = (product: Product) => sales.get(product.id)?.units ?? 0;
  const revenue = (product: Product) => sales.get(product.id)?.revenue ?? 0;
  const compare: Record<ProductSort, (a: Product, b: Product) => number> = {
    sales: (a, b) => units(b) - units(a) || revenue(b) - revenue(a),
    revenue: (a, b) => revenue(b) - revenue(a) || units(b) - units(a),
    name: () => 0,
    stock: (a, b) => (a.stock ?? Infinity) - (b.stock ?? Infinity),
    price: (a, b) => (b.maxPrice ?? -Infinity) - (a.maxPrice ?? -Infinity),
    updated: (a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''),
  };
  // Products come sorted by name: a stable sort keeps that order between equals.
  return [...products].sort(compare[sort]);
}

/** Accent-insensitive search over the title, vendor, category, tags, reference and variant SKUs. */
export function searchProducts(products: Product[], query: string): Product[] {
  const fold = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return products;
  return products.filter((product) => {
    const haystack = fold([product.title, product.vendor, product.category, product.reference, product.barcode, ...product.tags,
      ...product.variants.flatMap((variant) => [variant.sku, variant.title, variant.barcode])].join(' '));
    return terms.every((term) => haystack.includes(term));
  });
}

export const priceRange = (product: Product, format: (value: number) => string): string =>
  product.minPrice === null ? '—' : product.maxPrice !== null && product.maxPrice !== product.minPrice ? `${format(product.minPrice)} – ${format(product.maxPrice)}` : format(product.minPrice);
