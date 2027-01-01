import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

export type LedgerBucket = 'pending' | 'available' | 'reserved' | 'paid_out' | 'payout_fee' | 'debt';
export type MovementKind = 'release' | 'reserve' | 'paid' | 'failed' | 'cancelled' | 'debt_offset';
export type LedgerLeg = { bucket: LedgerBucket; direction: 'credit' | 'debit'; amount: bigint };
export type OrderBalances = Record<LedgerBucket, bigint>;

export async function orderBalances(m: EntityManager, seller: string): Promise<Map<string,OrderBalances>> {
  const rows = await m.query(`SELECT coalesce(c.seller_order_id,v.seller_order_id) AS order_id,e.bucket,
    sum(CASE WHEN e.direction='credit' THEN e.amount ELSE -e.amount END) AS amount
    FROM seller_ledger_entries e LEFT JOIN seller_ledger_calculations c ON c.id=e.calculation_id
    LEFT JOIN seller_ledger_movements v ON v.id=e.movement_id WHERE e.seller_profile_id=$1
    GROUP BY coalesce(c.seller_order_id,v.seller_order_id),e.bucket`, [seller]) as Array<{ order_id: string; bucket: LedgerBucket; amount: string }>;
  const result = new Map<string,OrderBalances>();
  for (const row of rows) {
    const b = result.get(row.order_id) ?? { pending: 0n, available: 0n, reserved: 0n, paid_out: 0n, payout_fee: 0n, debt: 0n };
    b[row.bucket]=BigInt(row.amount);
    result.set(row.order_id,b);
  }
  return result;
}

export async function moveLedger(m: EntityManager, seller: string, order: string, kind: MovementKind,
  payout: string | null, legs: LedgerLeg[]) {
  if (legs.some((l) => l.amount<0n) || legs.reduce((s,l) => s+(l.direction==='credit' ? l.amount : -l.amount),0n)!==0n) {
    throw new ConflictException('Ledger movement does not balance');
  }
  const [movement] = await m.query(`INSERT INTO seller_ledger_movements
    (seller_profile_id,seller_order_id,payout_id,kind) VALUES ($1,$2,$3,$4) RETURNING id`,
  [seller,order,payout,kind]) as Array<{ id: string }>;
  for (const leg of legs.filter((l) => l.amount>0n)) {
    await m.query(`INSERT INTO seller_ledger_entries (seller_profile_id,movement_id,bucket,direction,amount)
      VALUES ($1,$2,$3,$4,$5)`, [seller,movement.id,leg.bucket,leg.direction,leg.amount.toString()]);
  }
}

/** Return/dispute writers and refund writers hold the parent order lock. */
export async function orderHasSettlementHold(m: EntityManager, order: string): Promise<boolean> {
  const [row] = await m.query(`SELECT EXISTS(SELECT 1 FROM return_requests WHERE seller_order_id=$1 AND status NOT IN ('withdrawn','resolved'))
    OR EXISTS(SELECT 1 FROM return_disputes d JOIN return_requests r ON r.id=d.return_request_id
      WHERE r.seller_order_id=$1 AND d.status<>'resolved')
    OR EXISTS(SELECT 1 FROM refunds f WHERE f.seller_order_id=$1 AND
      (f.status<>'succeeded' OR (f.reason IN ('seller_rejected','seller_timeout','return') AND NOT EXISTS
        (SELECT 1 FROM seller_ledger_calculations c WHERE c.refund_id=f.id)))) AS held`, [order]) as Array<{ held: boolean }>;
  return row.held;
}
