import { ORDER_STATUSES, PAYMENT_STATUSES, type Order, type OrderStatus, type PaymentStatus } from '../../api/orders';
import { isVoidOrder } from './live';
import { addDays, addMonths, resolveDateRange, startOfDay, startOfWeek, type DateRange } from '../../ui/dateRange';
import type { PickerOption } from '../../ui/OptionList';

export const statusLabels: Record<OrderStatus, string> = {
  pending: 'Pending', confirmed: 'Confirmed', processing: 'Processing', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled', returned: 'Returned',
};
export const paymentLabels: Record<PaymentStatus, string> = {
  unpaid: 'Unpaid', authorized: 'Authorized', partially_paid: 'Partially paid', paid: 'Paid', partially_refunded: 'Partially refunded', refunded: 'Refunded', failed: 'Failed',
};

/** Dot colors for pickers and filter chips, matching the pills. */
export const statusColors: Record<OrderStatus, string> = {
  pending: '#fcd34d', confirmed: '#7dd3fc', processing: '#a5b4fc', shipped: '#c4b5fd', delivered: '#6ee7b7', cancelled: '#6b7280', returned: '#fda4af',
};
export const paymentColors: Record<PaymentStatus, string> = {
  unpaid: '#fcd34d', authorized: '#7dd3fc', partially_paid: '#fdba74', paid: '#6ee7b7', partially_refunded: '#fdba74', refunded: '#fda4af', failed: '#fca5a5',
};

export const statusOptions = (counts?: Record<string, number>): PickerOption<OrderStatus>[] =>
  ORDER_STATUSES.map((value) => ({ value, label: statusLabels[value], color: statusColors[value], ...(counts ? { count: counts[value] ?? 0 } : {}) }));
export const paymentOptions = (counts?: Record<string, number>): PickerOption<PaymentStatus>[] =>
  PAYMENT_STATUSES.map((value) => ({ value, label: paymentLabels[value], color: paymentColors[value], ...(counts ? { count: counts[value] ?? 0 } : {}) }));


export function money(value: number, currency: string): string {
  try {
    return value.toLocaleString('en-US', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

export const dateTime = (iso: string): string => new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
export const shortDate = (iso: string): string => new Date(iso).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });

export const selectClass = 'rounded-md border border-white/10 bg-zinc-900 px-3 py-2 text-xs text-white focus:outline-none focus:ring-2 focus:ring-white/30 disabled:opacity-50';

export type Trend = {
  labels: string[];
  orders: number[]; revenue: number[]; items: number[];
  /** Revenue minus taxes; then minus shipping; purchase cost of the lines; what is left. */
  exTax: number[]; exTaxShipping: number[]; cost: number[]; margin: number[];
};

const HOUR = 3_600_000;
const startOfHour = (date: Date): Date => new Date(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours());

/** Purchase cost of an order's lines whose price is known, and how many items have one. */
export function costOf(order: Order): { cost: number; known: number } {
  let cost = 0; let known = 0;
  for (const line of order.lines) if (line.cost !== null && line.cost !== undefined) { cost += line.cost * line.quantity; known += line.quantity; }
  return { cost, known };
}

/**
 * The period's orders as evenly spaced buckets for the KPI charts: hours up to 5 days (so "Today" shows a curve),
 * days up to 3 months, then weeks, then months. Money counts orders in `currency` that are not void; the series stop
 * now (a "This month" range does not plot the future).
 */
export function trendOf(orders: Order[], range: DateRange | null, currency: string): Trend {
  const now = new Date();
  const resolved = resolveDateRange(range, now);
  const earliest = orders.reduce<Date | null>((min, order) => { const date = new Date(order.placedAt); return !min || date < min ? date : min; }, null);
  const start = resolved.from ?? earliest ?? addDays(now, -29);
  const end = resolved.to && resolved.to < now ? resolved.to : now;
  const span = (end.getTime() - start.getTime()) / HOUR;
  const unit: 'hour' | 'day' | 'week' | 'month' = span <= 5 * 24 ? 'hour' : span <= 92 * 24 ? 'day' : span <= 400 * 24 ? 'week' : 'month';
  const bucketOf = (date: Date): Date => unit === 'hour' ? startOfHour(date) : unit === 'day' ? startOfDay(date) : unit === 'week' ? startOfWeek(date) : new Date(date.getFullYear(), date.getMonth(), 1);
  const next = (date: Date): Date => unit === 'hour' ? new Date(date.getTime() + HOUR) : unit === 'day' ? addDays(date, 1) : unit === 'week' ? addDays(date, 7) : addMonths(date, 1);
  const keys: number[] = [];
  for (let date = bucketOf(start); date <= end && keys.length < 2000; date = next(date)) keys.push(date.getTime());
  // A line needs two points: "Today" just after midnight shows the hour before too.
  if (keys.length < 2) keys.unshift(unit === 'hour' ? keys[0] - HOUR : bucketOf(addDays(new Date(keys[0] ?? now.getTime()), -1)).getTime());
  const index = new Map(keys.map((key, position) => [key, position]));
  const zero = () => keys.map(() => 0);
  const trend: Trend = {
    labels: keys.map((key) => {
      const date = new Date(key);
      const day = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      return unit === 'hour' ? `${day}, ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
        : unit === 'day' ? day : unit === 'week' ? `Week of ${day}` : date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    }),
    orders: zero(), revenue: zero(), items: zero(), exTax: zero(), exTaxShipping: zero(), cost: zero(), margin: zero(),
  };
  const add = (series: number[], position: number, value: number) => { series[position] = Math.round((series[position] + value) * 100) / 100; };
  for (const order of orders) {
    const position = index.get(bucketOf(new Date(order.placedAt)).getTime());
    if (position === undefined) continue;
    trend.orders[position] += 1;
    if (isVoidOrder(order)) continue;
    add(trend.items, position, order.itemCount);
    if (order.currency !== currency) continue;
    const { cost } = costOf(order);
    add(trend.revenue, position, order.total);
    add(trend.exTax, position, order.total - order.taxTotal);
    add(trend.exTaxShipping, position, order.total - order.taxTotal - order.shippingTotal);
    add(trend.cost, position, cost);
    add(trend.margin, position, order.total - order.taxTotal - order.shippingTotal - cost);
  }
  return trend;
}

/** Totals of the revenue breakdown in `currency` (void orders left out), and how much of the cost is known. */
export function breakdownOf(orders: Order[], currency: string) {
  const result = { revenue: 0, taxes: 0, shipping: 0, cost: 0, items: 0, costedItems: 0 };
  for (const order of orders) {
    if (isVoidOrder(order) || order.currency !== currency) continue;
    const { cost, known } = costOf(order);
    result.revenue += order.total; result.taxes += order.taxTotal; result.shipping += order.shippingTotal;
    result.cost += cost; result.items += order.itemCount; result.costedItems += known;
  }
  return { ...result, exTax: result.revenue - result.taxes, exTaxShipping: result.revenue - result.taxes - result.shipping,
    margin: result.revenue - result.taxes - result.shipping - result.cost };
}

/** Order date and time in rows: "Dec 21, 14:05", with the year when it is not the current one. */
export const rowDate = (iso: string): string => {
  const date = new Date(iso);
  const day = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
  return `${day}, ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};

/** A count for readouts: grouped thousands, at most two decimals (quantities can be fractional). */
export const count = (value: number): string => value.toLocaleString('en-US', { maximumFractionDigits: 2 });
