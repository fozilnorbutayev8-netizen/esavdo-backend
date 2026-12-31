import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

/** Read after locking the balance. READ COMMITTED gives a fresh snapshot after any lock wait. */
export async function activeReservedQuantity(manager: EntityManager, warehouseId: string, variantId: string): Promise<bigint> {
  const [row] = await manager.query(
    "SELECT coalesce(sum(remaining_quantity),0)::text AS reserved, current_setting('transaction_isolation') AS isolation " +
    "FROM inventory_reservation_items WHERE warehouse_id=$1 AND variant_id=$2 AND remaining_quantity > 0 " +
    "AND status IN ('payment_pending','confirmed','partially_settled')",
    [warehouseId, variantId],
  ) as Array<{ reserved: string; isolation: string }>;
  if (!row || row.isolation !== 'read committed') throw new Error('Reservation writes require READ COMMITTED isolation');
  return BigInt(row.reserved);
}

/** The caller must already hold the matching warehouse inventory row lock. */
export async function assertBalanceCoversReservations(
  manager: EntityManager, warehouseId: string, variantId: string, newOnHand: number,
): Promise<void> {
  if (BigInt(newOnHand) < await activeReservedQuantity(manager, warehouseId, variantId)) {
    throw new ConflictException('Qoldiq faol rezervlardan kam bo‘lishi mumkin emas');
  }
}
