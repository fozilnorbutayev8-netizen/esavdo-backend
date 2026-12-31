import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { InventoryReservationService } from '../inventory/reservations/inventory-reservation.service.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { OrderProjectionService } from './order-projection.service.js';

type Shipment = { id: string; parent_order_id: string; seller_order_id: string; warehouse_id: string;
  delivery_mode: string; status: string; courier_reference: string | null; live: boolean };
type Item = { order_item_id: string; reservation_item_id: string; quantity: number };

/** Shipment plans inherit the accepted quote. Commands are called by trusted logistics orchestration. */
@Injectable()
export class ShipmentAllocationService {
  constructor(private readonly db: DataSource, private readonly reservations: InventoryReservationService,
    private readonly projection: OrderProjectionService, private readonly outbox: OutboxService) {}

  async plan(m: EntityManager, sellerOrderId: string): Promise<void> {
    if (!m.queryRunner?.isTransactionActive) throw new Error('Shipment planning requires a transaction');
    const [scope] = await m.query(`SELECT s.id,s.parent_order_id,s.seller_profile_id,s.fulfillment_status,
      p.accepted_quote_id,p.accepted_consent_id FROM seller_orders s JOIN parent_orders p ON p.id=s.parent_order_id
      WHERE s.id=$1 FOR UPDATE OF p,s`, [sellerOrderId]) as Array<{
        id: string; parent_order_id: string; seller_profile_id: string; fulfillment_status: string;
        accepted_quote_id: string; accepted_consent_id: string;
      }>;
    if (!scope || scope.fulfillment_status !== 'ready_to_ship') throw new ConflictException('Seller order is not ready');
    const quotes = await m.query(`SELECT q.id,q.warehouse_id,q.delivery_mode,to_jsonb(q)::text AS snapshot
      FROM checkout_quote_shipments q WHERE q.quote_id=$1 AND q.seller_profile_id=$2
      AND EXISTS (SELECT 1 FROM checkout_quote_shipment_items a JOIN checkout_consent_items c ON c.quote_item_id=a.quote_item_id
        WHERE a.quote_shipment_id=q.id AND c.consent_id=$3 AND c.selected) ORDER BY q.id`,
    [scope.accepted_quote_id,scope.seller_profile_id,scope.accepted_consent_id]) as Array<{
      id: string; warehouse_id: string; delivery_mode: string; snapshot: string;
    }>;
    if (!quotes.length) throw new ConflictException('Accepted shipment plan missing');
    for (const q of quotes) {
      const [shipment] = await m.query(`INSERT INTO shipments
        (parent_order_id,seller_order_id,seller_profile_id,warehouse_id,quote_id,quote_shipment_id,delivery_mode,quote_snapshot)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb) ON CONFLICT(quote_shipment_id) DO NOTHING RETURNING id`,
      [scope.parent_order_id,scope.id,scope.seller_profile_id,q.warehouse_id,scope.accepted_quote_id,q.id,q.delivery_mode,
        q.snapshot]) as Array<{ id: string }>;
      if (!shipment) continue;
      const lines = await m.query(`SELECT a.quantity,i.id AS order_item_id,i.product_id,i.variant_id,r.id AS reservation_item_id
        FROM checkout_quote_shipment_items a JOIN checkout_quote_items qi ON qi.id=a.quote_item_id
        JOIN checkout_consent_items c ON c.quote_item_id=qi.id AND c.consent_id=$2 AND c.selected
        JOIN order_items i ON i.seller_order_id=$3 AND i.product_id=qi.product_id AND i.variant_id=qi.variant_id
        JOIN inventory_reservation_items r ON r.order_item_id=i.id AND r.warehouse_id=$4
        WHERE a.quote_shipment_id=$1 ORDER BY i.id`,
      [q.id,scope.accepted_consent_id,scope.id,q.warehouse_id]) as Array<Item & { product_id: string; variant_id: string }>;
      const [expected] = await m.query(`SELECT count(*) AS n FROM checkout_quote_shipment_items a
        JOIN checkout_consent_items c ON c.quote_item_id=a.quote_item_id AND c.consent_id=$2 AND c.selected
        WHERE a.quote_shipment_id=$1`, [q.id,scope.accepted_consent_id]) as Array<{ n: string }>;
      if (!lines.length || lines.length !== Number(expected.n) || new Set(lines.map((l) => l.order_item_id)).size !== lines.length) {
        throw new ConflictException('Shipment allocation does not match order reservations');
      }
      for (const line of lines) {
        await m.query(`INSERT INTO shipment_items
          (shipment_id,seller_order_id,order_item_id,product_id,variant_id,reservation_item_id,quantity)
          VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [shipment.id,scope.id,line.order_item_id,line.product_id,line.variant_id,line.reservation_item_id,line.quantity]);
      }
      await m.query("INSERT INTO shipment_events (shipment_id,action) VALUES ($1,'created')", [shipment.id]);
    }
    const [balance] = await m.query(`SELECT NOT EXISTS (
      SELECT 1 FROM inventory_reservation_items r WHERE r.seller_order_id=$1 AND r.reserved_quantity <>
        coalesce((SELECT sum(i.quantity) FROM shipment_items i WHERE i.reservation_item_id=r.id),0)
      ) AS valid`, [scope.id]) as Array<{ valid: boolean }>;
    if (!balance.valid) throw new ConflictException('Shipment quantities do not match reserved quantities');
  }

  async assign(shipmentId: string, courierReference: string): Promise<void> {
    if (!isUUID(shipmentId) || typeof courierReference !== 'string' || !courierReference.trim() || courierReference.length > 160) {
      throw new ConflictException('Invalid shipment assignment');
    }
    const ref = courierReference.trim();
    await this.db.transaction('READ COMMITTED', async (m) => {
      const s = await this.lock(m,shipmentId);
      if (s.status === 'assigned' && s.courier_reference === ref) return;
      if (s.status !== 'pending' || s.delivery_mode !== 'marketplace_courier') throw new ConflictException('Shipment cannot be assigned');
      await m.query("UPDATE shipments SET status='assigned',courier_reference=$2,pickup_deadline_at=clock_timestamp()+interval '2 hours'," +
        'updated_at=clock_timestamp() WHERE id=$1', [s.id,ref]);
      const [assignment] = await m.query(`INSERT INTO courier_assignments (shipment_id,courier_reference,status,pickup_deadline_at)
        SELECT id,$2,'assigned',pickup_deadline_at FROM shipments WHERE id=$1 RETURNING id`, [s.id,ref]) as Array<{ id: string }>;
      await m.query("INSERT INTO shipment_events (shipment_id,action,courier_reference) VALUES ($1,'assigned',$2)", [s.id,ref]);
      await this.outbox.enqueue(m,{ eventType: 'shipment.assigned', aggregateType: 'parent_order',
        aggregateId: s.parent_order_id, aggregateVersion: 1, idempotencyKey: 'shipment:assigned:' + assignment.id, payload: { referenceId: s.id } });
    });
  }

  async courierDecision(shipmentId: string, courierReference: string, accepted: boolean): Promise<void> {
    if (!isUUID(shipmentId) || typeof courierReference !== 'string' || !courierReference.trim() || typeof accepted !== 'boolean') {
      throw new ConflictException('Invalid courier decision');
    }
    await this.db.transaction('READ COMMITTED', async (m) => {
      const s = await this.lock(m,shipmentId);
      const ref = courierReference.trim();
      if (s.courier_reference !== ref || !s.live) throw new ConflictException('Courier assignment is no longer active');
      if (accepted && s.status === 'accepted') return;
      if (s.status !== 'assigned') throw new ConflictException('Courier assignment is not pending');
      if (accepted) {
        await m.query("UPDATE courier_assignments SET status='accepted',updated_at=clock_timestamp() WHERE shipment_id=$1 AND status='assigned'", [s.id]);
        await m.query("UPDATE shipments SET status='accepted',updated_at=clock_timestamp() WHERE id=$1", [s.id]);
        await m.query("INSERT INTO shipment_events (shipment_id,action,courier_reference) VALUES ($1,'accepted',$2)", [s.id,ref]);
      } else await this.returnToPool(m,s,'rejected');
    });
  }

  async expireAssignments(limit = 20): Promise<{ expired: number; errors: number }> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new RangeError('Invalid assignment batch size');
    const rows = await this.db.query(`SELECT id FROM shipments WHERE status IN ('assigned','accepted')
      AND pickup_deadline_at<=clock_timestamp() ORDER BY pickup_deadline_at,id LIMIT $1`, [limit]) as Array<{ id: string }>;
    let expired = 0, errors = 0;
    for (const row of rows) {
      try {
        const changed = await this.db.transaction('READ COMMITTED', async (m) => {
          const s = await this.lock(m,row.id);
          if (!['assigned','accepted'].includes(s.status) || s.live) return false;
          await this.returnToPool(m,s,'expired');
          return true;
        });
        if (changed) expired++;
      } catch { errors++; }
    }
    return { expired, errors };
  }

  private async returnToPool(m: EntityManager, s: Shipment, action: 'rejected' | 'expired') {
    const [assignment] = await m.query(`WITH changed AS (UPDATE courier_assignments SET status=$2,updated_at=clock_timestamp()
      WHERE shipment_id=$1 AND status IN ('assigned','accepted') RETURNING id) SELECT id FROM changed`,
    [s.id,action]) as Array<{ id: string }>;
    if (!assignment) throw new ConflictException('Active courier assignment missing');
    await m.query("UPDATE shipments SET status='pending',courier_reference=NULL,pickup_deadline_at=NULL,updated_at=clock_timestamp() WHERE id=$1", [s.id]);
    await m.query('INSERT INTO shipment_events (shipment_id,action,courier_reference) VALUES ($1,$2,$3)', [s.id,action,s.courier_reference]);
    await this.outbox.enqueue(m,{ eventType: 'shipment.assignment_released', aggregateType: 'parent_order',
      aggregateId: s.parent_order_id, aggregateVersion: 1, idempotencyKey: 'shipment:assignment-released:' + assignment.id,
      payload: { referenceId: s.id } });
  }

  async pickup(shipmentId: string): Promise<void> {
    if (!isUUID(shipmentId)) throw new ConflictException('Invalid shipment');
    await this.db.transaction('READ COMMITTED', async (m) => {
      const [scope] = await m.query('SELECT parent_order_id FROM shipments WHERE id=$1', [shipmentId]) as Array<{ parent_order_id: string }>;
      if (!scope) throw new NotFoundException('Shipment not found');
      const items = await m.query('SELECT order_item_id,reservation_item_id,quantity FROM shipment_items WHERE shipment_id=$1 ' +
        'ORDER BY reservation_item_id', [shipmentId]) as Item[];
      if (!items.length) throw new ConflictException('Shipment items missing');
      const prepared = [];
      for (const item of items) {
        prepared.push(await this.reservations.prepare(m,{ type: 'consume', parentOrderId: scope.parent_order_id,
          allocationId: item.reservation_item_id, quantity: item.quantity, operationKey: 'shipment:pickup:' + shipmentId + ':' + item.reservation_item_id,
          correlationId: shipmentId }));
      }
      const s = await this.lock(m,shipmentId);
      if (s.status === 'picked_up') return;
      if ((s.delivery_mode === 'marketplace_courier' && (s.status !== 'accepted' || !s.live)) ||
        (s.delivery_mode === 'seller_delivery' && s.status !== 'pending')) throw new ConflictException('Shipment cannot be picked up');
      const [order] = await m.query('SELECT fulfillment_status FROM seller_orders WHERE id=$1', [s.seller_order_id]) as Array<{ fulfillment_status: string }>;
      if (!['ready_to_ship','partially_shipped'].includes(order.fulfillment_status)) throw new ConflictException('Seller order is not ready');
      for (const p of prepared) await this.reservations.applyPrepared(m,p);
      for (const item of items) {
        const changed = await m.query(`WITH changed AS (UPDATE order_items SET remaining_unshipped_quantity=remaining_unshipped_quantity-$2,
          shipped_not_delivered_quantity=shipped_not_delivered_quantity+$2 WHERE id=$1 AND remaining_unshipped_quantity>=$2
          RETURNING id) SELECT id FROM changed`, [item.order_item_id,item.quantity]) as unknown[];
        if (!changed.length) throw new ConflictException('Shipment quantity exceeds remaining quantity');
      }
      await m.query(`UPDATE seller_orders SET fulfillment_status=CASE WHEN EXISTS (
        SELECT 1 FROM order_items WHERE seller_order_id=$1 AND remaining_unshipped_quantity>0)
        THEN 'partially_shipped' ELSE 'shipped' END,version=version+1,updated_at=clock_timestamp() WHERE id=$1`,
      [s.seller_order_id]);
      await m.query("UPDATE shipments SET status='picked_up',picked_up_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1", [s.id]);
      if (s.delivery_mode === 'marketplace_courier') {
        await m.query("UPDATE courier_assignments SET status='picked_up',updated_at=clock_timestamp() WHERE shipment_id=$1 AND status='accepted'", [s.id]);
      }
      await m.query("INSERT INTO shipment_events (shipment_id,action,courier_reference) VALUES ($1,'picked_up',$2)", [s.id,s.courier_reference]);
      await this.projection.recomputeParent(m,s.parent_order_id);
      await this.outbox.enqueue(m,{ eventType: 'shipment.picked_up', aggregateType: 'parent_order',
        aggregateId: s.parent_order_id, aggregateVersion: 1, idempotencyKey: 'shipment:pickup:' + s.id, payload: { referenceId: s.id } });
    });
  }

  private async lock(m: EntityManager, id: string): Promise<Shipment> {
    const [scope] = await m.query('SELECT parent_order_id FROM shipments WHERE id=$1', [id]) as Array<{ parent_order_id: string }>;
    if (!scope) throw new NotFoundException('Shipment not found');
    await m.query('SELECT id FROM parent_orders WHERE id=$1 FOR UPDATE', [scope.parent_order_id]);
    await m.query('SELECT id FROM shipments WHERE id=$1 FOR UPDATE', [id]);
    const [s] = await m.query('SELECT *,pickup_deadline_at>clock_timestamp() AS live FROM shipments WHERE id=$1', [id]) as Shipment[];
    return s;
  }
}
