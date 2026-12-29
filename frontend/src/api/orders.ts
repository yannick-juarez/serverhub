import { apiRequest } from './http';

export const ORDER_STATUSES = ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'returned'] as const;
export const PAYMENT_STATUSES = ['unpaid', 'authorized', 'partially_paid', 'paid', 'partially_refunded', 'refunded', 'failed'] as const;
export type OrderStatus = typeof ORDER_STATUSES[number];
export type PaymentStatus = typeof PAYMENT_STATUSES[number];

/** `image`: a product picture's URL, empty when unknown. */
/** `cost`: unit purchase price (from product sheets), null when unknown. */
export type OrderLineInput = { sku: string; name: string; quantity: number; unitPrice: number; total?: number; image?: string; cost?: number | null };
export type OrderLine = Required<OrderLineInput> & { id: string; position: number };
/** The first lines of an order, sent with list rows. */
export type LinePreview = { name: string; quantity: number; image: string };
export type OrderHistoryEntry = { id: string; at: string; author: string; kind: 'created' | 'status' | 'payment' | 'note' | 'edit' | 'sync'; message: string };

export interface OrderInput {
  reference: string;
  channel: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  currency: string;
  placedAt: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  customerCompany: string;
  shippingAddress: string;
  billingAddress: string;
  shippingTotal: number;
  taxTotal: number;
  discountTotal: number;
  /** Null: computed by the server. */
  subtotal: number | null;
  total: number | null;
  notes: string;
  /** As the shop names them ("PayPal", "Colissimo"); empty when unknown. */
  paymentMethod: string;
  shippingMethod: string;
  lines: OrderLineInput[];
}

export interface OrderSummary extends Omit<OrderInput, 'lines' | 'subtotal' | 'total'> {
  id: string;
  subtotal: number;
  total: number;
  lineCount: number;
  itemCount: number;
  externalStatus: string;
  source: 'manual' | 'graph';
  graphId: string | null;
  nodeId: string | null;
  externalKey: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** In lists: the first five lines. */
  preview?: LinePreview[];
}
/** `customerSince`: when the customer signed up at the shop (ISO, empty when unknown); live feeds only. */
export interface Order extends OrderSummary { lines: OrderLine[]; history: OrderHistoryEntry[]; customerSince?: string }

/** Lists match any of their values; empty lists do not filter. */
export type OrderFilters = { q?: string; status?: string[]; paymentStatus?: string[]; channel?: string[]; from?: string; to?: string; customer?: string; limit?: number; offset?: number };
export type OrderStats = {
  count: number;
  byStatus: Record<string, number>;
  byPayment: Record<string, number>;
  revenue: { currency: string; total: number; orders: number; average: number }[];
  byChannel: { channel: string; orders: number; total: number; currency: string }[];
  /** Days with orders: orders and total in the main currency, items in all. */
  daily: { day: string; orders: number; total: number; items: number }[];
  /** Articles ordered, void orders left out. */
  items: number;
  toShip: number;
  awaitingPayment: number;
};
export type Customer = {
  key: string; name: string; email: string; phone: string; company: string; orders: number;
  spent: { currency: string; total: number }[]; firstOrderAt: string; lastOrderAt: string; channels: string[]; lastAddress: string;
  contactId: string | null;
  /** When the customer signed up at the shop (ISO); live feeds that give it only. */
  since?: string;
};

/** Lists become repeated parameters, kept even when empty text ("no channel"). */
const search = (filters: Record<string, string | number | string[] | undefined>): string => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (Array.isArray(value)) value.forEach((item) => params.append(key, item));
    else if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
};
const orderPath = (id: string): string => `/orders/${encodeURIComponent(id)}`;

export const fetchOrders = (filters: OrderFilters = {}): Promise<{ orders: OrderSummary[]; total: number }> => apiRequest(`/orders${search(filters)}`);
export const fetchOrder = (id: string): Promise<Order> => apiRequest(orderPath(id));
export const fetchOrderStats = (filters: Pick<OrderFilters, 'from' | 'to' | 'channel'> = {}): Promise<OrderStats> => apiRequest(`/orders/stats${search(filters)}`);
export const fetchChannels = (): Promise<{ channel: string; count: number }[]> => apiRequest('/orders/channels');
export const fetchCustomers = (q = ''): Promise<Customer[]> => apiRequest(`/orders/customers${search({ q })}`);
export const customerToContact = (key: string): Promise<{ contactId: string }> => apiRequest('/orders/customers/contact', { method: 'POST', body: { key } });
export const createOrder = (body: OrderInput): Promise<Order> => apiRequest('/orders', { method: 'POST', body });
export const updateOrder = (id: string, body: OrderInput & { expectedUpdatedAt?: string }): Promise<Order> => apiRequest(orderPath(id), { method: 'PUT', body });
export const setOrderStatus = (id: string, body: { status?: OrderStatus; paymentStatus?: PaymentStatus; note?: string }): Promise<Order> =>
  apiRequest(`${orderPath(id)}/status`, { method: 'POST', body });
export const addOrderNote = (id: string, message: string): Promise<Order> => apiRequest(`${orderPath(id)}/notes`, { method: 'POST', body: { message } });
export const deleteOrder = (id: string): Promise<void> => apiRequest(orderPath(id), { method: 'DELETE' });
