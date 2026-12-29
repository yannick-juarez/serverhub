import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { HiOutlineArrowTopRightOnSquare, HiOutlineChevronRight, HiOutlineClipboard, HiOutlineCreditCard, HiOutlineTruck, HiOutlineXMark } from 'react-icons/hi2';
import { LuWorkflow } from 'react-icons/lu';
import type { Order, OrderLine } from '../../api/orders';
import Button from '../../ui/Button';
import ScrollArea from '../../ui/ScrollArea';
import PanelBack from './PanelBack';
import { ProductThumb } from './ProductThumbs';
import { PaymentPill, StatusPill } from './StatusPills';
import { costOf, dateTime, money } from './labels';

function Block({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="border-t border-white/10 py-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h4 className="text-[11px] font-semibold uppercase tracking-widest text-gray-400">{title}</h4>
        {action}
      </div>
      {children}
    </section>
  );
}

function Method({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return <div className="flex min-w-0 items-center gap-2.5 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2">
    <span className="shrink-0 text-base text-gray-400" aria-hidden>{icon}</span>
    <span className="min-w-0">
      <span className="block text-[11px] text-gray-500">{label}</span>
      <span className={`block truncate text-xs ${value ? 'text-gray-100' : 'text-gray-500'}`} title={value || undefined}>{value || 'Not given by the source'}</span>
    </span>
  </div>;
}

/** An order of a live feed: read from the shop, changed there. */
export default function OrderDetail({ order, back, onClose, onOpenCustomer, onOpenProduct }: {
  order: Order; back?: { label: string; onBack: () => void }; onClose: () => void; onOpenCustomer: () => void;
  /** Opens the catalog product of a line; absent without a catalog. */
  onOpenProduct?: (line: OrderLine) => void;
}) {
  const navigate = useNavigate();
  const customerKey = order.customerEmail || order.customerName;
  const { cost, known } = costOf(order);
  const net = order.total - order.taxTotal - order.shippingTotal;

  return (
    <ScrollArea label={`Order ${order.reference}`} className="max-h-[75vh] lg:max-h-none lg:flex-1" contentClassName="px-5 pb-6 pt-4">
      {back && <PanelBack {...back} />}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="break-all font-mono text-lg font-semibold">{order.reference}</h3>
            <button type="button" aria-label="Copy reference" title="Copy reference" className="rounded p-1 text-gray-500 hover:bg-white/10 hover:text-white"
              onClick={() => void navigator.clipboard?.writeText(order.reference)}><HiOutlineClipboard className="h-4 w-4" /></button>
          </div>
          <p className="mt-1 text-xs text-gray-400">{dateTime(order.placedAt)}{order.channel ? ` · ${order.channel}` : ''}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <StatusPill status={order.status} /><PaymentPill status={order.paymentStatus} />
            <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] text-gray-400" title="Read from the shop: change it there">
              <LuWorkflow className="h-3 w-3" /> Live{order.externalStatus ? ` · ${order.externalStatus}` : ''}
            </span>
          </div>
        </div>
        <Button variant="secondary" aria-label="Close order" onClick={onClose}><HiOutlineXMark className="h-4 w-4" /></Button>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Method icon={<HiOutlineCreditCard />} label="Payment method" value={order.paymentMethod} />
        <Method icon={<HiOutlineTruck />} label="Shipping method" value={order.shippingMethod} />
      </div>

      <div className="mt-4">
        <Block title="Customer" action={customerKey ? <button type="button" className="text-[11px] text-gray-400 hover:text-white hover:underline" onClick={onOpenCustomer}>View customer</button> : undefined}>
          {customerKey ? (
            <div className="space-y-1 text-sm">
              <button type="button" onClick={onOpenCustomer} title="Open the customer: details and all their orders"
                className="group inline-flex max-w-full items-center gap-1 rounded text-left font-medium text-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30">
                <span className="truncate group-hover:underline">{order.customerName || order.customerEmail}</span>
                <HiOutlineChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-gray-500 transition group-hover:translate-x-0.5 group-hover:text-white" />
              </button>
              {order.customerCompany && <p className="text-xs text-gray-400">{order.customerCompany}</p>}
              {order.customerEmail && <a className="block text-xs text-sky-300 hover:underline" href={`mailto:${order.customerEmail}`}>{order.customerEmail}</a>}
              {order.customerPhone && <a className="block text-xs text-sky-300 hover:underline" href={`tel:${order.customerPhone.replace(/\s/g, '')}`}>{order.customerPhone}</a>}
            </div>
          ) : <p className="text-xs text-gray-500">No customer details.</p>}
          {(order.shippingAddress || order.billingAddress) && (
            <div className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
              <div><p className="mb-1 text-gray-500">Shipping</p><p className="whitespace-pre-line break-words text-gray-300">{order.shippingAddress || '—'}</p></div>
              <div><p className="mb-1 text-gray-500">Billing</p><p className="whitespace-pre-line break-words text-gray-300">{order.billingAddress || 'Same as shipping'}</p></div>
            </div>
          )}
        </Block>

        <Block title={`Items · ${order.itemCount.toLocaleString('en-US')}${order.lineCount !== order.itemCount ? ` in ${order.lineCount} line${order.lineCount > 1 ? 's' : ''}` : ''}`}>
          {order.lines.length ? (
            <ul className="divide-y divide-white/5 text-xs">
              {order.lines.map((line) => (
                <li key={line.id} className="flex items-center gap-3 py-2">
                  <ProductThumb image={line.image} name={line.name} size="md" />
                  <span className="min-w-0 flex-1">
                    {onOpenProduct
                      ? <button type="button" onClick={() => onOpenProduct(line)} title="Open the product" className="block break-words text-left text-gray-100 hover:underline">{line.name}</button>
                      : <span className="block break-words text-gray-100">{line.name}</span>}
                    <span className="mt-0.5 block text-gray-500">
                      {line.sku && <span className="font-mono">{line.sku} · </span>}{line.quantity} × {money(line.unitPrice, order.currency)}
                      {line.cost !== null && line.cost !== undefined && <span title="Unit purchase price"> · cost {money(line.cost, order.currency)}</span>}
                    </span>
                  </span>
                  <span className="shrink-0 tabular-nums text-gray-200">{money(line.total, order.currency)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-xs text-gray-500">No line details from the source.</p>}
          <dl className="mt-3 space-y-1.5 border-t border-white/10 pt-3 text-xs">
            <div className="flex justify-between"><dt className="text-gray-400">Subtotal</dt><dd className="tabular-nums">{money(order.subtotal, order.currency)}</dd></div>
            {order.shippingTotal > 0 && <div className="flex justify-between"><dt className="text-gray-400">Shipping</dt><dd className="tabular-nums">{money(order.shippingTotal, order.currency)}</dd></div>}
            {order.taxTotal > 0 && <div className="flex justify-between"><dt className="text-gray-400">Tax</dt><dd className="tabular-nums">{money(order.taxTotal, order.currency)}</dd></div>}
            {order.discountTotal > 0 && <div className="flex justify-between"><dt className="text-gray-400">Discount</dt><dd className="tabular-nums">−{money(order.discountTotal, order.currency)}</dd></div>}
            <div className="flex justify-between pt-1 text-sm font-semibold"><dt>Total</dt><dd className="tabular-nums">{money(order.total, order.currency)}</dd></div>
          </dl>
          <dl className="mt-3 space-y-1.5 rounded-lg bg-white/[0.03] px-3 py-2.5 text-xs">
            <div className="flex justify-between"><dt className="text-gray-400">Excl. tax & shipping</dt><dd className="tabular-nums text-gray-200">{money(net, order.currency)}</dd></div>
            {known > 0 && <>
              <div className="flex justify-between"><dt className="text-gray-400">Purchase cost{known < order.itemCount ? ` (${known} of ${order.itemCount} items)` : ''}</dt><dd className="tabular-nums text-gray-200">−{money(cost, order.currency)}</dd></div>
              <div className="flex justify-between font-medium"><dt className="text-gray-300">Net margin</dt><dd className="tabular-nums text-emerald-200">{money(net - cost, order.currency)}</dd></div>
            </>}
          </dl>
        </Block>

        {order.notes && <Block title="Notes"><p className="whitespace-pre-wrap break-words text-xs text-gray-300">{order.notes}</p></Block>}

        {order.graphId && (
          <button type="button" className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-gray-400 hover:text-white" onClick={() => navigate(`/graph/${encodeURIComponent(order.graphId!)}`)}>
            <HiOutlineArrowTopRightOnSquare className="h-3.5 w-3.5" /> Open the graph reading this order
          </button>
        )}
      </div>
    </ScrollArea>
  );
}
