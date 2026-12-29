import { HiOutlineCube } from 'react-icons/hi2';
import type { Product } from '../../api/graphs';
import Button from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import StatTile from '../../ui/StatTile';
import { count, money, rowDate } from './labels';
import { ProductThumb } from './ProductThumbs';
import { priceRange, stockLevel, stockTone, type ProductSales, type StockLevel } from './products';
import { ProductStatusPill } from './StatusPills';

/** Shown above the products list: what the catalog holds, and where stock needs attention (click to filter). */
export function ProductFigures({ catalog, sales, currency, period, stockFilter, onStockFilter }: {
  catalog: Product[]; sales: Map<string, ProductSales>; currency: string; period: string;
  stockFilter: StockLevel[]; onStockFilter: (levels: StockLevel[]) => void;
}) {
  const levels = catalog.reduce<Record<StockLevel, number>>((counts, product) => { counts[stockLevel(product)] += 1; return counts; }, { in: 0, low: 0, out: 0, untracked: 0 });
  const active = catalog.filter((product) => product.status === 'active').length;
  let units = 0;
  let sold = 0;
  for (const entry of sales.values()) { units += entry.units; sold += 1; }
  const best = [...catalog].sort((a, b) => (sales.get(b.id)?.units ?? 0) - (sales.get(a.id)?.units ?? 0))[0];
  const bestUnits = best ? sales.get(best.id)?.units ?? 0 : 0;
  // Stock value at purchase price where known, the products without one listed apart.
  const valued = catalog.filter((product) => product.stock !== null && product.stock > 0 && product.cost !== null);
  const value = valued.reduce((sum, product) => sum + product.stock! * product.cost!, 0);
  const only = (level: StockLevel) => stockFilter.length === 1 && stockFilter[0] === level;
  const toggle = (level: StockLevel) => onStockFilter(only(level) ? [] : [level]);

  return <>
    <StatTile compact label="Products" value={count(catalog.length)} detail={`${count(active)} active`} />
    <StatTile compact label={`Sold · ${period}`} value={`${count(units)} unit${units === 1 ? '' : 's'}`} detail={`${count(sold)} product${sold === 1 ? '' : 's'} sold`} />
    <StatTile compact label="Best seller" value={bestUnits ? count(bestUnits) : '—'} detail={bestUnits ? best.title : 'No sale in this period'} />
    <StatTile compact label="Out of stock" value={count(levels.out)} detail={`${count(levels.low)} low (≤ 5)`} active={only('out')}
      actionLabel={only('out') ? 'Show every product' : 'Show products out of stock'} onClick={() => toggle('out')} />
    <StatTile compact label="Stock value" value={valued.length ? money(value, currency) : '—'}
      detail={valued.length ? `At purchase price · ${count(valued.length)} product${valued.length === 1 ? '' : 's'}` : 'Needs purchase prices'} />
  </>;
}

export default function ProductsView({ products, sales, currency, filtered, selectedId, onSelect, onClearFilters, shown, onShowMore }: {
  products: Product[]; sales: Map<string, ProductSales>; currency: string; filtered: boolean;
  selectedId: string | null; onSelect: (id: string) => void; onClearFilters: () => void; shown: number; onShowMore: () => void;
}) {
  if (!products.length) {
    return <EmptyState icon={<HiOutlineCube />} className="min-h-[40vh] justify-center"
      title={filtered ? 'No product matches these filters.' : 'This catalog has no product.'}
      description={filtered ? 'Try another search or clear the filters.' : 'The products node returned no row: check its search and limits in Graph.'}
      action={filtered ? <Button variant="secondary" onClick={onClearFilters}>Clear filters</Button> : undefined} />;
  }
  return <div className="overflow-x-auto">
    <table className="w-full min-w-[860px] text-xs">
      <thead className="sticky top-0 z-10 bg-black text-left text-[11px] uppercase tracking-wider text-gray-500">
        <tr className="border-b border-white/10">
          <th className="px-3 py-2 font-medium">Product</th><th className="px-3 py-2 font-medium">Status</th>
          <th className="px-3 py-2 text-right font-medium">Stock</th><th className="px-3 py-2 text-right font-medium">Price</th>
          <th className="px-3 py-2 text-right font-medium">Sold</th><th className="px-3 py-2 font-medium">Last sale</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-white/5">
        {products.slice(0, shown).map((product) => {
          const entry = sales.get(product.id);
          return <tr key={product.id} aria-selected={selectedId === product.id} tabIndex={0}
            className={`cursor-pointer outline-none transition focus-visible:bg-white/[0.06] ${selectedId === product.id ? 'bg-white/[0.08]' : 'hover:bg-white/[0.04]'}`}
            onClick={() => onSelect(product.id)} onKeyDown={(event) => { if (event.key === 'Enter') onSelect(product.id); }}>
            <td className="max-w-[360px] px-3 py-2">
              <span className="flex min-w-0 items-center gap-3">
                <ProductThumb image={product.image} name={product.title} size="md" />
                <span className="min-w-0">
                  <span className="block truncate text-gray-100" title={product.title}>{product.title}</span>
                  <span className="block truncate text-[11px] text-gray-500">
                    {[product.vendor, product.category, product.reference].filter(Boolean).join(' · ') || '—'}
                  </span>
                </span>
              </span>
            </td>
            <td className="px-3 py-2"><ProductStatusPill status={product.status} /></td>
            <td className="px-3 py-2 text-right">
              <span className={`block tabular-nums ${stockTone(product.stock)}`}>{product.stock === null ? '—' : count(product.stock)}</span>
              {product.variants.length > 1 && <span className="block text-[11px] text-gray-500">{product.variants.length} variants</span>}
            </td>
            <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-gray-200">{priceRange(product, (value) => money(value, product.currency || currency))}</td>
            <td className="whitespace-nowrap px-3 py-2 text-right">
              <span className={`block tabular-nums ${entry ? 'font-medium text-gray-100' : 'text-gray-600'}`}>{entry ? count(entry.units) : '0'}</span>
              {entry && <span className="block text-[11px] tabular-nums text-gray-500">{money(entry.revenue, currency)}</span>}
            </td>
            <td className="whitespace-nowrap px-3 py-2 tabular-nums text-gray-400">{entry?.lastSold ? rowDate(entry.lastSold) : <span className="text-gray-600">—</span>}</td>
          </tr>;
        })}
      </tbody>
    </table>
    <div className="flex items-center justify-between gap-3 px-3 py-3 text-[11px] text-gray-500">
      <span>{Math.min(shown, products.length).toLocaleString('en-US')} of {products.length.toLocaleString('en-US')} product{products.length > 1 ? 's' : ''}</span>
      {products.length > shown && <Button size="sm" variant="secondary" onClick={onShowMore}>Show more</Button>}
    </div>
  </div>;
}
