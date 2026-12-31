import { ConflictException, Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { lockCategoryAncestors } from '../../products/categories/category-locking.js';
import { assertBalanceCoversReservations } from './reservations/reservation-balance-guard.js';

type RestockLine = { orderItemId: string; productId: string; variantId: string; quantity: number };

/** Called within the return inspection transaction after locking the parent and seller order. */
@Injectable()
export class ReturnRestockService {
  async restock(m: EntityManager, sellerId: string, warehouseId: string, returnId: string, actorId: string, lines: RestockLine[]) {
    if (!m.queryRunner?.isTransactionActive) throw new Error('Return restock requires a transaction');
    if (!lines.length) return;
    const [warehouse] = await m.query('SELECT seller_id,is_active FROM warehouses WHERE id=$1 FOR UPDATE', [warehouseId]) as Array<{ seller_id: string; is_active: boolean }>;
    if (!warehouse || warehouse.seller_id !== sellerId || !warehouse.is_active) throw new ConflictException('Return warehouse is unavailable');
    const productIds = [...new Set(lines.map((l) => l.productId))].sort();
    const before = await m.query('SELECT id,category_id,seller_id FROM products WHERE id=ANY($1::uuid[]) ORDER BY id', [productIds]) as Array<{ id: string; category_id: string; seller_id: string }>;
    if (before.length !== productIds.length || before.some((p) => p.seller_id !== sellerId)) throw new ConflictException('Return product does not belong to seller');
    await lockCategoryAncestors(m,before.map((p) => p.category_id));
    const products = await m.query('SELECT id,category_id,seller_id FROM products WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [productIds]) as typeof before;
    if (products.some((p,i) => p.category_id !== before[i].category_id || p.seller_id !== sellerId)) throw new ConflictException('Return product changed');
    const variants = await m.query('SELECT id,product_id,inventory_source FROM product_variants WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',
      [[...new Set(lines.map((l) => l.variantId))].sort()]) as Array<{ id: string; product_id: string; inventory_source: string }>;
    if (lines.some((l) => !variants.some((v) => v.id===l.variantId && v.product_id===l.productId && v.inventory_source==='warehouse'))) {
      throw new ConflictException('Return variant is unavailable');
    }
    for (const v of variants) await m.query(`INSERT INTO warehouse_inventories (warehouse_id,variant_id,on_hand_quantity)
      VALUES ($1,$2,0) ON CONFLICT(warehouse_id,variant_id) DO NOTHING`, [warehouseId,v.id]);
    const balances = await m.query(`SELECT id,variant_id,on_hand_quantity FROM warehouse_inventories
      WHERE warehouse_id=$1 AND variant_id=ANY($2::uuid[]) ORDER BY variant_id FOR UPDATE`, [warehouseId,variants.map((v) => v.id)]) as Array<{ id: string; variant_id: string; on_hand_quantity: number }>;
    if (balances.length !== variants.length) throw new ConflictException('Return stock balance missing');
    for (const line of [...lines].sort((a,b) => a.variantId.localeCompare(b.variantId) || a.orderItemId.localeCompare(b.orderItemId))) {
      const balance = balances.find((b) => b.variant_id===line.variantId)!;
      const after = balance.on_hand_quantity + line.quantity;
      if (!Number.isSafeInteger(after) || after > 2147483647) throw new ConflictException('Return stock exceeds balance limit');
      await assertBalanceCoversReservations(m,warehouseId,line.variantId,after);
      await m.query('UPDATE warehouse_inventories SET on_hand_quantity=$2,updated_at=clock_timestamp() WHERE id=$1', [balance.id,after]);
      await m.query(`INSERT INTO inventory_movements (warehouse_id,variant_id,movement_type,quantity_delta,quantity_before,quantity_after,
        actor_user_id,source_reference,idempotency_key) VALUES ($1,$2,'return_restock',$3,$4,$5,$6,$7,$8)`,
      [warehouseId,line.variantId,line.quantity,balance.on_hand_quantity,after,actorId,'return:' + returnId,'return-restock:' + returnId + ':' + line.orderItemId]);
      balance.on_hand_quantity = after;
    }
  }
}
