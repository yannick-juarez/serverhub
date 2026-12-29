import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { HiOutlineFunnel, HiOutlineXMark } from 'react-icons/hi2';
import type { Customer, Order, OrderLine } from '../../api/orders';
import Button from '../../ui/Button';
import ScrollArea from '../../ui/ScrollArea';
import { count, money, rowDate, shortDate } from './labels';
import { isVoidOrder } from './live';
import PanelBack from './PanelBack';
import { ProductThumb } from './ProductThumbs';
import { PaymentPill, StatusPill } from './StatusPills';

function Block({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <section className="border-t border-white/10 py-4">
    <div className="mb-3 flex items-center justify-between gap-2">
      <h4 className="text-[11px] font-semibold uppercase tracking-widest text-gray-400">{title}</h4>
      {action}
    </div>
    {children}
  </section>;
}
function Fact({ label, children, title }: { label: string; children: ReactNode; title?: string }) {
  return <div className="min-w-0" title={title}><dt className="text-[11px] text-gray-500">{label}</dt><dd className="mt-0.5 truncate text-xs tabular-nums text-gray-200">{children || <span className="text-gray-600">—</span>}</dd></div>;
}

/** What a customer bought most, by quantity, over all their orders (void ones left out). */
function topProducts(orders: Order[]): { line: OrderLine; quantity: number; orders: number }[] {
  const products = new Map<string, { line: OrderLine; quantity: number; orders: number }>();
  for (const order of orders) {
    if (isVoidOrder(order)) continue;
    const seen = new Set<string>();
    for (const line of order.lines) {
      const key = (line.sku || line.name).trim().toLowerCase();
      if (!key) continue;
      const entry = products.get(key) ?? { line, quantity: 0, orders: 0 };
      entry.quantity += line.quantity;
      if (!seen.has(key)) { entry.orders++; seen.add(key); }
      products.set(key, entry);
    }
  }
  return [...products.values()].sort((a, b) => b.quantity - a.quantity || b.orders - a.orders).slice(0, 6);
}

/** A customer of the feed: who they are, what they spent, and every order they placed (all time). */
export default function CustomerDetail({ customer, orders, currency, back, onClose, onOpenOrder, onOpenProduct, onFilterOrders }: {
  customer: Customer; orders: Order[]; currency: string; back?: { label: string; onBack: () => void };
  onClose: () => void; onOpenOrder: (order: Order) => void; onOpenProduct?: (line: OrderLine) => void; onFilterOrders: () => void;
}) {
  const navigate = useNavigate();
  const counted = orders.filter((order) => !isVoidOrder(order));
  const main = customer.spent.find((entry) => entry.currency === currency) ?? customer.spent[0];
  const mainOrders = main ? counted.filter((order) => order.currency === main.currency).length : 0;
  const products = topProducts(orders);

  return (
    <ScrollArea label={`Customer ${customer.name || customer.email}`} className="max-h-[75vh] lg:max-h-none lg:flex-1" contentClassName="px-5 pb-6 pt-4">
      {back && <PanelBack {...back} />}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words text-lg font-semibold">{customer.name || customer.email}</h3>
          {customer.company && <p className="text-xs text-gray-400">{customer.company}</p>}
          <div className="mt-1.5 space-y-0.5 text-xs">
            {customer.email && <a className="block text-sky-300 hover:underline" href={`mailto:${customer.email}`}>{customer.email}</a>}
            {customer.phone && <a className="block text-sky-300 hover:underline" href={`tel:${customer.phone.replace(/\s/g, '')}`}>{customer.phone}</a>}
          </div>
        </div>
        <Button variant="secondary" aria-label="Close customer" onClick={onClose}><HiOutlineXMark className="h-4 w-4" /></Button>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={onFilterOrders} title="Show only this customer's orders in the Orders list">
          <HiOutlineFunnel className="h-4 w-4" /> Filter the orders list
        </Button>
        {customer.contactId && <Button size="sm" variant="secondary" onClick={() => navigate(`/contacts?contact=${encodeURIComponent(customer.contactId!)}`)}>Open contact</Button>}
      </div>

      <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        <Fact label="Signed up" title={customer.since ? undefined : 'Not given by the source'}>{customer.since && shortDate(customer.since)}</Fact>
        <Fact label="First order">{shortDate(customer.firstOrderAt)}</Fact>
        <Fact label="Last order">{shortDate(customer.lastOrderAt)}</Fact>
        <Fact label="Orders">{count(customer.orders)}{counted.length !== customer.orders && <span className="text-gray-500"> · {count(counted.length)} counted</span>}</Fact>
        <Fact label="Spent">{customer.spent.length ? customer.spent.map((entry) => money(entry.total, entry.currency)).join(' · ') : ''}</Fact>
        <Fact label="Average order">{main && mainOrders ? money(main.total / mainOrders, main.currency) : ''}</Fact>
        <Fact label="Channels">{customer.channels.join(', ')}</Fact>
      </dl>
      {customer.lastAddress && <div className="mt-3 text-xs">
        <p className="mb-1 text-[11px] text-gray-500">Last shipping address</p>
        <p className="whitespace-pre-line break-words text-gray-300">{customer.lastAddress}</p>
      </div>}

      <div className="mt-4">
        <Block title={`Orders · ${count(orders.length)}`}>
          <ul className="divide-y divide-white/5 text-xs">
            {orders.map((order) => <li key={order.id}>
              <button type="button" onClick={() => onOpenOrder(order)}
                className="flex w-full items-center gap-3 rounded-md px-1 py-2 text-left transition hover:bg-white/[0.04]"
                title={order.lines.map((line) => `${line.name}${line.quantity !== 1 ? ` ×${line.quantity}` : ''}`).join(', ')}>
                <span className="w-24 shrink-0 truncate font-mono text-gray-200">{order.reference}</span>
                <span className="w-28 shrink-0 tabular-nums text-gray-500">{rowDate(order.placedAt)}</span>
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1"><StatusPill status={order.status} /><PaymentPill status={order.paymentStatus} /></span>
                <span className="shrink-0 tabular-nums text-gray-100">{money(order.total, order.currency)}</span>
              </button>
            </li>)}
          </ul>
        </Block>

        {products.length > 0 && <Block title="Most bought">
          <ul className="divide-y divide-white/5 text-xs">
            {products.map(({ line, quantity, orders: times }) => {
              const content = <>
                <ProductThumb image={line.image} name={line.name} size="md" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-gray-100">{line.name}</span>
                  {line.sku && <span className="block truncate font-mono text-[11px] text-gray-500">{line.sku}</span>}
                </span>
                <span className="shrink-0 text-right tabular-nums text-gray-300">{count(quantity)} unit{quantity === 1 ? '' : 's'}
                  <span className="block text-[11px] text-gray-500">in {times} order{times === 1 ? '' : 's'}</span></span>
              </>;
              return <li key={line.id}>
                {onOpenProduct
                  ? <button type="button" onClick={() => onOpenProduct(line)} title="Open the product"
                    className="flex w-full items-center gap-3 rounded-md px-1 py-2 text-left transition hover:bg-white/[0.04]">{content}</button>
                  : <div className="flex items-center gap-3 px-1 py-2">{content}</div>}
              </li>;
            })}
          </ul>
        </Block>}
      </div>
    </ScrollArea>
  );
}
