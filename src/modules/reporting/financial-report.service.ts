import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import { orderBalances, orderHasSettlementHold } from '../payments/seller-ledger-movements.js';

/** Read-only financial reports. Amounts are integer UZS strings. */
@Injectable()
export class FinancialReportService {
  constructor(private readonly db: DataSource) {}

  async parent(order: string) {
    if (!isUUID(order)) throw new ConflictException('Invalid order');
    return this.db.transaction('REPEATABLE READ',async (m) => {
      const [parent]=await m.query('SELECT id,currency,grand_total_amount FROM parent_orders WHERE id=$1', [order]) as
        Array<{ id: string; currency: string; grand_total_amount: string }>;
      if (!parent) throw new NotFoundException('Order not found');
      const rows=await m.query(`SELECT p.id,p.result_category,p.amount,
        coalesce((SELECT sum(a.total_amount) FROM payment_allocations a WHERE a.payment_attempt_id=p.id),0) AS allocated,
        coalesce((SELECT sum(r.amount) FROM refunds r WHERE r.payment_attempt_id=p.id AND r.status='succeeded'),0) AS refunded,
        x.outcome AS fiscal_decision,d.status AS receipt_status,d.amount AS receipt_amount,
        coalesce((SELECT sum(c.amount) FROM fiscal_documents c WHERE c.original_document_id=d.id AND c.status='issued'),0) AS corrections
        FROM payment_attempts p LEFT JOIN fiscal_decisions x ON x.payment_attempt_id=p.id AND x.refund_id IS NULL
        LEFT JOIN fiscal_documents d ON d.decision_id=x.id AND d.kind='receipt'
        WHERE p.parent_order_id=$1 AND p.status='succeeded' ORDER BY p.attempt_number`, [order]) as Array<{
          id: string; result_category: string; amount: string; allocated: string; refunded: string;
          fiscal_decision: string | null; receipt_status: string | null; receipt_amount: string | null; corrections: string;
        }>;
      const payments=rows.map((r) => {
        const differences: string[]=[];
        if (BigInt(r.allocated)!==BigInt(r.amount)) differences.push('allocation_mismatch');
        if (BigInt(r.refunded)>BigInt(r.amount)) differences.push('refund_exceeds_capture');
        if (r.receipt_status==='issued' && r.receipt_amount!==r.amount) differences.push('fiscal_receipt_mismatch');
        if (r.receipt_amount!==null && BigInt(r.corrections)>BigInt(r.receipt_amount)) differences.push('fiscal_correction_exceeds_receipt');
        return { paymentId: r.id, category: r.result_category, captured: r.amount, allocated: r.allocated, refunded: r.refunded,
          fiscalDecision: r.fiscal_decision, receiptStatus: r.receipt_status, receiptAmount: r.receipt_amount,
          issuedCorrections: r.corrections, differences };
      });
      return { orderId: parent.id, currency: parent.currency, orderTotal: parent.grand_total_amount, payments };
    });
  }

  async seller(seller: string) {
    if (!isUUID(seller)) throw new ConflictException('Invalid seller');
    return this.db.transaction('REPEATABLE READ',async (m) => {
      const [account]=await m.query('SELECT currency FROM seller_ledger_accounts WHERE seller_profile_id=$1', [seller]) as Array<{ currency: string }>;
      if (!account) throw new NotFoundException('Seller ledger not found');
      const buckets=await m.query(`SELECT bucket,sum(CASE WHEN direction='credit' THEN amount ELSE -amount END) AS amount
        FROM seller_ledger_entries WHERE seller_profile_id=$1 GROUP BY bucket`, [seller]) as Array<{ bucket: string; amount: string }>;
      const [payouts]=await m.query(`SELECT coalesce(sum(amount) FILTER (WHERE status IN ('requested','processing')),0) AS reserved,
        coalesce(sum(amount) FILTER (WHERE status='succeeded'),0) AS paid FROM seller_payouts WHERE seller_profile_id=$1`, [seller]) as
        Array<{ reserved: string; paid: string }>;
      const balances: Record<string,string>={ pending: '0', available: '0', reserved: '0', paid_out: '0', payout_fee: '0', debt: '0' };
      for (const b of buckets) balances[b.bucket]=b.amount;
      const differences: string[]=[];
      if (BigInt(balances.reserved)!==BigInt(payouts.reserved)) differences.push('reservation_mismatch');
      if (BigInt(balances.paid_out)+BigInt(balances.payout_fee)!==BigInt(payouts.paid)) differences.push('paid_payout_mismatch');
      let pending=0n, blocked=0n, available=0n;
      const debt=-BigInt(balances.debt);
      for (const [order,b] of await orderBalances(m,seller)) {
        blocked+=b.reserved;
        if (await orderHasSettlementHold(m,order)) blocked+=b.pending+b.available;
        else { pending+=b.pending; available+=b.available; }
      }
      available=available>debt ? available-debt : 0n;
      return { sellerId: seller, currency: account.currency, balances, payoutTotals: payouts, differences,
        settlement: { pending: pending.toString(), blocked: blocked.toString(), available: available.toString(), debt: debt.toString() } };
    });
  }
}
