import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

/** Read-only projections. A writer must lock balances and re-read before changing stock. */
@Injectable()
export class InventoryReservationReader {
  async balanceAvailability(manager: EntityManager, warehouseId: string, variantId: string):
    Promise<{ onHand: bigint; reserved: bigint; available: bigint } | null> {
    const [row] = await manager.query(
      "SELECT b.on_hand_quantity, coalesce(sum(r.remaining_quantity),0)::text AS reserved " +
      "FROM warehouse_inventories b LEFT JOIN inventory_reservation_items r " +
      "ON r.warehouse_id=b.warehouse_id AND r.variant_id=b.variant_id " +
      "AND r.remaining_quantity > 0 AND r.status IN ('payment_pending','confirmed','partially_settled') " +
      "WHERE b.warehouse_id=$1 AND b.variant_id=$2 GROUP BY b.id,b.on_hand_quantity",
      [warehouseId, variantId],
    ) as Array<{ on_hand_quantity: number; reserved: string }>;
    if (!row) return null;
    const onHand = BigInt(row.on_hand_quantity);
    const reserved = BigInt(row.reserved);
    return { onHand, reserved, available: onHand - reserved };
  }

  /** Discovery only. The worker must lock and recheck the parent before any transition. */
  async expiredPaymentCandidates(manager: EntityManager, limit: number): Promise<string[]> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new RangeError('Invalid candidate limit');
    const rows = await manager.query(
      "SELECT p.id FROM parent_orders p WHERE p.order_status='awaiting_payment' " +
      "AND p.payment_status IN ('pending','processing','failed','reconciliation_required') AND p.payment_expires_at <= statement_timestamp() " +
      "AND EXISTS (SELECT 1 FROM inventory_reservations r WHERE r.parent_order_id=p.id AND r.status='payment_pending') " +
      "ORDER BY p.payment_expires_at,p.id LIMIT $1", [limit],
    ) as Array<{ id: string }>;
    return rows.map((row) => row.id);
  }
}
