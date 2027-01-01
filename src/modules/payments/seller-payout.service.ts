import { ConflictException, Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { OutboxService } from '../outbox/outbox.service.js';
import { enqueueNotification } from '../notifications/notification-events.js';
import type { OutboxLease } from '../outbox/outbox.service.js';
import { moveLedger, orderBalances, orderHasSettlementHold } from './seller-ledger-movements.js';

export type PayoutTerms = { version: string; fee: string; provider: string; destinationReference: string };
/** Approved terms include KYC, limits, fees and the destination for this seller.
 * Implementations read local approved records through the supplied transaction. */
export abstract class SellerPayoutPolicy {
  abstract get configured(): boolean;
  abstract terms(m: EntityManager, seller: string, amount: string): Promise<PayoutTerms>;
}
@Injectable()
export class UnconfiguredSellerPayoutPolicy extends SellerPayoutPolicy {
  get configured() { return false; }
  async terms(): Promise<never> { throw new Error('Payout policy is unconfigured'); }
}

export type PayoutTransfer = { payoutId: string; idempotencyKey: string; destinationReference: string; amount: string; currency: string };
export type PayoutResult = { kind: 'unknown' | 'not_found' } | {
  kind: 'pending' | 'succeeded' | 'failed'; payoutId: string; amount: string; currency: string; providerPayoutId: string | null;
};
/** not_found means the provider conclusively has no transfer for the stable key.
 * Initiation must be idempotent for that key. */
export interface PayoutProvider {
  initiate(request: PayoutTransfer, signal: AbortSignal): Promise<PayoutResult>;
  lookup(request: PayoutTransfer, signal: AbortSignal): Promise<PayoutResult>;
}
export abstract class SellerPayoutProviders {
  abstract get configured(): boolean;
  abstract get(provider: string): PayoutProvider | undefined;
}
@Injectable()
export class UnconfiguredSellerPayoutProviders extends SellerPayoutProviders {
  get configured() { return false; }
  get(): undefined { return undefined; }
}

type Payout = { id: string; seller_profile_id: string; amount: string; fee: string; currency: string;
  provider: string; destination_reference: string; provider_payout_id: string | null; status: string };

@Injectable()
export class SellerPayoutService {
  private releaseCursor: string | null = null;
  constructor(private readonly db: DataSource, private readonly outbox: OutboxService,
    private readonly policy: SellerPayoutPolicy, private readonly providers: SellerPayoutProviders) {}

  async balance(seller: string): Promise<{ pending: string; blocked: string; available: string; paidOut: string; payoutFees: string; debt: string }> {
    if (!isUUID(seller)) throw new ConflictException('Invalid seller');
    return this.db.transaction('READ COMMITTED',async (m) => {
      await this.lockSellerOrders(m,seller);
      let pending=0n, blocked=0n, available=0n, paidOut=0n, payoutFees=0n, debt=0n;
      for (const [order,b] of await orderBalances(m,seller)) {
        blocked+=b.reserved; paidOut+=b.paid_out; payoutFees+=b.payout_fee; debt-=b.debt;
        if (await orderHasSettlementHold(m,order)) blocked+=b.pending+b.available;
        else { pending+=b.pending; available+=b.available; }
      }
      available=available>debt ? available-debt : 0n;
      return { pending: pending.toString(), blocked: blocked.toString(), available: available.toString(),
        paidOut: paidOut.toString(), payoutFees: payoutFees.toString(), debt: debt.toString() };
    });
  }

  /** Release only verified, completed deliveries after the three-day window. */
  async releaseDue(limit = 20): Promise<{ released: number; blocked: number; errors: number }> {
    if (!Number.isSafeInteger(limit) || limit<1 || limit>100) throw new RangeError('Invalid release batch size');
    const rows = await this.db.query(`SELECT s.id,s.parent_order_id,s.seller_profile_id FROM seller_orders s
      JOIN seller_delivery_completion d ON d.seller_order_id=s.id
      JOIN seller_ledger_calculations c ON c.seller_order_id=s.id AND c.kind='earning'
      WHERE s.fulfillment_status='completed' AND d.eligible_at<=clock_timestamp()
        AND ($2::uuid IS NULL OR s.id>$2) AND NOT EXISTS
          (SELECT 1 FROM seller_ledger_movements v WHERE v.seller_order_id=s.id AND v.kind='release')
      ORDER BY s.id LIMIT $1`, [limit,this.releaseCursor]) as Array<{ id: string; parent_order_id: string; seller_profile_id: string }>;
    this.releaseCursor=rows.length===limit ? rows[rows.length-1].id : null;
    let released=0, blocked=0, errors=0;
    for (const row of rows) {
      try {
        const result = await this.db.transaction('READ COMMITTED',async (m) => {
          await m.query('SELECT id FROM parent_orders WHERE id=$1 FOR UPDATE', [row.parent_order_id]);
          await this.lockAccount(m,row.seller_profile_id);
          const [due] = await m.query(`SELECT 1 FROM seller_orders s JOIN seller_delivery_completion d ON d.seller_order_id=s.id
            WHERE s.id=$1 AND s.fulfillment_status='completed' AND d.eligible_at<=clock_timestamp()
            AND NOT EXISTS(SELECT 1 FROM seller_ledger_movements WHERE seller_order_id=s.id AND kind='release')`, [row.id]) as unknown[];
          if (!due) return 'skipped';
          if (await orderHasSettlementHold(m,row.id)) return 'blocked';
          const balance=(await orderBalances(m,row.seller_profile_id)).get(row.id);
          const amount=balance?.pending ?? 0n;
          if (amount<0n) throw new ConflictException('Invalid pending balance');
          await moveLedger(m,row.seller_profile_id,row.id,'release',null,[
            { bucket: 'pending', direction: 'debit', amount }, { bucket: 'available', direction: 'credit', amount },
          ]);
          return 'released';
        });
        if (result==='released') released++;
        if (result==='blocked') blocked++;
      } catch { errors++; }
    }
    return { released, blocked, errors };
  }

  /** Internal command. The caller supplies the seller identity from its own application context. */
  async request(seller: string, key: string, amount: string): Promise<{ id: string; status: string }> {
    if (!isUUID(seller) || typeof key!=='string' || !/^[a-zA-Z0-9_.:-]{1,100}$/.test(key) ||
      typeof amount!=='string' || !/^[1-9][0-9]{0,19}$/.test(amount)) throw new ConflictException('Invalid payout request');
    return this.db.transaction('READ COMMITTED',async (m) => {
      await this.lockSellerOrders(m,seller);
      const [existing] = await m.query('SELECT id,status,amount FROM seller_payouts WHERE seller_profile_id=$1 AND request_key=$2',
        [seller,key]) as Array<{ id: string; status: string; amount: string }>;
      if (existing) {
        if (existing.amount!==amount) throw new ConflictException('Payout request key differs');
        return { id: existing.id, status: existing.status };
      }
      if (!this.policy.configured) throw new ConflictException('Payout policy is unconfigured');
      const terms=await this.policy.terms(m,seller,amount);
      if (!terms || !/^[0-9]{1,20}$/.test(terms.fee) || BigInt(terms.fee)>=BigInt(amount) ||
        !terms.version?.trim() || terms.version.length>64 || !terms.provider?.trim() || terms.provider.length>64 ||
        !terms.destinationReference?.trim() || terms.destinationReference.length>160 || !this.providers.get(terms.provider)) {
        throw new ConflictException('Payout terms or provider unavailable');
      }
      const balances=await orderBalances(m,seller);
      const eligible: Array<{ order: string; amount: bigint }> = [];
      let debt=0n;
      for (const [order,b] of [...balances].sort(([a],[c]) => a.localeCompare(c))) {
        if (b.available<0n) throw new ConflictException('Invalid available balance');
        debt-=b.debt;
        if (b.available>0n && !await orderHasSettlementHold(m,order)) eligible.push({ order, amount: b.available });
      }
      // Debt offsets may be recorded on a different order from the original refund.
      if (debt<0n) throw new ConflictException('Invalid debt balance');
      const total=eligible.reduce((s,o) => s+o.amount,0n);
      if (total-debt<BigInt(amount)) throw new ConflictException('Insufficient available balance');
      for (const item of eligible) {
        const offset=item.amount<debt ? item.amount : debt;
        if (offset>0n) {
          await moveLedger(m,seller,item.order,'debt_offset',null,[
            { bucket: 'available', direction: 'debit', amount: offset }, { bucket: 'debt', direction: 'credit', amount: offset },
          ]);
          item.amount-=offset; debt-=offset;
        }
      }
      const [payout] = await m.query(`INSERT INTO seller_payouts
        (seller_profile_id,request_key,amount,fee,currency,policy_version,destination_reference,provider,status)
        VALUES ($1,$2,$3,$4,'UZS',$5,$6,$7,'requested') RETURNING id,status`,
      [seller,key,amount,terms.fee,terms.version,terms.destinationReference,terms.provider]) as Array<{ id: string; status: string }>;
      let remaining=BigInt(amount);
      for (const item of eligible) {
        const take=item.amount<remaining ? item.amount : remaining;
        if (take>0n) await moveLedger(m,seller,item.order,'reserve',payout.id,[
          { bucket: 'available', direction: 'debit', amount: take }, { bucket: 'reserved', direction: 'credit', amount: take },
        ]);
        remaining-=take;
        if (!remaining) break;
      }
      await this.outbox.enqueue(m,{ eventType: 'seller.payout_execute', aggregateType: 'seller_payout', aggregateId: payout.id,
        aggregateVersion: 1, idempotencyKey: 'seller:payout:' + payout.id, payload: { referenceId: payout.id } });
      return payout;
    });
  }

  async runBatch(owner: string, limit = 10): Promise<{ claimed: number; errors: number }> {
    if (!Number.isSafeInteger(limit) || limit<1 || limit>100) throw new RangeError('Invalid payout batch size');
    if (!this.providers.configured) return { claimed: 0, errors: 0 };
    let claimed=0, errors=0;
    for (let i=0; i<limit; i++) {
      const [lease]=await this.outbox.claim(owner,1,60,['seller.payout_execute']);
      if (!lease) break;
      claimed++;
      try { await this.execute(lease); } catch {
        errors++;
        try { await this.db.transaction('READ COMMITTED',(m) => this.retry(m,lease,'payout_review')); } catch { /* Lease expired. */ }
      }
    }
    return { claimed, errors };
  }

  private async execute(lease: OutboxLease) {
    if (lease.aggregate_type!=='seller_payout' || lease.payload.referenceId!==lease.aggregate_id || !isUUID(lease.aggregate_id)) {
      await this.db.transaction('READ COMMITTED',(m) => this.outbox.finish(m,lease,{ status: 'dead_letter', errorCategory: 'invalid_payout_event' }));
      return;
    }
    const start=await this.db.transaction('READ COMMITTED',async (m) => {
      const payout=await this.lockPayout(m,lease.aggregate_id);
      if (['succeeded','failed','cancelled'].includes(payout.status)) {
        await this.outbox.finish(m,lease,{ status: 'processed' }); return null;
      }
      const adapter=this.providers.get(payout.provider);
      if (!adapter) { await this.retry(m,lease,'provider_unavailable'); return null; }
      if (payout.status==='requested') {
        if (await this.hasDebt(m,payout.seller_profile_id)) {
          await this.settle(m,payout,'cancelled',null);
          await this.outbox.finish(m,lease,{ status: 'processed' }); return null;
        }
        if (await this.reservedHeld(m,payout.id)) { await this.retry(m,lease,'settlement_hold'); return null; }
        await m.query("UPDATE seller_payouts SET status='processing',updated_at=clock_timestamp() WHERE id=$1", [payout.id]);
      }
      return { payout, adapter, initiate: payout.status==='requested' };
    });
    if (!start) return;
    const request: PayoutTransfer = { payoutId: start.payout.id, idempotencyKey: 'seller-payout:' + start.payout.id,
      destinationReference: start.payout.destination_reference, amount: (BigInt(start.payout.amount)-BigInt(start.payout.fee)).toString(),
      currency: start.payout.currency };
    let result=await this.call((signal) => start.initiate ? start.adapter.initiate(request,signal) : start.adapter.lookup(request,signal));
    if (result.kind==='not_found' && !start.initiate) {
      const decision=await this.db.transaction('READ COMMITTED',async (m) => {
        const p=await this.lockPayout(m,start.payout.id);
        if (p.status!=='processing' || p.provider_payout_id) return 'wait';
        if (await this.hasDebt(m,p.seller_profile_id)) {
          await this.settle(m,p,'cancelled',null);
          await this.outbox.finish(m,lease,{ status: 'processed' });
          return 'cancelled';
        }
        return await this.reservedHeld(m,p.id) ? 'wait' : 'initiate';
      });
      if (decision==='cancelled') return;
      if (decision==='initiate') result=await this.call((signal) => start.adapter.initiate(request,signal));
    }
    await this.db.transaction('READ COMMITTED',async (m) => {
      const p=await this.lockPayout(m,start.payout.id);
      if (p.status!=='processing') { await this.outbox.finish(m,lease,{ status: 'processed' }); return; }
      const valid='payoutId' in result && result.payoutId===p.id && result.amount===request.amount && result.currency===p.currency &&
        (result.providerPayoutId===null || (typeof result.providerPayoutId==='string' && !!result.providerPayoutId.trim() && result.providerPayoutId.length<=160)) &&
        (result.kind==='failed' || !!result.providerPayoutId) && (!p.provider_payout_id || p.provider_payout_id===result.providerPayoutId);
      if (!valid || !('payoutId' in result) || result.kind==='pending') {
        if (valid && 'payoutId' in result && result.providerPayoutId) {
          await m.query('UPDATE seller_payouts SET provider_payout_id=$2,updated_at=clock_timestamp() WHERE id=$1', [p.id,result.providerPayoutId]);
        }
        await this.retry(m,lease,'payout_unresolved'); return;
      }
      await this.settle(m,p,result.kind==='succeeded' ? 'succeeded' : 'failed',result.providerPayoutId);
      await this.outbox.finish(m,lease,{ status: 'processed' });
    });
  }

  private async settle(m: EntityManager, p: Payout, status: 'succeeded' | 'failed' | 'cancelled', providerId: string | null) {
    const rows=await m.query(`SELECT v.seller_order_id,e.amount FROM seller_ledger_movements v
      JOIN seller_ledger_entries e ON e.movement_id=v.id AND e.bucket='reserved'
      WHERE v.payout_id=$1 AND v.kind='reserve' ORDER BY v.seller_order_id`, [p.id]) as Array<{ seller_order_id: string; amount: string }>;
    if (rows.reduce((s,r) => s+BigInt(r.amount),0n)!==BigInt(p.amount)) throw new ConflictException('Payout reservation differs');
    let fee=BigInt(p.fee);
    for (const row of rows) {
      const amount=BigInt(row.amount);
      const allocatedFee=status==='succeeded' ? (fee<amount ? fee : amount) : 0n;
      fee-=allocatedFee;
      await moveLedger(m,p.seller_profile_id,row.seller_order_id,status==='succeeded' ? 'paid' : status,p.id,[
        { bucket: 'reserved', direction: 'debit', amount },
        { bucket: status==='succeeded' ? 'paid_out' : 'available', direction: 'credit', amount: amount-allocatedFee },
        { bucket: 'payout_fee', direction: 'credit', amount: allocatedFee },
      ]);
    }
    await m.query('UPDATE seller_payouts SET status=$2,provider_payout_id=$3,updated_at=clock_timestamp() WHERE id=$1', [p.id,status,providerId]);
    await enqueueNotification(this.outbox,m,status==='succeeded' ? 'payout_succeeded' : status==='failed' ? 'payout_failed' : 'payout_cancelled',p.id,p.id);
  }

  private async hasDebt(m: EntityManager, seller: string) {
    const [row]=await m.query("SELECT coalesce(sum(CASE WHEN direction='credit' THEN amount ELSE -amount END),0) AS amount FROM seller_ledger_entries WHERE seller_profile_id=$1 AND bucket='debt'", [seller]) as Array<{ amount: string }>;
    return BigInt(row.amount)<0n;
  }

  private async lockAccount(m: EntityManager, seller: string) {
    await m.query('SELECT id FROM seller_profiles WHERE id=$1 FOR UPDATE', [seller]);
    const rows=await m.query('SELECT seller_profile_id FROM seller_ledger_accounts WHERE seller_profile_id=$1 FOR UPDATE', [seller]) as unknown[];
    if (!rows.length) throw new ConflictException('Seller ledger not found');
  }

  private async lockSellerOrders(m: EntityManager, seller: string) {
    const parents=await m.query(`SELECT DISTINCT parent_order_id FROM seller_ledger_calculations
      WHERE seller_profile_id=$1 AND kind='earning' ORDER BY parent_order_id`, [seller]) as Array<{ parent_order_id: string }>;
    const ids=parents.map((p) => p.parent_order_id);
    await m.query('SELECT id FROM parent_orders WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids]);
    await this.lockAccount(m,seller);
    const [changed] = await m.query(`SELECT EXISTS(SELECT 1 FROM seller_ledger_calculations WHERE seller_profile_id=$1
      AND kind='earning' AND NOT(parent_order_id=ANY($2::uuid[]))) AS changed`, [seller,ids]) as Array<{ changed: boolean }>;
    if (changed.changed) throw new ConflictException('Seller orders changed; retry payout');
  }

  private async lockPayout(m: EntityManager, id: string): Promise<Payout> {
    const [scope]=await m.query('SELECT seller_profile_id FROM seller_payouts WHERE id=$1', [id]) as Array<{ seller_profile_id: string }>;
    if (!scope) throw new ConflictException('Payout not found');
    await this.lockSellerOrders(m,scope.seller_profile_id);
    const [p]=await m.query('SELECT * FROM seller_payouts WHERE id=$1 FOR UPDATE', [id]) as Payout[];
    return p;
  }

  private async reservedHeld(m: EntityManager, payout: string) {
    const rows=await m.query("SELECT seller_order_id FROM seller_ledger_movements WHERE payout_id=$1 AND kind='reserve'", [payout]) as Array<{ seller_order_id: string }>;
    for (const row of rows) if (await orderHasSettlementHold(m,row.seller_order_id)) return true;
    return false;
  }

  private async retry(m: EntityManager, lease: OutboxLease, category: string) {
    const [time]=await m.query("SELECT clock_timestamp()+interval '60 seconds' AS at") as Array<{ at: Date }>;
    await this.outbox.finish(m,lease,{ status: 'retry', retryAt: time.at, errorCategory: category });
  }

  private async call(fn: (signal: AbortSignal) => Promise<PayoutResult>): Promise<PayoutResult> {
    const controller=new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout=new Promise<PayoutResult>((resolve) => {
        timer=setTimeout(() => { controller.abort(); resolve({ kind: 'unknown' }); },15000);
      });
      const result=await Promise.race([fn(controller.signal),timeout]);
      return result && ['unknown','not_found','pending','succeeded','failed'].includes(result.kind) ? result : { kind: 'unknown' };
    } catch { return { kind: 'unknown' }; }
    finally { if (timer) clearTimeout(timer); }
  }
}
