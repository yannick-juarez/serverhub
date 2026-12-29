import { ORDER_STATUSES, type Order, type OrderStatus } from '../../api/orders';
import { money, rowDate, statusColors, statusLabels } from './labels';
import ScrollArea from '../../ui/ScrollArea';
import { ProductThumb } from './ProductThumbs';
import { PaymentPill, StatusPill } from './StatusPills';

/** Pictures drawn on a card; the rest shows as "+n". */
const THUMBS = 4;

type CardProps = { order: Order; selected: boolean; onSelect: (id: string) => void; showStatus?: boolean };

/** One order as a card: reference, total, customer, products and badges (the status left out in a status column). */
function OrderCard({ order, selected, onSelect, showStatus = true }: CardProps) {
  const lines = order.lines.slice(0, THUMBS);
  const customer = order.customerName || order.customerEmail || 'No customer';
  return <button type="button" aria-pressed={selected} onClick={() => onSelect(order.id)}
    className={`flex h-full w-full min-w-0 flex-col gap-2.5 rounded-xl border p-3 text-left text-xs outline-none transition focus-visible:ring-2 focus-visible:ring-white/30 ${
      selected ? 'border-white/30 bg-white/[0.08]' : 'border-white/10 bg-white/[0.03] hover:border-white/20 hover:bg-white/[0.05]'}`}>
    <span className="flex items-baseline justify-between gap-2">
      <span className="truncate font-mono text-gray-400">{order.reference}</span>
      <span className="shrink-0 font-medium tabular-nums text-gray-100">{money(order.total, order.currency)}</span>
    </span>
    <span className="min-w-0">
      <span className={`block truncate ${order.customerName || order.customerEmail ? 'font-semibold text-gray-100' : 'text-gray-500'}`} title={customer}>{customer}</span>
      <span className="block truncate text-[11px] text-gray-500">
        <span className="tabular-nums">{rowDate(order.placedAt)}</span>{order.channel ? ` · ${order.channel}` : ''}
      </span>
    </span>
    <span className="flex min-w-0 items-center gap-1" title={order.lines.map((line) => line.name).join(', ')}>
      {lines.map((line, index) => <ProductThumb key={index} image={line.image} name={line.name} />)}
      {order.lineCount > lines.length && <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-white/10 bg-zinc-900 text-[10px] tabular-nums text-gray-400">
        +{order.lineCount - lines.length}
      </span>}
      <span className="ml-auto shrink-0 pl-1 text-[11px] tabular-nums text-gray-500">{order.itemCount.toLocaleString('en-US')} item{order.itemCount === 1 ? '' : 's'}</span>
    </span>
    <span className="mt-auto flex flex-wrap gap-1">
      {showStatus && <StatusPill status={order.status} />}
      <PaymentPill status={order.paymentStatus} />
    </span>
  </button>;
}

/**
 * The orders as cards: an overview that fits more orders on screen than the table, with less detail
 * (no emails, shipping or payment methods: they are in the order's panel).
 */
export default function OrdersGrid({ orders, selectedId, onSelect }: { orders: Order[]; selectedId: string | null; onSelect: (id: string) => void }) {
  return <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-2">
    {orders.map((order) => <li key={order.id} className="min-w-0">
      <OrderCard order={order} selected={selectedId === order.id} onSelect={onSelect} />
    </li>)}
  </ul>;
}

/**
 * The cards in one column per status, in the order an order goes through (pending → delivered, then cancelled and
 * returned), like a board. Every status has its column, empty or not, unless the status filter keeps only some.
 * `totals` counts every filtered order of a status, also those past "Show more".
 */
export function OrdersBoard({ orders, totals, statuses, selectedId, onSelect }: {
  orders: Order[]; totals: Partial<Record<OrderStatus, number>>; statuses: OrderStatus[]; selectedId: string | null; onSelect: (id: string) => void;
}) {
  const columns = statuses.length ? ORDER_STATUSES.filter((status) => statuses.includes(status)) : ORDER_STATUSES;
  // The board only scrolls sideways: columns take their full height and the page scrolls them together.
  return <ScrollArea label="Status columns" contentClassName="flex w-max items-start gap-3 pb-3">
    {columns.map((status) => {
      const cards = orders.filter((order) => order.status === status);
      return <section key={status} aria-label={statusLabels[status]} className="flex w-64 shrink-0 flex-col rounded-xl border border-white/10 bg-white/[0.02]">
        <header className="flex shrink-0 items-center gap-2 border-b border-white/10 px-3 py-2">
          <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ background: statusColors[status] }} />
          <span className="text-xs font-medium text-gray-200">{statusLabels[status]}</span>
          <span className="ml-auto text-[11px] tabular-nums text-gray-500">{(totals[status] ?? 0).toLocaleString('en-US')}</span>
        </header>
        {cards.length
          ? <ul className="flex flex-col gap-2 p-2">
            {cards.map((order) => <li key={order.id} className="min-w-0">
              <OrderCard order={order} selected={selectedId === order.id} onSelect={onSelect} showStatus={false} />
            </li>)}
          </ul>
          : <p className="px-3 py-6 text-center text-[11px] text-gray-600">No orders</p>}
      </section>;
    })}
  </ScrollArea>;
}
