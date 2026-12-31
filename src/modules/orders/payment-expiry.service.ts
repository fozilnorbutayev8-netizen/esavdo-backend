import { ConflictException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { InventoryReservationReader } from '../inventory/reservations/inventory-reservation.reader.js';
import { InventoryReservationService } from '../inventory/reservations/inventory-reservation.service.js';
import { OutboxService } from '../outbox/outbox.service.js';
import type { OutboxLease } from '../outbox/outbox.service.js';
import { OrderProjectionService } from './order-projection.service.js';

class StaleCandidate extends Error {
  constructor(readonly retry: boolean) { super('Expiry candidate changed'); }
}

/** Each candidate is rechecked under the same parent lock used by payment confirmation. */
@Injectable()
export class PaymentExpiryService {
  constructor(private readonly db: DataSource, private readonly reader: InventoryReservationReader,
    private readonly reservations: InventoryReservationService, private readonly projection: OrderProjectionService,
    private readonly outbox: OutboxService) {}

  async runBatch(owner: string, limit = 20): Promise<{ expired: number; errors: number }> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new RangeError('Invalid expiry batch size');
    let expired = 0, errors = 0;
    for (let i=0; i<limit; i++) {
      const [lease] = await this.outbox.claim(owner, 1, 60, ['order.payment_expiry']);
      if (!lease) break;
      if (lease.aggregate_type !== 'parent_order' || lease.payload?.referenceId !== lease.aggregate_id) {
        try {
          await this.db.transaction((m) => this.outbox.finish(m,lease,{ status: 'dead_letter', errorCategory: 'invalid_expiry_event' }));
        } catch { errors++; }
        continue;
      }
      try { if (await this.expire(lease.aggregate_id, lease)) expired++; } catch { errors++; }
    }
    const candidates = await this.db.transaction('READ COMMITTED', (m) => this.reader.expiredPaymentCandidates(m, limit));
    for (const id of candidates) {
      try { if (await this.expire(id)) expired++; } catch { errors++; }
    }
    return { expired, errors };
  }

  async expire(parentId: string, lease?: OutboxLease): Promise<boolean> {
    try {
      return await this.db.transaction('READ COMMITTED', async (m) => {
        const prepared = await this.reservations.prepare(m, { type: 'expire', parentOrderId: parentId,
          operationKey: 'payment-expire:' + parentId, correlationId: parentId });
        await m.query('SELECT id FROM checkout_claims WHERE parent_order_id=$1 FOR UPDATE', [parentId]);
        const [parent] = await m.query('SELECT order_status,payment_status,paid_at,payment_expires_at<=clock_timestamp() AS due ' +
          'FROM parent_orders WHERE id=$1 FOR UPDATE', [parentId]) as Array<{
            order_status: string; payment_status: string; paid_at: Date | null; due: boolean;
          }>;
        if (!parent) throw new StaleCandidate(false);
        const [time] = await m.query('SELECT payment_expires_at<=clock_timestamp() AS due FROM parent_orders WHERE id=$1',
          [parentId]) as Array<{ due: boolean }>;
        if (parent.order_status !== 'awaiting_payment' || parent.paid_at ||
          !['pending','processing','failed','reconciliation_required'].includes(parent.payment_status)) throw new StaleCandidate(false);
        if (!time.due) throw new StaleCandidate(true);
        const attempts = await m.query('SELECT id,status FROM payment_attempts WHERE parent_order_id=$1 ORDER BY id FOR UPDATE',
          [parentId]) as Array<{ id: string; status: string }>;
        if (!attempts.length) throw new ConflictException('Payment attempt missing');
        await m.query("UPDATE payment_attempts SET status='cancelled',result_category='not_started',resolved_at=clock_timestamp()," +
          "updated_at=clock_timestamp() WHERE parent_order_id=$1 AND status='created'", [parentId]);
        const uncertain = attempts.some((a) => ['processing','pending','unknown_reconciliation','succeeded'].includes(a.status));
        await m.query("UPDATE parent_orders SET order_status='cancelled',payment_status=$2,version=version+1,updated_at=clock_timestamp() WHERE id=$1",
          [parentId, uncertain ? 'reconciliation_required' : 'expired']);
        // Acquire the reservation domain locks in their canonical order before changing children.
        await this.reservations.applyPrepared(m,prepared);
        const children = await m.query('SELECT id,fulfillment_status FROM seller_orders WHERE parent_order_id=$1 ORDER BY id',
          [parentId]) as Array<{ id: string; fulfillment_status: string }>;
        if (!children.length || children.some((c) => c.fulfillment_status !== 'awaiting_payment')) {
          throw new ConflictException('Seller orders are not awaiting payment');
        }
        const ids = children.map((c) => c.id);
        await m.query('UPDATE order_items SET cancelled_quantity=cancelled_quantity+remaining_unshipped_quantity,' +
          'remaining_unshipped_quantity=0 WHERE seller_order_id=ANY($1::uuid[])', [ids]);
        await m.query("UPDATE seller_orders SET fulfillment_status='cancelled',cancellation_status='full'," +
          "cancelled_at=clock_timestamp(),action_reason='payment_expired',version=version+1,updated_at=clock_timestamp() " +
          'WHERE id=ANY($1::uuid[])', [ids]);
        await this.projection.recomputeParent(m,parentId);
        await m.query("UPDATE checkout_claims SET state='completed',completed_at=clock_timestamp(),updated_at=clock_timestamp() " +
          "WHERE parent_order_id=$1 AND state='processing'", [parentId]);
        await this.outbox.enqueue(m, { eventType: 'order.payment_expired', aggregateType: 'parent_order',
          aggregateId: parentId, aggregateVersion: 1, idempotencyKey: 'order:payment-expired:' + parentId,
          payload: { referenceId: parentId } });
        if (lease) await this.outbox.finish(m,lease,{ status: 'processed' });
        return true;
      });
    } catch (error) {
      if (!(error instanceof StaleCandidate)) throw error;
      if (lease) {
        await this.db.transaction('READ COMMITTED', async (m) => {
          if (error.retry) {
            const [t] = await m.query("SELECT clock_timestamp()+interval '30 seconds' AS at") as Array<{ at: Date }>;
            await this.outbox.finish(m,lease,{ status: 'retry', retryAt: t.at, errorCategory: 'not_due' });
          } else await this.outbox.finish(m,lease,{ status: 'processed' });
        });
      }
      return false;
    }
  }
}
