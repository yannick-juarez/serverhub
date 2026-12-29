import Pill, { type PillTone as Tone } from '../../ui/Pill';
import type { OrderStatus, PaymentStatus } from '../../api/orders';
import { paymentLabels, statusLabels } from './labels';
import { productStatusLabels } from './products';

/** null: no ring (cancelled, refunded, failed). */
const statusBadge: Record<OrderStatus, { tone: Tone; progress: number | null }> = {
  pending: { tone: 'amber', progress: 0 },
  confirmed: { tone: 'sky', progress: 0.25 },
  processing: { tone: 'indigo', progress: 0.5 },
  shipped: { tone: 'violet', progress: 0.75 },
  delivered: { tone: 'emerald', progress: 1 },
  cancelled: { tone: 'gray', progress: null },
  returned: { tone: 'rose', progress: null },
};
const paymentBadge: Record<PaymentStatus, { tone: Tone; progress: number | null }> = {
  unpaid: { tone: 'amber', progress: 0 },
  authorized: { tone: 'sky', progress: 0.5 },
  partially_paid: { tone: 'orange', progress: 0.5 },
  paid: { tone: 'emerald', progress: 1 },
  partially_refunded: { tone: 'orange', progress: 0.5 },
  refunded: { tone: 'rose', progress: null },
  failed: { tone: 'rose', progress: null },
};

export function StatusPill({ status }: { status: OrderStatus }) {
  return <Pill {...statusBadge[status]} strike={status === 'cancelled'}>{statusLabels[status]}</Pill>;
}
export function PaymentPill({ status }: { status: PaymentStatus }) {
  return <Pill {...paymentBadge[status]}>{paymentLabels[status]}</Pill>;
}

const productTones: Record<string, Tone> = { active: 'emerald', draft: 'gray', archived: 'amber' };
/** A catalog product's status: active, draft or archived (other shop values in gray). */
export function ProductStatusPill({ status }: { status: string }) {
  return <Pill tone={productTones[status] ?? 'gray'}>{productStatusLabels[status] ?? status}</Pill>;
}
