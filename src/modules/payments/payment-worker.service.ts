import { Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import { OutboxService } from '../outbox/outbox.service.js';
import type { OutboxLease, OutboxOutcome } from '../outbox/outbox.service.js';
import { PaymentProviderRegistry, PaymentWorkerOptions } from './payment-provider.js';
import type { PaymentProviderResult } from './payment-provider.js';
import { PaymentWorkerStateService } from './payment-worker-state.service.js';

/** Run from a dedicated worker process after configuring an approved provider. */
@Injectable()
export class PaymentWorkerService {
  constructor(private readonly dataSource: DataSource, private readonly outbox: OutboxService,
    private readonly state: PaymentWorkerStateService, private readonly providers: PaymentProviderRegistry,
    private readonly options: PaymentWorkerOptions) {}

  async runBatch(owner: string, limit = 10): Promise<{ claimed: number; errors: number }> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new RangeError('Invalid payment batch size');
    if (!this.providers.configured) return { claimed: 0, errors: 0 };
    if (this.options.timeoutMs < 1 || this.options.leaseSeconds * 1000 <= this.options.timeoutMs + 5000 ||
      this.options.retrySeconds < 1 || this.options.maxReconcileAttempts < 1) throw new Error('Invalid payment worker options');
    let claimed = 0, errors = 0;
    for (let i=0; i<limit; i++) {
      const [lease] = await this.outbox.claim(owner,1,this.options.leaseSeconds,['payment.init','payment.reconcile']);
      if (!lease) break;
      claimed++;
      try { await this.process(lease); }
      catch { errors++; } // A failed transaction leaves the lease recoverable.
    }
    return { claimed, errors };
  }

  private async process(lease: OutboxLease): Promise<void> {
    const attemptId = lease.payload?.referenceId;
    if (lease.aggregate_type !== 'parent_order' || typeof attemptId !== 'string' || !isUUID(attemptId)) {
      await this.finish(lease,{ status: 'dead_letter', errorCategory: 'invalid_payment_event' });
      return;
    }
    const [attempt] = await this.dataSource.query(
      'SELECT provider FROM payment_attempts WHERE id=$1 AND parent_order_id=$2', [attemptId,lease.aggregate_id],
    ) as Array<{ provider: string }>;
    if (!attempt) {
      await this.finish(lease,{ status: 'dead_letter', errorCategory: 'payment_attempt_missing' });
      return;
    }
    const adapter = this.providers.get(attempt.provider);
    if (!adapter) {
      await this.defer(lease,'provider_unconfigured');
      return;
    }
    const start = await this.state.begin(lease,attemptId);
    if (start.action === 'done') return;
    const result = await this.callProvider((signal) => start.action === 'initiate'
      ? adapter.initiate(start.request,signal) : adapter.lookup(start.request,signal));
    try { await this.state.record(lease,attemptId,result); }
    catch (error) {
      const db = error as { code?: string; constraint?: string };
      if (db.code !== '23505' || db.constraint !== 'uq_payment_attempt_provider_transaction') throw error;
      await this.state.record(lease,attemptId,{ kind: 'unknown' });
    }
  }

  private async callProvider(call: (signal: AbortSignal) => Promise<PaymentProviderResult>): Promise<PaymentProviderResult> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<PaymentProviderResult>((resolve) => {
        timer = setTimeout(() => { controller.abort(); resolve({ kind: 'unknown' }); },this.options.timeoutMs);
      });
      const result = await Promise.race([call(controller.signal),timeout]);
      if (!result || !['unknown','pending','succeeded','failed'].includes(result.kind)) return { kind: 'unknown' };
      return result;
    } catch {
      return { kind: 'unknown' };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async defer(lease: OutboxLease, category: string) {
    const [time] = await this.dataSource.query(
      "SELECT clock_timestamp()+$1*interval '1 second' AS at", [this.options.retrySeconds],
    ) as Array<{ at: Date }>;
    await this.finish(lease,lease.attempts >= this.options.maxReconcileAttempts
      ? { status: 'dead_letter', errorCategory: category }
      : { status: 'retry', retryAt: time.at, errorCategory: category });
  }

  private async finish(lease: OutboxLease, outcome: OutboxOutcome) {
    await this.dataSource.transaction('READ COMMITTED', (m) => this.outbox.finish(m,lease,outcome));
  }
}
