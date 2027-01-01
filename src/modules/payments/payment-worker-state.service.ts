import { ConflictException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { InventoryReservationService } from '../inventory/reservations/inventory-reservation.service.js';
import { OrderProjectionService } from '../orders/order-projection.service.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { enqueueNotification } from '../notifications/notification-events.js';
import type { OutboxLease, OutboxOutcome } from '../outbox/outbox.service.js';
import { PaymentWorkerOptions } from './payment-provider.js';
import type { PaymentProviderRequest, PaymentProviderResult } from './payment-provider.js';

type Parent = { id: string; order_status: string; payment_status: string; live: boolean };
type Attempt = { id: string; parent_order_id: string; provider: string; provider_idempotency_key: string;
  provider_transaction_id: string | null; amount: string; currency: string; status: string };
type Start = { action: 'initiate' | 'lookup'; request: PaymentProviderRequest } | { action: 'done' };
class RetryAsLate extends Error {}
class InvalidSuccess extends Error {}

@Injectable()
export class PaymentWorkerStateService {
  constructor(private readonly dataSource: DataSource, private readonly outbox: OutboxService,
    private readonly reservations: InventoryReservationService, private readonly projection: OrderProjectionService,
    private readonly options: PaymentWorkerOptions) {}

  async begin(lease: OutboxLease, attemptId: string): Promise<Start> {
    return this.dataSource.transaction('READ COMMITTED', async (m) => {
      const { parent, attempt } = await this.lockScope(m,lease.aggregate_id,attemptId);
      if (['succeeded','failed','cancelled'].includes(attempt.status)) {
        await this.outbox.finish(m,lease,{ status: 'processed' });
        return { action: 'done' };
      }
      if (attempt.status === 'created') {
        if (lease.event_type !== 'payment.init') {
          await this.outbox.finish(m,lease,{ status: 'dead_letter', errorCategory: 'invalid_reconcile_state' });
          return { action: 'done' };
        }
        if (!parent.live || parent.order_status !== 'awaiting_payment' || !['pending','processing'].includes(parent.payment_status)) {
          await m.query("UPDATE payment_attempts SET status='cancelled',result_category='not_started',resolved_at=clock_timestamp()," +
            'updated_at=clock_timestamp() WHERE id=$1', [attemptId]);
          await this.completeClaim(m,parent.id);
          if (!parent.live && parent.order_status === 'awaiting_payment') {
            await this.outbox.enqueue(m, { eventType: 'order.payment_expiry', aggregateType: 'parent_order',
              aggregateId: parent.id, aggregateVersion: 1, idempotencyKey: 'payment:expiry:' + parent.id,
              payload: { referenceId: parent.id } });
          }
          await this.outbox.finish(m,lease,{ status: 'processed' });
          return { action: 'done' };
        }
        await m.query("UPDATE payment_attempts SET status='processing',updated_at=clock_timestamp() WHERE id=$1", [attemptId]);
        await m.query("UPDATE parent_orders SET payment_status='processing',version=version+1,updated_at=clock_timestamp() WHERE id=$1", [parent.id]);
        return { action: 'initiate', request: this.request(attempt) };
      }
      // A crash may have happened after the provider accepted the charge.
      return { action: 'lookup', request: this.request(attempt) };
    });
  }

  async record(lease: OutboxLease, attemptId: string, result: PaymentProviderResult): Promise<void> {
    if (result.kind === 'succeeded') {
      try {
        await this.dataSource.transaction('READ COMMITTED', async (m) => {
          const prepared = await this.reservations.prepare(m, { type: 'confirm', parentOrderId: lease.aggregate_id,
            operationKey: 'payment-confirm:' + attemptId, correlationId: attemptId });
          const { parent, attempt } = await this.lockScope(m,lease.aggregate_id,attemptId);
          if (!this.matches(result,attempt)) throw new InvalidSuccess();
          if (!parent.live || parent.order_status !== 'awaiting_payment' ||
            !['pending','processing','reconciliation_required'].includes(parent.payment_status) ||
            !['processing','pending','unknown_reconciliation'].includes(attempt.status)) throw new RetryAsLate();
          const paid = await m.query(
            "WITH t AS MATERIALIZED (SELECT clock_timestamp() AS at), changed AS (" +
            "UPDATE parent_orders p SET payment_status='paid',paid_at=t.at,version=p.version+1,updated_at=t.at " +
            "FROM t WHERE p.id=$1 AND p.payment_expires_at>t.at RETURNING p.id) SELECT id FROM changed", [parent.id],
          ) as unknown[];
          if (!paid.length) throw new RetryAsLate();
          await this.writeAttempt(m,attempt,'succeeded','confirmed',result.transactionId);
          await enqueueNotification(this.outbox,m,'order_paid',parent.id,attemptId);
          await this.outbox.enqueue(m,{ eventType: 'fiscal.payment_recorded', aggregateType: 'parent_order',
            aggregateId: parent.id, aggregateVersion: 1, idempotencyKey: 'fiscal:payment:' + attemptId, payload: { referenceId: attemptId } });
          await this.projection.activateAfterFullPayment(m,parent.id);
          await this.reservations.applyPrepared(m,prepared);
          const allocations = await m.query('SELECT seller_order_id FROM payment_allocations WHERE payment_attempt_id=$1 ORDER BY seller_order_id',
            [attemptId]) as Array<{ seller_order_id: string }>;
          for (const allocation of allocations) await this.outbox.enqueue(m,{ eventType: 'seller.earning_required', aggregateType: 'parent_order',
            aggregateId: parent.id, aggregateVersion: 1, idempotencyKey: 'seller:earning:' + allocation.seller_order_id,
            payload: { referenceId: allocation.seller_order_id } });
          await this.completeClaim(m,parent.id);
          await this.outbox.finish(m,lease,{ status: 'processed' });
        });
        return;
      } catch (error) {
        if (error instanceof InvalidSuccess) {
          await this.record(lease,attemptId,{ kind: 'unknown' });
          return;
        }
        if (!(error instanceof RetryAsLate)) throw error;
      }
      await this.recordLateOrReplay(lease,attemptId,result);
      return;
    }
    await this.dataSource.transaction('READ COMMITTED', async (m) => {
      const { parent, attempt } = await this.lockScope(m,lease.aggregate_id,attemptId);
      if (['succeeded','failed','cancelled'].includes(attempt.status)) {
        await this.outbox.finish(m,lease,{ status: 'processed' });
        return;
      }
      const verified = result.kind !== 'unknown' && this.matches(result,attempt) ? result : { kind: 'unknown' as const };
      if (verified.kind === 'failed') {
        await this.writeAttempt(m,attempt,'failed','provider_failed',verified.transactionId);
        if (parent.order_status === 'awaiting_payment' && parent.payment_status !== 'paid') {
          await m.query("UPDATE parent_orders SET payment_status='failed',version=version+1,updated_at=clock_timestamp() WHERE id=$1", [parent.id]);
        }
        await this.completeClaim(m,parent.id);
        await this.outbox.finish(m,lease,{ status: 'processed' });
        return;
      }
      const pending = verified.kind === 'pending';
      await this.writeAttempt(m,attempt,pending ? 'pending' : 'unknown_reconciliation',
        pending ? 'provider_pending' : 'provider_unknown',pending ? verified.transactionId : null);
      if (parent.order_status === 'awaiting_payment' && parent.payment_status !== 'paid') {
        await m.query('UPDATE parent_orders SET payment_status=$2,version=version+1,updated_at=clock_timestamp() WHERE id=$1',
          [parent.id,pending ? 'processing' : 'reconciliation_required']);
      }
      if (pending) await this.completeClaim(m,parent.id);
      if (lease.event_type === 'payment.init') {
        await this.outbox.enqueue(m, { eventType: 'payment.reconcile', aggregateType: 'parent_order',
          aggregateId: parent.id, aggregateVersion: 1, idempotencyKey: 'payment:reconcile:' + attempt.id,
          payload: { referenceId: attempt.id } });
        await this.outbox.finish(m,lease,{ status: 'processed' });
      } else {
        let outcome: OutboxOutcome;
        if (lease.attempts >= this.options.maxReconcileAttempts) {
          await this.writeAttempt(m,attempt,'unknown_reconciliation','reconcile_exhausted',null);
          if (parent.order_status === 'awaiting_payment' && parent.payment_status !== 'paid') {
            await m.query("UPDATE parent_orders SET payment_status='reconciliation_required',version=version+1,updated_at=clock_timestamp() WHERE id=$1", [parent.id]);
          }
          outcome = { status: 'dead_letter', errorCategory: 'reconcile_exhausted' };
        } else {
          const [time] = await m.query("SELECT clock_timestamp()+$1*interval '1 second' AS at", [this.options.retrySeconds]) as Array<{ at: Date }>;
          outcome = { status: 'retry', retryAt: time.at, errorCategory: 'provider_unresolved' };
        }
        await this.outbox.finish(m,lease,outcome);
      }
    });
  }

  private async recordLateOrReplay(lease: OutboxLease, attemptId: string, result: Extract<PaymentProviderResult,{ kind: 'pending' | 'succeeded' | 'failed' }>) {
    await this.dataSource.transaction('READ COMMITTED', async (m) => {
      const { parent, attempt } = await this.lockScope(m,lease.aggregate_id,attemptId);
      if (attempt.status === 'succeeded') {
        await this.outbox.finish(m,lease,{ status: 'processed' });
        return;
      }
      if (!this.matches(result,attempt)) {
        // A mismatched success is never accepted as payment evidence.
        throw new ConflictException('Provider success does not match the payment attempt');
      }
      if (parent.live && parent.order_status === 'awaiting_payment' &&
        ['pending','processing','reconciliation_required'].includes(parent.payment_status) &&
        ['processing','pending','unknown_reconciliation'].includes(attempt.status)) {
        throw new ConflictException('Retry payment result under the current order state');
      }
      await this.writeAttempt(m,attempt,'succeeded','late_success',result.transactionId);
      await this.outbox.enqueue(m,{ eventType: 'fiscal.payment_recorded', aggregateType: 'parent_order',
        aggregateId: parent.id, aggregateVersion: 1, idempotencyKey: 'fiscal:payment:' + attemptId, payload: { referenceId: attemptId } });
      if (parent.payment_status !== 'paid') {
        await m.query("UPDATE parent_orders SET payment_status='reconciliation_required',version=version+1,updated_at=clock_timestamp() WHERE id=$1", [parent.id]);
      }
      if (!parent.live && parent.order_status === 'awaiting_payment') {
        await this.outbox.enqueue(m, { eventType: 'order.payment_expiry', aggregateType: 'parent_order',
          aggregateId: parent.id, aggregateVersion: 1, idempotencyKey: 'payment:expiry:' + parent.id,
          payload: { referenceId: parent.id } });
      }
      await this.outbox.enqueue(m, { eventType: 'payment.refund_required', aggregateType: 'parent_order',
        aggregateId: parent.id, aggregateVersion: 1, idempotencyKey: 'payment:refund-required:' + attempt.id,
        payload: { referenceId: attempt.id } });
      await this.completeClaim(m,parent.id);
      await this.outbox.finish(m,lease,{ status: 'processed' });
    });
  }

  private async lockScope(m: EntityManager, parentId: string, attemptId: string) {
    const claims = await m.query('SELECT id FROM checkout_claims WHERE parent_order_id=$1 FOR UPDATE', [parentId]) as unknown[];
    const [parent] = await m.query('SELECT id,order_status,payment_status,payment_expires_at>clock_timestamp() AS live ' +
      'FROM parent_orders WHERE id=$1 FOR UPDATE', [parentId]) as Parent[];
    const [attempt] = await m.query('SELECT * FROM payment_attempts WHERE id=$1 AND parent_order_id=$2 FOR UPDATE',
      [attemptId,parentId]) as Attempt[];
    if (!claims.length || !parent || !attempt) throw new ConflictException('Payment scope not found');
    // Read the clock after acquiring the parent lock, including time spent waiting.
    const [time] = await m.query('SELECT payment_expires_at>clock_timestamp() AS live FROM parent_orders WHERE id=$1', [parentId]) as Array<{ live: boolean }>;
    return { parent: { ...parent, live: time.live }, attempt };
  }

  private matches(result: Exclude<PaymentProviderResult,{ kind: 'unknown' }>, attempt: Attempt): boolean {
    return result.attemptId === attempt.id && result.amount === attempt.amount && result.currency === attempt.currency &&
      (result.transactionId === null || (typeof result.transactionId === 'string' && result.transactionId.trim().length > 0 && result.transactionId.length <= 160)) &&
      (result.kind === 'failed' || !!result.transactionId) &&
      (!attempt.provider_transaction_id || result.transactionId === attempt.provider_transaction_id);
  }

  private request(a: Attempt): PaymentProviderRequest {
    return { attemptId: a.id, parentOrderId: a.parent_order_id, idempotencyKey: a.provider_idempotency_key,
      amount: a.amount, currency: a.currency, providerTransactionId: a.provider_transaction_id };
  }

  private async writeAttempt(m: EntityManager, a: Attempt, status: string, category: string, transactionId: string | null) {
    await m.query('UPDATE payment_attempts SET status=$2::text,result_category=$3,provider_transaction_id=coalesce(provider_transaction_id,$4::text),' +
      "resolved_at=CASE WHEN $2::text IN ('succeeded','failed','cancelled') THEN clock_timestamp() ELSE NULL END," +
      'updated_at=clock_timestamp() WHERE id=$1', [a.id,status,category,transactionId]);
  }

  private async completeClaim(m: EntityManager, parentId: string) {
    await m.query("UPDATE checkout_claims SET state='completed',completed_at=clock_timestamp(),updated_at=clock_timestamp() " +
      "WHERE parent_order_id=$1 AND state='processing'", [parentId]);
  }
}
