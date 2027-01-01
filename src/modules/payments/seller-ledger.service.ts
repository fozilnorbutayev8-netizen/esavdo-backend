import { ConflictException, Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import { OutboxService } from '../outbox/outbox.service.js';
import type { OutboxLease } from '../outbox/outbox.service.js';
import { orderBalances } from './seller-ledger-movements.js';

type Amounts = { sourceAmount: string; sellerAmount: string; commissionAmount: string; excludedAmount: string };
export type LedgerComponent = Amounts & { kind: 'item' | 'delivery' | 'tax'; orderItemId: string | null };
export type LedgerQuote = { version: string; components: LedgerComponent[] };
export type LedgerPolicyInput = {
  kind: 'earning' | 'refund_reversal'; rateBps: number; commissionPolicyVersion: string; sourceAmount: string;
  items: Array<{ orderItemId: string; quantity: number; amount: string }>; deliveryAmount: string; taxAmount: string | null;
  original: (Amounts & { version: string; components: LedgerComponent[] }) | null;
  reversed: Amounts; priorComponents: LedgerComponent[];
};

/** The approved policy owns commission bases, exclusions and reversal rounding. */
export abstract class SellerLedgerPolicy {
  abstract get configured(): boolean;
  abstract calculate(input: LedgerPolicyInput): LedgerQuote;
}
@Injectable()
export class UnconfiguredSellerLedgerPolicy extends SellerLedgerPolicy {
  get configured() { return false; }
  calculate(): never { throw new Error('Seller ledger policy is unconfigured'); }
}

type Scope = { seller_order_id: string; seller_profile_id: string; payment_attempt_id: string; source_amount: string;
  delivery_amount: string; tax_amount: string | null; commission_rate_snapshot: number; commission_policy_version: string };
type Calculation = { policy_version: string; source_amount: string; seller_amount: string; commission_amount: string;
  excluded_amount: string; breakdown: LedgerComponent[] };

@Injectable()
export class SellerLedgerService {
  constructor(private readonly db: DataSource, private readonly outbox: OutboxService, private readonly policy: SellerLedgerPolicy) {}

  async runBatch(owner: string, limit = 20): Promise<{ claimed: number; errors: number }> {
    if (!Number.isSafeInteger(limit) || limit<1 || limit>100) throw new RangeError('Invalid ledger batch size');
    if (!this.policy.configured) return { claimed: 0, errors: 0 };
    let claimed = 0, errors = 0;
    for (let n=0; n<limit; n++) {
      const [earning] = await this.outbox.claim(owner,1,60,['seller.earning_required']);
      const [lease] = earning ? [earning] : await this.outbox.claim(owner,1,60,['seller.ledger_refund_required']);
      if (!lease) break;
      claimed++;
      try { await this.post(lease); } catch (error) {
        if (!(error instanceof AwaitingEarning)) errors++;
        try {
          await this.db.transaction('READ COMMITTED',async (m) => {
            const [time] = await m.query("SELECT clock_timestamp()+interval '60 seconds' AS at") as Array<{ at: Date }>;
            await this.outbox.finish(m,lease,error instanceof AwaitingEarning || lease.attempts<20
              ? { status: 'retry', retryAt: time.at, errorCategory: error instanceof AwaitingEarning ? 'awaiting_earning' : 'ledger_review' }
              : { status: 'dead_letter', errorCategory: 'ledger_review' });
          });
        } catch { /* The lease may have expired. */ }
      }
    }
    return { claimed, errors };
  }

  async pendingBalance(sellerId: string): Promise<string> {
    if (!isUUID(sellerId)) throw new ConflictException('Invalid seller');
    const [row] = await this.db.query(`SELECT coalesce(sum(CASE WHEN direction='credit' THEN amount ELSE -amount END),0) AS balance
      FROM seller_ledger_entries WHERE seller_profile_id=$1 AND bucket='pending'`, [sellerId]) as Array<{ balance: string }>;
    return row.balance;
  }

  private async post(lease: OutboxLease) {
    const source = lease.payload?.referenceId;
    if (lease.aggregate_type!=='parent_order' || !source || !isUUID(source)) throw new ConflictException('Invalid ledger event');
    const kind = lease.event_type==='seller.earning_required' ? 'earning' : 'refund_reversal';
    await this.db.transaction('READ COMMITTED',async (m) => {
      const [parent] = await m.query('SELECT paid_at FROM parent_orders WHERE id=$1 FOR UPDATE', [lease.aggregate_id]) as Array<{ paid_at: Date | null }>;
      if (!parent?.paid_at) throw new ConflictException('Confirmed order required');
      const payments = await m.query(`SELECT id FROM payment_attempts WHERE parent_order_id=$1 AND status='succeeded'
        AND result_category='confirmed' ORDER BY id FOR UPDATE`, [lease.aggregate_id]) as Array<{ id: string }>;
      if (payments.length!==1) throw new ConflictException('One confirmed payment required');
      const payment = payments[0].id;
      let sellerOrder = source;
      let refundId: string | null = null;
      let refundAmount: string | null = null;
      let returnId: string | null = null;
      if (kind==='refund_reversal') {
        const [refund] = await m.query(`SELECT seller_order_id,amount,return_request_id FROM refunds WHERE id=$1 AND parent_order_id=$2
          AND payment_attempt_id=$3 AND status='succeeded' AND reason IN ('seller_rejected','seller_timeout','return') FOR UPDATE`,
        [source,lease.aggregate_id,payment]) as Array<{ seller_order_id: string; amount: string; return_request_id: string | null }>;
        if (!refund) throw new ConflictException('Completed refund required');
        sellerOrder=refund.seller_order_id; refundId=source; refundAmount=refund.amount; returnId=refund.return_request_id;
      }
      const [scope] = await m.query(`SELECT a.seller_order_id,a.seller_profile_id,a.payment_attempt_id,a.total_amount AS source_amount,
        a.delivery_amount,a.tax_amount,s.commission_rate_snapshot,s.commission_policy_version
        FROM payment_allocations a JOIN seller_orders s ON s.id=a.seller_order_id
        WHERE a.payment_attempt_id=$1 AND a.seller_order_id=$2 AND a.parent_order_id=$3`, [payment,sellerOrder,lease.aggregate_id]) as Scope[];
      if (!scope) throw new ConflictException('Seller allocation missing');
      await m.query('SELECT id FROM seller_profiles WHERE id=$1 FOR UPDATE', [scope.seller_profile_id]);
      await m.query('SELECT id FROM seller_orders WHERE id=$1 FOR UPDATE', [sellerOrder]);
      const [existing] = await m.query(`SELECT id FROM seller_ledger_calculations WHERE
        ($1::uuid IS NULL AND kind='earning' AND seller_order_id=$2) OR refund_id=$1`, [refundId,sellerOrder]) as unknown[];
      if (existing) { await this.outbox.finish(m,lease,{ status: 'processed' }); return; }
      let original: Calculation | undefined;
      if (kind==='refund_reversal') {
        [original] = await m.query(`SELECT policy_version,source_amount,seller_amount,commission_amount,excluded_amount,breakdown
          FROM seller_ledger_calculations WHERE seller_order_id=$1 AND kind='earning'`, [sellerOrder]) as Calculation[];
        if (!original) throw new AwaitingEarning();
      }
      const [prior] = await m.query(`SELECT coalesce(sum(source_amount),0) AS source_amount,coalesce(sum(seller_amount),0) AS seller_amount,
        coalesce(sum(commission_amount),0) AS commission_amount,coalesce(sum(excluded_amount),0) AS excluded_amount
        FROM seller_ledger_calculations WHERE seller_order_id=$1 AND kind='refund_reversal'`, [sellerOrder]) as Array<{
          source_amount: string; seller_amount: string; commission_amount: string; excluded_amount: string;
        }>;
      const priorRows = await m.query(`SELECT breakdown FROM seller_ledger_calculations
        WHERE seller_order_id=$1 AND kind='refund_reversal' ORDER BY created_at,id`, [sellerOrder]) as Array<{ breakdown: LedgerComponent[] }>;
      const items = kind==='earning'
        ? await m.query('SELECT id AS "orderItemId",quantity,net_line_amount AS amount FROM order_items WHERE seller_order_id=$1 ORDER BY id', [sellerOrder])
        : await m.query('SELECT order_item_id AS "orderItemId",quantity,amount FROM refund_items WHERE refund_id=$1 ORDER BY order_item_id', [refundId]);
      let delivery = scope.delivery_amount, tax = scope.tax_amount;
      if (returnId) {
        const [calc] = await m.query('SELECT delivery_amount,tax_amount FROM return_refund_calculations WHERE return_request_id=$1 AND refund_id=$2',
          [returnId,refundId]) as Array<{ delivery_amount: string; tax_amount: string }>;
        if (!calc) throw new ConflictException('Return refund calculation missing');
        delivery=calc.delivery_amount; tax=calc.tax_amount;
      }
      const input: LedgerPolicyInput = { kind, rateBps: scope.commission_rate_snapshot, commissionPolicyVersion: scope.commission_policy_version,
        sourceAmount: refundAmount ?? scope.source_amount, items, deliveryAmount: delivery, taxAmount: tax,
        original: original ? { version: original.policy_version, sourceAmount: original.source_amount, sellerAmount: original.seller_amount,
          commissionAmount: original.commission_amount, excludedAmount: original.excluded_amount, components: original.breakdown } : null,
        reversed: { sourceAmount: prior.source_amount, sellerAmount: prior.seller_amount, commissionAmount: prior.commission_amount, excludedAmount: prior.excluded_amount },
        priorComponents: priorRows.flatMap((r) => r.breakdown) };
      const quote = this.policy.calculate(input);
      const amounts = this.validate(input,quote);
      if (original && (quote.version!==original.policy_version || BigInt(amounts.sourceAmount)+BigInt(prior.source_amount)>BigInt(original.source_amount) ||
        BigInt(amounts.sellerAmount)+BigInt(prior.seller_amount)>BigInt(original.seller_amount) ||
        BigInt(amounts.commissionAmount)+BigInt(prior.commission_amount)>BigInt(original.commission_amount) ||
        BigInt(amounts.excludedAmount)+BigInt(prior.excluded_amount)>BigInt(original.excluded_amount))) throw new ConflictException('Reversal exceeds original earning');
      await m.query('INSERT INTO seller_ledger_accounts (seller_profile_id) VALUES ($1) ON CONFLICT DO NOTHING', [scope.seller_profile_id]);
      await m.query('SELECT seller_profile_id FROM seller_ledger_accounts WHERE seller_profile_id=$1 FOR UPDATE', [scope.seller_profile_id]);
      const balances = await orderBalances(m,scope.seller_profile_id);
      const balance = balances.get(sellerOrder);
      const [calculation] = await m.query(`INSERT INTO seller_ledger_calculations (parent_order_id,seller_order_id,seller_profile_id,payment_attempt_id,
        refund_id,kind,policy_version,commission_policy_version,commission_rate_bps,source_amount,seller_amount,commission_amount,excluded_amount,breakdown)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb) RETURNING id`,
      [lease.aggregate_id,sellerOrder,scope.seller_profile_id,payment,refundId,kind,quote.version,scope.commission_policy_version,
        scope.commission_rate_snapshot,amounts.sourceAmount,amounts.sellerAmount,amounts.commissionAmount,amounts.excludedAmount,JSON.stringify(quote.components)]) as Array<{ id: string }>;
      const amount = BigInt(amounts.sellerAmount);
      const pending = kind==='earning' ? amount : (balance?.pending ?? 0n)<amount ? (balance?.pending ?? 0n) : amount;
      const remaining = amount-pending;
      const available = remaining<(balance?.available ?? 0n) ? remaining : (balance?.available ?? 0n);
      const legs = [
        { bucket: 'pending', amount: pending, direction: kind==='earning' ? 'credit' : 'debit' },
        { bucket: 'available', amount: available, direction: 'debit' },
        { bucket: 'debt', amount: remaining-available, direction: 'debit' },
      ];
      for (const leg of legs) {
        if (leg.amount===0n && leg.bucket!=='pending') continue;
        await m.query(`INSERT INTO seller_ledger_entries (seller_profile_id,calculation_id,bucket,direction,amount) VALUES ($1,$2,$3,$4,$5)`,
          [scope.seller_profile_id,calculation.id,leg.bucket,leg.direction,leg.amount.toString()]);
      }
      await this.outbox.finish(m,lease,{ status: 'processed' });
    });
  }

  private validate(input: LedgerPolicyInput, quote: LedgerQuote): Amounts {
    const money = (v: string) => {
      if (typeof v!=='string' || !/^(0|[1-9][0-9]{0,19})$/.test(v)) throw new ConflictException('Invalid ledger amount');
      return BigInt(v);
    };
    if (!quote || typeof quote.version!=='string' || !quote.version.trim() || quote.version.length>64 ||
      !Array.isArray(quote.components) || !quote.components.length) throw new ConflictException('Invalid ledger policy result');
    let source=0n, seller=0n, commission=0n, excluded=0n, delivery=0n, tax=0n;
    const seen = new Set<string>();
    for (const c of quote.components) {
      const key = c.kind==='item' ? 'item:' + c.orderItemId : c.kind;
      if (!['item','delivery','tax'].includes(c.kind) || seen.has(key) ||
        (c.kind==='item' ? !input.items.some((i) => i.orderItemId===c.orderItemId && i.amount===c.sourceAmount) : c.orderItemId!==null)) {
        throw new ConflictException('Ledger component does not match source');
      }
      seen.add(key);
      const a=money(c.sourceAmount), s=money(c.sellerAmount), f=money(c.commissionAmount), x=money(c.excludedAmount);
      if (a!==s+f+x) throw new ConflictException('Ledger component does not balance');
      if (input.original) {
        const original = input.original.components.find((o) => o.kind===c.kind && o.orderItemId===c.orderItemId);
        const prior = input.priorComponents.filter((o) => o.kind===c.kind && o.orderItemId===c.orderItemId);
        if (!original || (['sourceAmount','sellerAmount','commissionAmount','excludedAmount'] as const).some((field) =>
          money(c[field])+prior.reduce((sum,o) => sum+money(o[field]),0n)>money(original[field]))) {
          throw new ConflictException('Reversal exceeds original component');
        }
      }
      source+=a; seller+=s; commission+=f; excluded+=x;
      if (c.kind==='delivery') delivery=a;
      if (c.kind==='tax') tax=a;
    }
    if (input.items.some((i) => !seen.has('item:' + i.orderItemId)) || delivery!==money(input.deliveryAmount) ||
      tax!==money(input.taxAmount ?? '0') || source!==money(input.sourceAmount)) throw new ConflictException('Ledger source does not balance');
    return { sourceAmount: source.toString(), sellerAmount: seller.toString(), commissionAmount: commission.toString(), excludedAmount: excluded.toString() };
  }
}

class AwaitingEarning extends Error {}
