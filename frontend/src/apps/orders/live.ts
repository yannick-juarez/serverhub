import type { Customer, Order, OrderFilters, OrderStats } from '../../api/orders';

/**
 * A live order feed (a graph's Orders output) is read whole from the source: the list, the filters, the figures and
 * the customers are computed here, the way the server does for stored orders.
 */
const round = (value: number): number => Math.round(value * 100) / 100;
export const isVoidOrder = (order: Pick<Order, 'status' | 'paymentStatus'>): boolean =>
  order.status === 'cancelled' || order.status === 'returned' || order.paymentStatus === 'refunded' || order.paymentStatus === 'failed';
export const customerKey = (order: Pick<Order, 'customerEmail' | 'customerName'>) => order.customerEmail.trim().toLowerCase() || order.customerName.trim().toLowerCase();

const outside = (list: string[] | undefined, value: string): boolean => !!list?.length && !list.includes(value);

export function filterOrders(orders: Order[], filters: OrderFilters): Order[] {
  const needle = filters.q?.trim().toLowerCase() ?? '';
  const customer = filters.customer?.trim().toLowerCase();
  return orders.filter((order) => {
    if (outside(filters.status, order.status)) return false;
    if (outside(filters.paymentStatus, order.paymentStatus)) return false;
    if (outside(filters.channel, order.channel)) return false;
    if (filters.from && order.placedAt < filters.from) return false;
    if (filters.to && order.placedAt > filters.to) return false;
    if (customer && customerKey(order) !== customer) return false;
    if (!needle) return true;
    return [order.reference, order.customerName, order.customerEmail, order.customerCompany, order.customerPhone, order.notes].some((value) => value.toLowerCase().includes(needle))
      || order.lines.some((line) => line.name.toLowerCase().includes(needle) || line.sku.toLowerCase().includes(needle));
  });
}

export function statsOf(orders: Order[]): OrderStats {
  const byStatus: Record<string, number> = {};
  const byPayment: Record<string, number> = {};
  const revenue = new Map<string, { total: number; orders: number }>();
  for (const order of orders) {
    byStatus[order.status] = (byStatus[order.status] ?? 0) + 1;
    byPayment[order.paymentStatus] = (byPayment[order.paymentStatus] ?? 0) + 1;
    if (isVoidOrder(order)) continue;
    const entry = revenue.get(order.currency) ?? { total: 0, orders: 0 };
    entry.total += order.total; entry.orders++;
    revenue.set(order.currency, entry);
  }
  const currencies = [...revenue.entries()].map(([currency, value]) => ({ currency, total: round(value.total), orders: value.orders, average: value.orders ? round(value.total / value.orders) : 0 }))
    .sort((a, b) => b.orders - a.orders || a.currency.localeCompare(b.currency));
  const main = currencies[0]?.currency ?? 'EUR';
  const channels = new Map<string, { orders: number; total: number }>();
  const days = new Map<string, { orders: number; total: number; items: number }>();
  let items = 0;
  for (const order of orders) {
    if (isVoidOrder(order)) continue;
    items += order.itemCount;
    const day = order.placedAt.slice(0, 10);
    const daily = days.get(day) ?? { orders: 0, total: 0, items: 0 };
    daily.items += order.itemCount;
    days.set(day, daily);
    if (order.currency !== main) continue;
    const channel = channels.get(order.channel) ?? { orders: 0, total: 0 };
    channel.orders++; channel.total += order.total;
    channels.set(order.channel, channel);
    daily.orders++; daily.total += order.total;
  }
  return {
    count: orders.length, byStatus, byPayment, revenue: currencies,
    byChannel: [...channels.entries()].map(([channel, value]) => ({ channel, orders: value.orders, total: round(value.total), currency: main })).sort((a, b) => b.total - a.total),
    daily: [...days.entries()].map(([day, value]) => ({ day, orders: value.orders, total: round(value.total), items: round(value.items) })).sort((a, b) => a.day.localeCompare(b.day)),
    items: round(items),
    toShip: orders.filter((order) => (order.status === 'confirmed' || order.status === 'processing') && !isVoidOrder(order)).length,
    awaitingPayment: orders.filter((order) => (order.paymentStatus === 'unpaid' || order.paymentStatus === 'partially_paid') && order.status !== 'cancelled').length,
  };
}

export function channelsOf(orders: Order[]): { channel: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const order of orders) counts.set(order.channel, (counts.get(order.channel) ?? 0) + 1);
  return [...counts.entries()].map(([channel, count]) => ({ channel, count })).sort((a, b) => b.count - a.count);
}

export function customersOf(orders: Order[]): Customer[] {
  const customers = new Map<string, Customer & { spentMap: Map<string, number> }>();
  for (const order of [...orders].sort((a, b) => a.placedAt.localeCompare(b.placedAt))) {
    const key = customerKey(order);
    if (!key) continue;
    const customer = customers.get(key) ?? { key, name: '', email: '', phone: '', company: '', orders: 0, spent: [], firstOrderAt: order.placedAt, lastOrderAt: order.placedAt,
      channels: [] as string[], lastAddress: '', contactId: null, spentMap: new Map<string, number>() };
    customer.name = order.customerName || customer.name;
    customer.email = order.customerEmail || customer.email;
    customer.phone = order.customerPhone || customer.phone;
    customer.company = order.customerCompany || customer.company;
    customer.lastAddress = order.shippingAddress || customer.lastAddress;
    if (order.customerSince && (!customer.since || order.customerSince < customer.since)) customer.since = order.customerSince;
    customer.orders++;
    customer.lastOrderAt = order.placedAt;
    if (order.channel && !customer.channels.includes(order.channel)) customer.channels.push(order.channel);
    if (!isVoidOrder(order)) customer.spentMap.set(order.currency, (customer.spentMap.get(order.currency) ?? 0) + order.total);
    customers.set(key, customer);
  }
  return [...customers.values()]
    .map(({ spentMap, ...customer }) => ({ ...customer, spent: [...spentMap.entries()].map(([currency, total]) => ({ currency, total: round(total) })) }))
    .sort((a, b) => b.lastOrderAt.localeCompare(a.lastOrderAt));
}

export function searchCustomers(customers: Customer[], q = ''): Customer[] {
  const needle = q.trim().toLowerCase();
  return needle ? customers.filter((customer) => [customer.name, customer.email, customer.phone, customer.company].some((value) => value.toLowerCase().includes(needle))) : customers;
}

/** Every order of a customer (by `customerKey`), newest first. */
export const ordersOfCustomer = (orders: Order[], key: string): Order[] =>
  orders.filter((order) => customerKey(order) === key).sort((a, b) => b.placedAt.localeCompare(a.placedAt));

export type CustomerSort = { key: 'name' | 'contact' | 'since' | 'orders' | 'spent' | 'lastOrder' | 'channels'; dir: 'asc' | 'desc' };
/** Customers sorted by a column; unknown values (no signup date, nothing spent) last whatever the direction. */
export function sortCustomers(customers: Customer[], sort: CustomerSort, currency: string): Customer[] {
  const spent = (customer: Customer) => customer.spent.find((entry) => entry.currency === currency)?.total ?? customer.spent[0]?.total ?? null;
  const value = (customer: Customer): string | number | null => {
    switch (sort.key) {
      case 'name': return (customer.name || customer.email).toLowerCase() || null;
      case 'contact': return customer.email.toLowerCase() || null;
      case 'since': return customer.since || null;
      case 'orders': return customer.orders;
      case 'spent': return spent(customer);
      case 'lastOrder': return customer.lastOrderAt;
      case 'channels': return customer.channels.join(', ').toLowerCase() || null;
    }
  };
  const sign = sort.dir === 'asc' ? 1 : -1;
  return [...customers].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return order * sign || b.lastOrderAt.localeCompare(a.lastOrderAt);
  });
}

/** Customers seen in a period (an order in `scoped`), and those of them whose first order ever falls in it. */
export type CustomerSegment = 'new' | 'repeat';
export function customerSegments(customers: Customer[], scoped: Order[], from?: string): { active: Set<string>; fresh: Set<string> } {
  const active = new Set(scoped.map(customerKey).filter(Boolean));
  const fresh = new Set(customers.filter((customer) => active.has(customer.key) && (!from || customer.firstOrderAt >= from)).map((customer) => customer.key));
  return { active, fresh };
}
export const inSegment = (customer: Customer, segment: CustomerSegment | null, fresh: Set<string>): boolean =>
  !segment || (segment === 'new' ? fresh.has(customer.key) : customer.orders > 1);
