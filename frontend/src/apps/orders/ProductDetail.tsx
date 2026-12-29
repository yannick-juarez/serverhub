import { useState, type ReactNode } from 'react';
import { HiOutlineArrowTopRightOnSquare, HiOutlineClipboard, HiOutlineXMark } from 'react-icons/hi2';
import { LuWorkflow } from 'react-icons/lu';
import type { Product } from '../../api/graphs';
import type { Order } from '../../api/orders';
import Button from '../../ui/Button';
import ScrollArea from '../../ui/ScrollArea';
import Sparkline from '../../ui/Sparkline';
import type { DateRange } from '../../ui/dateRange';
import { describeDateRange } from '../../ui/dateRange';
import { count, money, rowDate } from './labels';
import { priceRange, productTrend, stockTone, type ProductSales } from './products';
import PanelBack from './PanelBack';
import { ProductStatusPill, StatusPill } from './StatusPills';

function Block({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <section className="border-t border-white/10 py-4">
    <div className="mb-3 flex items-center justify-between gap-2">
      <h4 className="text-[11px] font-semibold uppercase tracking-widest text-gray-400">{title}</h4>
      {action}
    </div>
    {children}
  </section>;
}
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0"><dt className="text-[11px] text-gray-500">{label}</dt><dd className="mt-0.5 truncate text-xs text-gray-200">{children || <span className="text-gray-600">—</span>}</dd></div>;
}

/** A catalog product read live from the shop: facts, sales over the period (from the order feed) and variants. */
export default function ProductDetail({ product, sales, range, currency, graphId, back, onClose, onOpenOrder, onOpenGraph }: {
  product: Product; sales: ProductSales | undefined; range: DateRange | null; currency: string; graphId: string; back?: { label: string; onBack: () => void };
  onClose: () => void; onOpenOrder: (order: Order) => void; onOpenGraph: (graphId: string) => void;
}) {
  const [failed, setFailed] = useState(false);
  const cash = (value: number) => money(value, product.currency || currency);
  const trend = productTrend(product, sales, range, currency);
  const margin = product.cost !== null && product.minPrice !== null ? product.minPrice - product.cost : null;
  const variants = product.variants.filter((variant) => variant.title || product.variants.length > 1);

  return (
    <ScrollArea label={`Product ${product.title}`} className="max-h-[75vh] lg:max-h-none lg:flex-1" contentClassName="px-5 pb-6 pt-4">
      {back && <PanelBack {...back} />}
      <div className="flex items-start gap-4">
        <div className="flex h-28 w-28 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-white/[0.04] text-3xl font-semibold uppercase text-gray-500">
          {product.image && !failed
            ? <img src={product.image} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="h-full w-full object-cover" />
            : product.title.charAt(0)}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-lg font-semibold leading-snug">{product.title}</h3>
          <p className="mt-1 text-xs text-gray-400">{[product.vendor, product.category].filter(Boolean).join(' · ') || 'No brand or category'}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <ProductStatusPill status={product.status} />
            <span className="text-sm font-medium tabular-nums text-gray-100">{priceRange(product, cash)}</span>
          </div>
          <div className="mt-2 flex flex-wrap gap-3 text-[11px]">
            {product.url && <a href={product.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-gray-400 hover:text-white">
              <HiOutlineArrowTopRightOnSquare className="h-3.5 w-3.5" /> Product page</a>}
            <button type="button" className="inline-flex items-center gap-1 text-gray-400 hover:text-white" onClick={() => onOpenGraph(graphId)}>
              <LuWorkflow className="h-3.5 w-3.5" /> Open the graph</button>
          </div>
        </div>
        <Button variant="secondary" aria-label="Close product" onClick={onClose}><HiOutlineXMark className="h-4 w-4" /></Button>
      </div>

      <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        <Fact label="Stock"><span className={`tabular-nums ${stockTone(product.stock)}`}>{product.stock === null ? 'Not tracked' : `${count(product.stock)} unit${product.stock === 1 ? '' : 's'}`}</span></Fact>
        <Fact label="Reference">{product.reference && <span className="inline-flex items-center gap-1 font-mono">{product.reference}
          <button type="button" aria-label="Copy reference" className="text-gray-500 hover:text-white" onClick={() => void navigator.clipboard?.writeText(product.reference)}><HiOutlineClipboard className="h-3 w-3" /></button></span>}</Fact>
        <Fact label="Barcode">{product.barcode && <span className="font-mono">{product.barcode}</span>}</Fact>
        <Fact label="Purchase price">{product.cost !== null && cash(product.cost)}</Fact>
        <Fact label="Unit margin (before tax)">{margin !== null && <span className={margin < 0 ? 'text-rose-300' : 'text-emerald-200'}>{cash(margin)}{product.minPrice ? ` · ${Math.round((margin / product.minPrice) * 100)}%` : ''}</span>}</Fact>
        <Fact label="Updated">{product.updatedAt && rowDate(product.updatedAt)}</Fact>
      </dl>
      {product.tags.length > 0 && <div className="mt-3 flex flex-wrap gap-1.5">
        {product.tags.map((tag) => <span key={tag} className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] text-gray-300">{tag}</span>)}
      </div>}

      <div className="mt-4">
        <Block title={`Sales · ${describeDateRange(range)}`}>
          <div className="grid grid-cols-3 gap-3">
            <div><p className="text-[11px] text-gray-500">Units sold</p><p className="text-lg font-semibold tabular-nums">{count(sales?.units ?? 0)}</p></div>
            <div><p className="text-[11px] text-gray-500">Revenue</p><p className="text-lg font-semibold tabular-nums">{money(sales?.revenue ?? 0, currency)}</p></div>
            <div><p className="text-[11px] text-gray-500">Orders</p><p className="text-lg font-semibold tabular-nums">{count(sales?.orders.length ?? 0)}</p></div>
          </div>
          <Sparkline className="mt-3 h-14" values={trend.items} labels={trend.labels} label="Units sold" format={(value) => `${count(value)} unit${value === 1 ? '' : 's'}`} color="#a5b4fc" />
          {sales?.orders.length ? <ul className="mt-3 divide-y divide-white/5 text-xs">
            {sales.orders.slice(0, 8).map((order) => (
              <li key={order.id}>
                <button type="button" className="flex w-full items-center gap-3 py-2 text-left hover:bg-white/[0.04]" onClick={() => onOpenOrder(order)}>
                  <span className="w-20 shrink-0 truncate font-mono text-gray-200">{order.reference}</span>
                  <span className="w-28 shrink-0 tabular-nums text-gray-500">{rowDate(order.placedAt)}</span>
                  <span className="min-w-0 flex-1 truncate text-gray-300">{order.customerName || order.customerEmail || '—'}</span>
                  <StatusPill status={order.status} />
                </button>
              </li>
            ))}
            {sales.orders.length > 8 && <li className="py-2 text-[11px] text-gray-500">+{sales.orders.length - 8} more orders in this period</li>}
          </ul> : <p className="mt-3 text-xs text-gray-500">No sale in this period (lines are matched by SKU, else by name).</p>}
        </Block>

        {variants.length > 0 && <Block title={`Variants · ${variants.length}`}>
          <table className="w-full text-xs">
            <thead className="text-left text-[11px] text-gray-500">
              <tr><th className="pb-1.5 font-normal">Variant</th><th className="pb-1.5 font-normal">SKU</th><th className="pb-1.5 text-right font-normal">Price</th><th className="pb-1.5 text-right font-normal">Stock</th></tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {variants.map((variant) => <tr key={variant.id}>
                <td className="max-w-[16rem] truncate py-1.5 pr-2 text-gray-200" title={variant.title}>{variant.title || 'Default'}</td>
                <td className="py-1.5 pr-2 font-mono text-gray-400">{variant.sku || '—'}</td>
                <td className="whitespace-nowrap py-1.5 text-right tabular-nums text-gray-200">
                  {variant.compareAtPrice !== null && variant.compareAtPrice > (variant.price ?? 0) && <span className="mr-1.5 text-gray-500 line-through">{cash(variant.compareAtPrice)}</span>}
                  {variant.price === null ? '—' : cash(variant.price)}
                </td>
                <td className={`py-1.5 text-right tabular-nums ${stockTone(variant.stock)}`}>{variant.stock === null ? '—' : count(variant.stock)}</td>
              </tr>)}
            </tbody>
          </table>
        </Block>}
      </div>
    </ScrollArea>
  );
}
