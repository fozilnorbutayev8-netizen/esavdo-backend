import { ConflictException, Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import { OutboxService } from '../outbox/outbox.service.js';
import type { OutboxLease } from '../outbox/outbox.service.js';
import { finishUpheldInspection } from '../orders/return-resolution.js';

export type ReturnRefundLine = { orderItemId: string; quantity: number; orderedQuantity: number; netAmount: string;
  priorQuantity: number; priorAmount: string };
export type ReturnRefundInput = { reason: string; lines: ReturnRefundLine[]; deliveryAmount: string; taxAmount: string | null;
  priorNonItemAmount: string };
export type ReturnRefundQuote = { version: string; items: Array<{ orderItemId: string; amount: string }>;
  deliveryAmount: string; taxAmount: string };

/** Approved policy owns partial-unit rounding, delivery responsibility and tax allocation. */
export abstract class ReturnRefundPolicy {
  abstract get configured(): boolean;
  abstract calculate(input: ReturnRefundInput): ReturnRefundQuote;
}

@Injectable()
export class UnconfiguredReturnRefundPolicy extends ReturnRefundPolicy {
  get configured() { return false; }
  calculate(): never { throw new Error('Return refund policy is unconfigured'); }
}

type Scope = { parent_order_id: string; seller_order_id: string; seller_profile_id: string; reason: string; status: string };
type LineRow = { order_item_id: string; quantity: number; ordered: number; net: string; prior_quantity: string; prior_amount: string };

/** Converts inspected accepted quantities into a reserved logical refund. */
@Injectable()
export class ReturnRefundService {
  constructor(private readonly db: DataSource, private readonly outbox: OutboxService, private readonly policy: ReturnRefundPolicy) {}

  async runBatch(owner: string, limit = 10): Promise<{ claimed: number; errors: number }> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new RangeError('Invalid return refund batch size');
    if (!this.policy.configured) return { claimed: 0, errors: 0 };
    let claimed = 0, errors = 0;
    for (let n=0; n<limit; n++) {
      const [lease] = await this.outbox.claim(owner,1,60,['return.refund_required']);
      if (!lease) break;
      claimed++;
      try { await this.process(lease); } catch {
        errors++;
        try {
          await this.db.transaction('READ COMMITTED',async (m) => {
            const [time] = await m.query("SELECT clock_timestamp()+interval '30 seconds' AS at") as Array<{ at: Date }>;
            await this.outbox.finish(m,lease,lease.attempts >= 20
              ? { status: 'dead_letter', errorCategory: 'return_refund_review' }
              : { status: 'retry', retryAt: time.at, errorCategory: 'return_refund_review' });
          });
        } catch { /* Another worker may have reclaimed the lease. */ }
      }
    }
    return { claimed, errors };
  }

  private async process(lease: OutboxLease) {
    const id = lease.payload?.referenceId;
    if (lease.aggregate_type !== 'parent_order' || !id || !isUUID(id)) {
      await this.db.transaction('READ COMMITTED',(m) => this.outbox.finish(m,lease,{ status: 'dead_letter', errorCategory: 'invalid_return_refund_event' }));
      return;
    }
    await this.db.transaction('READ COMMITTED', async (m) => {
      const [parent] = await m.query('SELECT payment_status,paid_at FROM parent_orders WHERE id=$1 FOR UPDATE', [lease.aggregate_id]) as Array<{ payment_status: string; paid_at: Date | null }>;
      if (!parent?.paid_at || !['paid','partially_refunded','refunded'].includes(parent.payment_status)) throw new ConflictException('Paid order required');
      const payments = await m.query(`SELECT id,provider,amount,currency FROM payment_attempts WHERE parent_order_id=$1
        AND status='succeeded' AND result_category='confirmed' ORDER BY id FOR UPDATE`, [lease.aggregate_id]) as Array<{ id: string; provider: string; amount: string; currency: string }>;
      if (payments.length !== 1) throw new ConflictException('One confirmed payment required');
      const payment = payments[0];
      await m.query('SELECT id FROM refunds WHERE parent_order_id=$1 ORDER BY id FOR UPDATE', [lease.aggregate_id]);
      const [scope] = await m.query(`SELECT parent_order_id,seller_order_id,seller_profile_id,reason,status FROM return_requests
        WHERE id=$1 AND parent_order_id=$2`, [id,lease.aggregate_id]) as Scope[];
      if (!scope) throw new ConflictException('Return not found');
      await m.query('SELECT id FROM seller_profiles WHERE id=$1 FOR UPDATE', [scope.seller_profile_id]);
      await m.query('SELECT id FROM seller_orders WHERE id=$1 FOR UPDATE', [scope.seller_order_id]);
      await m.query('SELECT id FROM return_requests WHERE id=$1 FOR UPDATE', [id]);
      const [prior] = await m.query('SELECT 1 FROM return_refund_calculations WHERE return_request_id=$1', [id]) as unknown[];
      if (prior) { await this.outbox.finish(m,lease,{ status: 'processed' }); return; }
      if (!['inspection_complete','inspection_review'].includes(scope.status)) throw new ConflictException('Inspected return required');
      const [allocation] = await m.query(`SELECT items_amount,delivery_amount,tax_amount,total_amount FROM payment_allocations
        WHERE payment_attempt_id=$1 AND seller_order_id=$2`, [payment.id,scope.seller_order_id]) as Array<{
          items_amount: string; delivery_amount: string; tax_amount: string | null; total_amount: string;
        }>;
      if (!allocation) throw new ConflictException('Payment allocation missing');
      const rows = await m.query(`SELECT i.id AS order_item_id,(x.sellable_quantity+x.unsellable_quantity) AS quantity,
        i.quantity AS ordered,i.net_line_amount AS net,
        coalesce((SELECT sum(f.quantity) FROM refund_items f JOIN refunds r ON r.id=f.refund_id
          WHERE r.payment_attempt_id=$2 AND f.order_item_id=i.id),0) AS prior_quantity,
        coalesce((SELECT sum(f.amount) FROM refund_items f JOIN refunds r ON r.id=f.refund_id
          WHERE r.payment_attempt_id=$2 AND f.order_item_id=i.id),0) AS prior_amount
        FROM return_inspection_items x JOIN order_items i ON i.id=x.order_item_id
        WHERE x.return_request_id=$1 AND x.sellable_quantity+x.unsellable_quantity>0 ORDER BY i.id FOR UPDATE OF i`, [id,payment.id]) as LineRow[];
      if (!rows.length) throw new ConflictException('Accepted return items missing');
      const [totals] = await m.query(`SELECT coalesce(sum(r.amount),0) AS reserved,
        coalesce(sum(r.amount) FILTER (WHERE r.seller_order_id=$2),0) AS seller_reserved,
        coalesce(sum(r.amount-(SELECT coalesce(sum(i.amount),0) FROM refund_items i WHERE i.refund_id=r.id))
          FILTER (WHERE r.seller_order_id=$2),0) AS nonitem
        FROM refunds r WHERE r.payment_attempt_id=$1`, [payment.id,scope.seller_order_id]) as Array<{ reserved: string; seller_reserved: string; nonitem: string }>;
      const lines: ReturnRefundLine[] = rows.map((r) => ({ orderItemId: r.order_item_id, quantity: r.quantity,
        orderedQuantity: r.ordered, netAmount: r.net, priorQuantity: Number(r.prior_quantity), priorAmount: r.prior_amount }));
      const quote = this.policy.calculate({ reason: scope.reason, lines, deliveryAmount: allocation.delivery_amount,
        taxAmount: allocation.tax_amount, priorNonItemAmount: totals.nonitem });
      const money = (v: string) => {
        if (typeof v !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(v)) throw new ConflictException('Invalid refund amount');
        return BigInt(v);
      };
      if (!quote || typeof quote.version !== 'string' || !quote.version.trim() || quote.version.length > 64 ||
        !Array.isArray(quote.items) || quote.items.length !== lines.length || new Set(quote.items.map((i) => i.orderItemId)).size !== lines.length) {
        throw new ConflictException('Invalid refund policy result');
      }
      let itemTotal = 0n;
      for (const line of lines) {
        const item = quote.items.find((i) => i.orderItemId===line.orderItemId);
        if (!item || line.quantity+line.priorQuantity > line.orderedQuantity || money(item.amount)+money(line.priorAmount)>money(line.netAmount)) {
          throw new ConflictException('Refund exceeds item allocation');
        }
        itemTotal += money(item.amount);
      }
      const delivery = money(quote.deliveryAmount), tax = money(quote.taxAmount), total = itemTotal+delivery+tax;
      if (delivery>money(allocation.delivery_amount) || tax>money(allocation.tax_amount ?? '0') ||
        delivery+tax+money(totals.nonitem)>money(allocation.delivery_amount)+money(allocation.tax_amount ?? '0') ||
        total+money(totals.reserved)>money(payment.amount) || total+money(totals.seller_reserved)>money(allocation.total_amount)) {
        throw new ConflictException('Refund exceeds captured allocation');
      }
      let refundId: string | null = null;
      if (total>0n) {
        const [refund] = await m.query(`INSERT INTO refunds (parent_order_id,seller_order_id,seller_profile_id,payment_attempt_id,currency,
          amount,idempotency_key,reason,return_request_id) VALUES ($1,$2,$3,$4,$5,$6,$7,'return',$8) RETURNING id`,
        [lease.aggregate_id,scope.seller_order_id,scope.seller_profile_id,payment.id,payment.currency,total.toString(),'return:' + id,id]) as Array<{ id: string }>;
        refundId = refund.id;
        for (const line of lines) await m.query(`INSERT INTO refund_items (refund_id,seller_order_id,order_item_id,product_id,variant_id,quantity,amount)
          SELECT $1,$2,id,product_id,variant_id,$3,$4 FROM order_items WHERE id=$5`,
        [refundId,scope.seller_order_id,line.quantity,quote.items.find((i) => i.orderItemId===line.orderItemId)!.amount,line.orderItemId]);
        await m.query('INSERT INTO refund_attempts (refund_id,payment_attempt_id,provider,provider_idempotency_key) VALUES ($1,$2,$3,$4)',
          [refundId,payment.id,payment.provider,'refund:' + refundId]);
        await this.outbox.enqueue(m,{ eventType: 'refund.execute', aggregateType: 'parent_order', aggregateId: lease.aggregate_id,
          aggregateVersion: 1, idempotencyKey: 'refund:execute:' + refundId, payload: { referenceId: refundId } });
      }
      await m.query(`INSERT INTO return_refund_calculations (return_request_id,refund_id,policy_version,item_allocations,delivery_amount,tax_amount,total_amount)
        VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7)`, [id,refundId,quote.version,JSON.stringify(quote.items),quote.deliveryAmount,quote.taxAmount,total.toString()]);
      await m.query("INSERT INTO return_refund_events (return_request_id,action) VALUES ($1,'calculated')", [id]);
      if (scope.status==='inspection_complete') await m.query('UPDATE return_requests SET status=$2 WHERE id=$1', [id,refundId ? 'refund_pending' : 'resolved']);
      if (!refundId) await m.query("INSERT INTO return_refund_events (return_request_id,action) VALUES ($1,'succeeded')", [id]);
      if (!refundId && scope.status==='inspection_review') await finishUpheldInspection(m,id);
      if (!refundId) await this.outbox.enqueue(m,{ eventType: 'return.refund_succeeded', aggregateType: 'parent_order',
        aggregateId: lease.aggregate_id, aggregateVersion: 1, idempotencyKey: 'return:refund-succeeded:' + id, payload: { referenceId: id } });
      await this.outbox.finish(m,lease,{ status: 'processed' });
    });
  }
}
