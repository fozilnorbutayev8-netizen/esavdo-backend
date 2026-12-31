import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { ParentOrderStatus } from './parent-order.entity.js';
import type { SellerCancellationStatus, SellerFulfillmentStatus } from './seller-order.entity.js';

export interface ChildProjection {
  fulfillmentStatus: SellerFulfillmentStatus;
  items: Array<{ quantity: number; cancelledQuantity: number; completedQuantity: number }>;
}

export function projectParentStatus(children: ChildProjection[]): ParentOrderStatus {
  if (!children.length || children.some((child) => !child.items.length)) {
    throw new Error('Parent projection requires seller orders with items');
  }
  if (children.every((child) => child.fulfillmentStatus === 'awaiting_payment')) return 'awaiting_payment';
  if (children.every((child) => child.fulfillmentStatus === 'cancelled')) return 'cancelled';
  const items = children.flatMap((child) => child.items);
  const cancelled = items.some((item) => item.cancelledQuantity > 0);
  if (!cancelled && children.every((child) => child.fulfillmentStatus === 'completed')) return 'completed';
  if (items.some((item) => item.completedQuantity > 0)) return 'partially_completed';
  if (cancelled && items.some((item) => item.quantity > item.cancelledQuantity + item.completedQuantity)) {
    return 'partially_cancelled';
  }
  return 'in_progress';
}

export function sellerOrderSummary(
  status: SellerFulfillmentStatus, cancellation: SellerCancellationStatus, items: ChildProjection['items'],
): SellerFulfillmentStatus | 'partially_cancelled' | 'partially_completed' {
  if (cancellation === 'partial') {
    return items.every((item) => item.completedQuantity === item.quantity - item.cancelledQuantity)
      ? 'partially_completed' : 'partially_cancelled';
  }
  return status;
}

@Injectable()
export class OrderProjectionService {
  /** Call inside the payment transaction after the parent has been marked paid. */
  async activateAfterFullPayment(manager: EntityManager, parentId: string): Promise<number> {
    this.requireTransaction(manager);
    const parent = await this.lockParent(manager, parentId);
    if (parent.payment_status !== 'paid' || !parent.paid_at) {
      throw new ConflictException('Verified full payment is required');
    }
    await this.lockChildren(manager, parentId);
    const rows = await manager.query(`WITH updated AS (UPDATE seller_orders s
      SET fulfillment_status='awaiting_seller_confirmation',
        seller_response_deadline_at=p.paid_at + interval '30 minutes',
        version=s.version+1,updated_at=now()
      FROM parent_orders p
      WHERE s.parent_order_id=p.id AND p.id=$1 AND s.fulfillment_status='awaiting_payment' RETURNING s.id)
      SELECT id FROM updated`,
    [parentId]) as Array<{ id: string }>;
    await this.recomputeParent(manager, parentId);
    return rows.length;
  }

  /** Recompute from fulfillment and item counters while holding the parent lock. */
  async recomputeParent(manager: EntityManager, parentId: string): Promise<ParentOrderStatus> {
    this.requireTransaction(manager);
    await this.lockParent(manager, parentId);
    const children = await this.lockChildren(manager, parentId);
    const rows = await manager.query(`SELECT i.seller_order_id,i.quantity,i.cancelled_quantity,i.completed_quantity
      FROM order_items i JOIN seller_orders s ON s.id=i.seller_order_id
      WHERE s.parent_order_id=$1 ORDER BY i.id FOR UPDATE OF i`, [parentId]) as Array<{
        seller_order_id: string; quantity: number; cancelled_quantity: number; completed_quantity: number;
      }>;
    const projection = projectParentStatus(children.map((child) => ({
      fulfillmentStatus: child.fulfillment_status,
      items: rows.filter((row) => row.seller_order_id === child.id).map((row) => ({
        quantity: row.quantity, cancelledQuantity: row.cancelled_quantity, completedQuantity: row.completed_quantity,
      })),
    })));
    await manager.query(`UPDATE parent_orders SET order_status=$2,version=version+1,updated_at=now()
      WHERE id=$1 AND order_status IS DISTINCT FROM $2`, [parentId, projection]);
    return projection;
  }

  /** Project shipment progress from the mutually exclusive order-item quantity buckets. */
  async recomputeShipmentProgress(manager: EntityManager, sellerId: string): Promise<void> {
    this.requireTransaction(manager);
    const [totals] = await manager.query(`SELECT coalesce(sum(remaining_unshipped_quantity),0) AS remaining,
      coalesce(sum(shipped_not_delivered_quantity),0) AS shipping,
      coalesce(sum(delivered_pending_completion_quantity+completed_quantity),0) AS delivered
      FROM order_items WHERE seller_order_id=$1`, [sellerId]) as Array<{ remaining: string; shipping: string; delivered: string }>;
    const status = BigInt(totals.remaining) > 0n ? 'partially_shipped'
      : BigInt(totals.shipping) === 0n ? 'delivered' : BigInt(totals.delivered) > 0n ? 'partially_delivered' : 'shipped';
    await manager.query(`UPDATE seller_orders SET fulfillment_status=$2,version=version+1,updated_at=clock_timestamp()
      WHERE id=$1 AND fulfillment_status IS DISTINCT FROM $2`, [sellerId,status]);
  }

  /** Verify immutable order snapshots against the accepted quote before checkout commits. */
  async verifyOrderAmounts(manager: EntityManager, parentId: string): Promise<void> {
    this.requireTransaction(manager);
    await this.lockParent(manager, parentId);
    await this.lockChildren(manager, parentId);
    await manager.query(`SELECT i.id FROM order_items i JOIN seller_orders s ON s.id=i.seller_order_id
      WHERE s.parent_order_id=$1 ORDER BY i.id FOR UPDATE OF i`, [parentId]);
    const [result] = await manager.query(`WITH parent AS (
        SELECT * FROM parent_orders WHERE id=$1
      ), expected AS (
        SELECT q.seller_profile_id,q.product_id,q.variant_id,q.requested_quantity AS quantity,
          q.product_name_snapshot,q.variant_name_snapshot,q.sku_snapshot,q.attributes_snapshot,
          q.current_unit_price AS unit_price,q.gross_line_amount,q.marketplace_discount_amount,
          q.seller_discount_amount,q.net_line_amount
        FROM parent p JOIN checkout_consent_items c ON c.consent_id=p.accepted_consent_id AND c.selected
        JOIN checkout_quote_items q ON q.id=c.quote_item_id
      ), actual AS (
        SELECT i.seller_profile_id,i.product_id,i.variant_id,i.quantity,
          i.product_name_snapshot,i.variant_name_snapshot,i.sku_snapshot,i.attributes_snapshot,
          i.unit_price_snapshot AS unit_price,i.gross_line_amount,i.marketplace_discount_amount,
          i.seller_discount_amount,i.net_line_amount
        FROM order_items i JOIN seller_orders s ON s.id=i.seller_order_id WHERE s.parent_order_id=$1
      ), differences AS (
        (SELECT * FROM expected EXCEPT ALL SELECT * FROM actual)
        UNION ALL (SELECT * FROM actual EXCEPT ALL SELECT * FROM expected)
      ), seller_totals AS (
        SELECT s.id,s.seller_profile_id,s.items_subtotal_amount,s.discount_amount,s.delivery_amount,
          coalesce(sum(i.net_line_amount),0) AS actual_items, coalesce(sum(i.discount_amount),0) AS actual_discount
        FROM seller_orders s LEFT JOIN order_items i ON i.seller_order_id=s.id
        WHERE s.parent_order_id=$1 GROUP BY s.id
      )
      SELECT EXISTS (SELECT 1 FROM differences) OR NOT EXISTS (SELECT 1 FROM seller_totals)
        OR EXISTS (
          SELECT 1 FROM seller_totals s CROSS JOIN parent p
          WHERE NOT EXISTS (SELECT 1 FROM order_items i WHERE i.seller_order_id=s.id)
            OR s.items_subtotal_amount <> s.actual_items OR s.discount_amount <> s.actual_discount
            OR s.delivery_amount <> coalesce((
              SELECT sum(sh.delivery_fee) FROM checkout_quote_shipments sh
              WHERE sh.quote_id=p.accepted_quote_id AND sh.seller_profile_id=s.seller_profile_id
                AND EXISTS (SELECT 1 FROM checkout_quote_shipment_items a
                  JOIN checkout_consent_items ci ON ci.quote_item_id=a.quote_item_id
                  WHERE a.quote_shipment_id=sh.id AND ci.consent_id=p.accepted_consent_id AND ci.selected)
            ),0)
        ) OR EXISTS (
          SELECT 1 FROM parent p WHERE
            p.items_subtotal_amount <> (SELECT coalesce(sum(items_subtotal_amount),0) FROM seller_totals)
            OR p.discount_amount <> (SELECT coalesce(sum(discount_amount),0) FROM seller_totals)
            OR p.delivery_amount <> (SELECT coalesce(sum(delivery_amount),0) FROM seller_totals)
        ) AS mismatch`, [parentId]) as Array<{ mismatch: boolean }>;
    if (result.mismatch) throw new ConflictException('Order snapshots or totals do not match accepted evidence');
  }

  private requireTransaction(manager: EntityManager) {
    if (!manager.queryRunner?.isTransactionActive) throw new Error('Order projection requires an active transaction');
  }

  private async lockParent(manager: EntityManager, id: string) {
    const [parent] = await manager.query(
      'SELECT id,payment_status,paid_at FROM parent_orders WHERE id=$1 FOR UPDATE', [id],
    ) as Array<{ id: string; payment_status: string; paid_at: Date | null }>;
    if (!parent) throw new NotFoundException('Parent order not found');
    return parent;
  }

  private async lockChildren(manager: EntityManager, parentId: string) {
    const sellers = await manager.query(
      'SELECT seller_profile_id FROM seller_orders WHERE parent_order_id=$1 ORDER BY seller_profile_id', [parentId],
    ) as Array<{ seller_profile_id: string }>;
    if (sellers.length) {
      await manager.query('SELECT id FROM seller_profiles WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',
        [sellers.map((seller) => seller.seller_profile_id)]);
    }
    return await manager.query(
      'SELECT id,fulfillment_status FROM seller_orders WHERE parent_order_id=$1 ORDER BY id FOR UPDATE', [parentId],
    ) as Array<{ id: string; fulfillment_status: SellerFulfillmentStatus }>;
  }
}
