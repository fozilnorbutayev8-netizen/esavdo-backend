import { ConflictException, Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { OutboxService } from '../outbox/outbox.service.js';
import { enqueueNotification } from '../notifications/notification-events.js';
import type { OutboxLease } from '../outbox/outbox.service.js';
import { finishUpheldInspection } from '../orders/return-resolution.js';

export type RefundRequest = {
  refundId: string; attemptId: string; paymentTransactionId: string; idempotencyKey: string;
  amount: string; currency: string;
};
export type RefundResult = { kind: 'unknown' } | {
  kind: 'pending' | 'succeeded' | 'failed'; refundId: string; amount: string; currency: string;
  paymentTransactionId: string; providerRefundId: string | null;
};

/** Adapters authenticate responses and support idempotent partial refunds and read-only lookup. */
export interface RefundProviderAdapter {
  initiate(request: RefundRequest, signal: AbortSignal): Promise<RefundResult>;
  lookup(request: RefundRequest, signal: AbortSignal): Promise<RefundResult>;
}

@Injectable()
export abstract class RefundProviderRegistry {
  abstract get(provider: string): RefundProviderAdapter | undefined;
  abstract get configured(): boolean;
}

@Injectable()
export class UnconfiguredRefundProviderRegistry extends RefundProviderRegistry {
  get(_provider: string): RefundProviderAdapter | undefined { return undefined; }
  get configured() { return false; }
}

type Allocation = { seller_order_id: string; seller_profile_id: string; total_amount: string; currency: string;
  items_amount: string; snapshot_items: string; item_count: string };
type RefundRow = {
  return_request_id: string | null;
  reason: string;
  id: string; parent_order_id: string; amount: string; currency: string; payment_attempt_id: string;
  attempt_id: string; provider: string; provider_idempotency_key: string; provider_refund_id: string | null;
  attempt_status: string; provider_transaction_id: string | null; status: string;
};

/** Handles full late captures and full seller-order cancellations. */
@Injectable()
export class LateRefundService {
  constructor(private readonly db: DataSource, private readonly outbox: OutboxService,
    private readonly providers: RefundProviderRegistry) {}

  async runBatch(owner: string, limit = 10): Promise<{ claimed: number; errors: number }> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new RangeError('Invalid refund batch size');
    let claimed = 0, errors = 0;
    for (let i=0; i<limit; i++) {
      const types = this.providers.configured
        ? ['payment.refund_required','seller.refund_required','refund.execute'] : ['payment.refund_required','seller.refund_required'];
      const [lease] = await this.outbox.claim(owner,1,60,types);
      if (!lease) break;
      claimed++;
      try {
        if (lease.event_type === 'payment.refund_required') await this.create(lease);
        else if (lease.event_type === 'seller.refund_required') await this.createSeller(lease);
        else await this.execute(lease);
      } catch { errors++; }
    }
    return { claimed, errors };
  }

  private async create(lease: OutboxLease) {
    const paymentId = lease.payload?.referenceId;
    if (lease.aggregate_type !== 'parent_order' || !paymentId || !isUUID(paymentId)) {
      await this.db.transaction((m) => this.outbox.finish(m,lease,{ status: 'dead_letter', errorCategory: 'invalid_refund_event' }));
      return;
    }
    await this.db.transaction('READ COMMITTED', async (m) => {
      const [parent] = await m.query('SELECT id,order_status,payment_status FROM parent_orders WHERE id=$1 FOR UPDATE',
        [lease.aggregate_id]) as Array<{ id: string; order_status: string; payment_status: string }>;
      const [payment] = await m.query('SELECT id,provider,amount,currency,status,result_category,provider_transaction_id ' +
        'FROM payment_attempts WHERE id=$1 AND parent_order_id=$2 FOR UPDATE', [paymentId,lease.aggregate_id]) as Array<{
          id: string; provider: string; amount: string; currency: string; status: string;
          result_category: string; provider_transaction_id: string | null;
        }>;
      if (!parent || !payment || payment.status !== 'succeeded' || payment.result_category !== 'late_success' ||
        !payment.provider_transaction_id || !['reconciliation_required','refunded'].includes(parent.payment_status)) {
        throw new ConflictException('Late captured payment evidence is required');
      }
      // Expiry and refund events can be claimed in either order. Finish cancellation first.
      if (parent.order_status === 'awaiting_payment') {
        const [time] = await m.query("SELECT clock_timestamp()+interval '30 seconds' AS at") as Array<{ at: Date }>;
        await this.outbox.finish(m,lease,{ status: 'retry', retryAt: time.at, errorCategory: 'awaiting_expiry' });
        return;
      }
      if (parent.order_status !== 'cancelled') throw new ConflictException('Late payment order is not cancelled');
      const allocations = await m.query(`SELECT a.seller_order_id,a.seller_profile_id,a.total_amount,a.currency,a.items_amount,
        (SELECT coalesce(sum(i.net_line_amount),0) FROM order_items i WHERE i.seller_order_id=a.seller_order_id) AS snapshot_items,
        (SELECT count(*) FROM order_items i WHERE i.seller_order_id=a.seller_order_id) AS item_count
        FROM payment_allocations a WHERE a.payment_attempt_id=$1 ORDER BY a.seller_order_id`, [paymentId]) as Allocation[];
      if (!allocations.length || allocations.some((a) => a.item_count === '0' || a.items_amount !== a.snapshot_items) ||
        allocations.reduce((sum,a) => sum + BigInt(a.total_amount),0n) !== BigInt(payment.amount)) {
        throw new ConflictException('Payment allocations do not match capture');
      }
      for (const a of allocations) {
        if (BigInt(a.total_amount) === 0n) continue;
        await this.queueAllocation(m,parent.id,paymentId,payment.provider,a,'late_payment');
      }
      if (BigInt(payment.amount) === 0n) {
        await m.query("UPDATE parent_orders SET payment_status='refunded',version=version+1,updated_at=clock_timestamp() WHERE id=$1", [parent.id]);
      }
      await this.outbox.finish(m,lease,{ status: 'processed' });
    });
  }

  private async createSeller(lease: OutboxLease) {
    const sellerId = lease.payload?.referenceId;
    if (lease.aggregate_type !== 'parent_order' || !sellerId || !isUUID(sellerId)) {
      await this.db.transaction((m) => this.outbox.finish(m,lease,{ status: 'dead_letter', errorCategory: 'invalid_refund_event' }));
      return;
    }
    await this.db.transaction('READ COMMITTED', async (m) => {
      const [parent] = await m.query('SELECT payment_status,paid_at FROM parent_orders WHERE id=$1 FOR UPDATE',
        [lease.aggregate_id]) as Array<{ payment_status: string; paid_at: Date | null }>;
      const [seller] = await m.query('SELECT fulfillment_status,rejected_at,action_reason FROM seller_orders ' +
        'WHERE id=$1 AND parent_order_id=$2 FOR UPDATE', [sellerId,lease.aggregate_id]) as Array<{
          fulfillment_status: string; rejected_at: Date | null; action_reason: string | null;
        }>;
      if (!parent?.paid_at || !['paid','partially_refunded','refunded'].includes(parent.payment_status) ||
        seller?.fulfillment_status !== 'cancelled' || (!seller.rejected_at && seller.action_reason !== 'seller_timeout')) {
        throw new ConflictException('Cancelled paid seller order is required');
      }
      const [a] = await m.query(`SELECT a.seller_order_id,a.seller_profile_id,a.total_amount,a.currency,a.items_amount,
        p.id AS payment_id,p.provider,
        (SELECT coalesce(sum(i.net_line_amount),0) FROM order_items i WHERE i.seller_order_id=a.seller_order_id) AS snapshot_items,
        (SELECT count(*) FROM order_items i WHERE i.seller_order_id=a.seller_order_id) AS item_count
        FROM payment_allocations a JOIN payment_attempts p ON p.id=a.payment_attempt_id
        WHERE a.parent_order_id=$1 AND a.seller_order_id=$2 AND p.status='succeeded' AND p.result_category='confirmed'
        FOR UPDATE OF p`, [lease.aggregate_id,sellerId]) as Array<Allocation & { payment_id: string; provider: string }>;
      if (!a || a.item_count === '0' || a.items_amount !== a.snapshot_items) throw new ConflictException('Seller allocation mismatch');
      if (BigInt(a.total_amount) > 0n) {
        await this.queueAllocation(m,lease.aggregate_id,a.payment_id,a.provider,a,seller.rejected_at ? 'seller_rejected' : 'seller_timeout');
      }
      await this.outbox.finish(m,lease,{ status: 'processed' });
    });
  }

  private async queueAllocation(m: EntityManager, parentId: string, paymentId: string, provider: string,
    a: Allocation, reason: 'late_payment' | 'seller_rejected' | 'seller_timeout') {
        const key = reason + ':' + paymentId + ':' + a.seller_order_id;
        const [refund] = await m.query(`INSERT INTO refunds
          (parent_order_id,seller_order_id,seller_profile_id,payment_attempt_id,currency,amount,idempotency_key,reason)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (payment_attempt_id,seller_order_id) WHERE return_request_id IS NULL
          DO NOTHING RETURNING id`, [parentId,a.seller_order_id,a.seller_profile_id,paymentId,a.currency,a.total_amount,key,reason]
        ) as Array<{ id: string }>;
        if (!refund) return;
        await m.query(`INSERT INTO refund_items (refund_id,seller_order_id,order_item_id,product_id,variant_id,quantity,amount)
          SELECT $1,seller_order_id,id,product_id,variant_id,quantity,net_line_amount FROM order_items
          WHERE seller_order_id=$2`, [refund.id,a.seller_order_id]);
        await m.query('INSERT INTO refund_attempts (refund_id,payment_attempt_id,provider,provider_idempotency_key) VALUES ($1,$2,$3,$4)',
          [refund.id,paymentId,provider,'refund:' + refund.id]);
        await this.outbox.enqueue(m,{ eventType: 'refund.execute', aggregateType: 'parent_order', aggregateId: parentId,
          aggregateVersion: 1, idempotencyKey: 'refund:execute:' + refund.id, payload: { referenceId: refund.id } });
  }

  private async execute(lease: OutboxLease) {
    const id = lease.payload?.referenceId;
    if (lease.aggregate_type !== 'parent_order' || !id || !isUUID(id)) {
      await this.db.transaction((m) => this.outbox.finish(m,lease,{ status: 'dead_letter', errorCategory: 'invalid_refund_event' }));
      return;
    }
    const start = await this.db.transaction('READ COMMITTED', async (m) => {
      const row = await this.lock(m,lease.aggregate_id,id);
      if (row.attempt_status === 'succeeded' || row.attempt_status === 'failed') {
        await this.outbox.finish(m,lease,{ status: 'processed' });
        return null;
      }
      const adapter = this.providers.get(row.provider);
      if (!row.provider_transaction_id) {
        await this.outbox.finish(m,lease,{ status: 'dead_letter', errorCategory: 'refund_source_missing' });
        return null;
      }
      if (!adapter) {
        if (lease.attempts >= 20) {
          await this.outbox.finish(m,lease,{ status: 'dead_letter', errorCategory: 'refund_provider_unconfigured' });
        } else {
          const [time] = await m.query("SELECT clock_timestamp()+interval '30 seconds' AS at") as Array<{ at: Date }>;
          await this.outbox.finish(m,lease,{ status: 'retry', retryAt: time.at, errorCategory: 'refund_provider_unconfigured' });
        }
        return null;
      }
      const initiate = row.attempt_status === 'created';
      if (initiate) {
        await m.query("UPDATE refund_attempts SET status='processing',updated_at=clock_timestamp() WHERE id=$1", [row.attempt_id]);
        await m.query("UPDATE refunds SET status='processing',updated_at=clock_timestamp() WHERE id=$1", [row.id]);
      }
      return { adapter, initiate, request: {
        refundId: row.id, attemptId: row.attempt_id, paymentTransactionId: row.provider_transaction_id,
        idempotencyKey: row.provider_idempotency_key, amount: row.amount, currency: row.currency,
      } satisfies RefundRequest };
    });
    if (!start) return;
    const result = await this.call((signal) => start.initiate
      ? start.adapter.initiate(start.request,signal) : start.adapter.lookup(start.request,signal));
    await this.db.transaction('READ COMMITTED', async (m) => {
      const row = await this.lock(m,lease.aggregate_id,id);
      if (row.attempt_status === 'succeeded' || row.attempt_status === 'failed') {
        await this.outbox.finish(m,lease,{ status: 'processed' });
        return;
      }
      const valid = result.kind !== 'unknown' && result.refundId === row.id && result.amount === row.amount &&
        result.currency === row.currency && result.paymentTransactionId === row.provider_transaction_id &&
        (result.providerRefundId === null || (typeof result.providerRefundId === 'string' &&
          !!result.providerRefundId.trim() && result.providerRefundId.length <= 160)) &&
        (result.kind === 'failed' || !!result.providerRefundId) &&
        (!row.provider_refund_id || row.provider_refund_id === result.providerRefundId);
      const verified = valid ? result : { kind: 'unknown' as const };
      if (verified.kind === 'succeeded') {
        await m.query("UPDATE refund_attempts SET status='succeeded',provider_refund_id=$2,updated_at=clock_timestamp() WHERE id=$1",
          [row.attempt_id,verified.providerRefundId]);
        await m.query("UPDATE refunds SET status='succeeded',updated_at=clock_timestamp() WHERE id=$1", [row.id]);
        await enqueueNotification(this.outbox,m,'refund_succeeded',row.parent_order_id,row.id);
        await this.outbox.enqueue(m,{ eventType: 'fiscal.refund_recorded', aggregateType: 'parent_order',
          aggregateId: row.parent_order_id, aggregateVersion: 1, idempotencyKey: 'fiscal:refund:' + row.id, payload: { referenceId: row.id } });
        if (['seller_rejected','seller_timeout','return'].includes(row.reason)) {
          await this.outbox.enqueue(m,{ eventType: 'seller.ledger_refund_required', aggregateType: 'parent_order', aggregateId: row.parent_order_id,
            aggregateVersion: 1, idempotencyKey: 'seller:ledger-refund:' + row.id, payload: { referenceId: row.id } });
        }
        if (row.return_request_id) {
          await m.query("UPDATE return_requests SET status='resolved' WHERE id=$1 AND status='refund_pending'", [row.return_request_id]);
          await m.query("INSERT INTO return_refund_events (return_request_id,action) VALUES ($1,'succeeded') ON CONFLICT DO NOTHING", [row.return_request_id]);
          await finishUpheldInspection(m,row.return_request_id);
          await this.outbox.enqueue(m,{ eventType: 'return.refund_succeeded', aggregateType: 'parent_order', aggregateId: row.parent_order_id,
            aggregateVersion: 1, idempotencyKey: 'return:refund-succeeded:' + row.return_request_id, payload: { referenceId: row.return_request_id } });
        }
        const [totals] = await m.query(`SELECT p.amount,coalesce(sum(r.amount) FILTER (WHERE r.status='succeeded'),0) AS refunded
          FROM payment_attempts p LEFT JOIN refunds r ON r.payment_attempt_id=p.id WHERE p.id=$1 GROUP BY p.id`,
        [row.payment_attempt_id]) as Array<{ amount: string; refunded: string }>;
        if (BigInt(totals.refunded) > BigInt(totals.amount)) throw new ConflictException('Refund exceeds capture');
        if (totals.refunded === totals.amount) {
          await m.query("UPDATE parent_orders SET payment_status='refunded',version=version+1,updated_at=clock_timestamp() " +
            "WHERE id=$1 AND payment_status IN ('paid','partially_refunded','reconciliation_required')", [row.parent_order_id]);
        } else {
          await m.query("UPDATE parent_orders SET payment_status='partially_refunded',version=version+1,updated_at=clock_timestamp() " +
            "WHERE id=$1 AND payment_status='paid'", [row.parent_order_id]);
        }
        await this.outbox.finish(m,lease,{ status: 'processed' });
      } else if (verified.kind === 'failed') {
        await m.query("UPDATE refund_attempts SET status='failed',provider_refund_id=coalesce(provider_refund_id,$2)," +
          'updated_at=clock_timestamp() WHERE id=$1', [row.attempt_id,verified.providerRefundId]);
        await m.query("UPDATE refunds SET status='reconciliation_required',updated_at=clock_timestamp() WHERE id=$1", [row.id]);
        await this.outbox.finish(m,lease,{ status: 'dead_letter', errorCategory: 'refund_failed' });
      } else {
        await m.query("UPDATE refund_attempts SET status='unknown_reconciliation',provider_refund_id=coalesce(provider_refund_id,$2)," +
          'updated_at=clock_timestamp() WHERE id=$1', [row.attempt_id,verified.kind === 'pending' ? verified.providerRefundId : null]);
        await m.query("UPDATE refunds SET status='reconciliation_required',updated_at=clock_timestamp() WHERE id=$1", [row.id]);
        if (lease.attempts >= 20) await this.outbox.finish(m,lease,{ status: 'dead_letter', errorCategory: 'refund_unresolved' });
        else {
          const [time] = await m.query("SELECT clock_timestamp()+interval '30 seconds' AS at") as Array<{ at: Date }>;
          await this.outbox.finish(m,lease,{ status: 'retry', retryAt: time.at, errorCategory: 'refund_unresolved' });
        }
      }
    });
  }

  private async lock(m: EntityManager, parentId: string, refundId: string): Promise<RefundRow> {
    await m.query('SELECT id FROM parent_orders WHERE id=$1 FOR UPDATE', [parentId]);
    const [row] = await m.query(`SELECT r.*,a.id AS attempt_id,a.provider,a.provider_idempotency_key,a.provider_refund_id,
      a.status AS attempt_status,p.provider_transaction_id FROM refunds r JOIN refund_attempts a ON a.refund_id=r.id
      JOIN payment_attempts p ON p.id=r.payment_attempt_id WHERE r.id=$1 AND r.parent_order_id=$2 FOR UPDATE OF r,a`,
      [refundId,parentId]) as RefundRow[];
    if (!row) throw new ConflictException('Refund not found');
    return row;
  }

  private async call(fn: (signal: AbortSignal) => Promise<RefundResult>): Promise<RefundResult> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<RefundResult>((resolve) => {
        timer = setTimeout(() => { controller.abort(); resolve({ kind: 'unknown' }); },15000);
      });
      const result = await Promise.race([fn(controller.signal),timeout]);
      return result && ['unknown','pending','succeeded','failed'].includes(result.kind) ? result : { kind: 'unknown' };
    } catch { return { kind: 'unknown' }; }
    finally { if (timer) clearTimeout(timer); }
  }
}
