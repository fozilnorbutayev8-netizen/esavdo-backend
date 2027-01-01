import type { EntityManager } from 'typeorm';
import type { OutboxService } from '../outbox/outbox.service.js';

export const NOTIFICATION_EVENTS = [
  'order_paid','seller_accepted','seller_cancelled','shipment_delivered','order_completed',
  'return_requested','refund_succeeded','payout_succeeded','payout_failed','payout_cancelled',
] as const;
export type NotificationEvent = typeof NOTIFICATION_EVENTS[number];

/** Enqueue in the same transaction as the business transition. */
export async function enqueueNotification(outbox: OutboxService, m: EntityManager, event: NotificationEvent, aggregate: string, reference: string) {
  const payout=event.startsWith('payout_');
  await outbox.enqueue(m,{ eventType: 'notification.' + event, aggregateType: payout ? 'seller_payout' : 'parent_order',
    aggregateId: aggregate, aggregateVersion: 1, idempotencyKey: 'notification:' + event + ':' + reference,
    payload: { referenceId: reference } });
}
