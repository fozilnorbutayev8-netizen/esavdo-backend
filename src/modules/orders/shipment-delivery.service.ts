import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { OutboxService } from '../outbox/outbox.service.js';
import { enqueueNotification } from '../notifications/notification-events.js';
import { orderHasSettlementHold } from '../payments/seller-ledger-movements.js';
import { OrderProjectionService } from './order-projection.service.js';

export type DeliveryEvidence = {
  shipmentId: string;
  reference: string;
  kind: 'buyer_confirmation' | 'admin_alternative';
};

/** Business evidence is supplied by the connected delivery workflow. */
export abstract class DeliveryEvidenceReader {
  abstract confirmed(shipmentId: string, reference: string): Promise<DeliveryEvidence | null>;
}

@Injectable()
export class UnconfiguredDeliveryEvidenceReader extends DeliveryEvidenceReader {
  async confirmed(): Promise<null> { return null; }
}

/** A clearance decision must include open returns, disputes and settlement holds. */
export abstract class CompletionClearance {
  abstract isClear(manager: EntityManager, parentId: string, sellerId: string): Promise<boolean>;
}

@Injectable()
export class UnconfiguredCompletionClearance extends CompletionClearance {
  async isClear(): Promise<boolean> { return false; }
}

@Injectable()
export class LedgerCompletionClearance extends CompletionClearance {
  async isClear(m: EntityManager, _parentId: string, sellerOrderId: string): Promise<boolean> {
    return !await orderHasSettlementHold(m,sellerOrderId);
  }
}

type ShipmentScope = { id: string; parent_order_id: string; seller_order_id: string; status: string; courier_reference: string | null };

@Injectable()
export class ShipmentDeliveryService {
  private completionCursor: string | null = null;
  constructor(private readonly db: DataSource, private readonly projection: OrderProjectionService,
    private readonly outbox: OutboxService, private readonly evidence: DeliveryEvidenceReader,
    private readonly clearance: CompletionClearance) {}

  async markInTransit(id: string): Promise<void> {
    this.requireId(id);
    await this.db.transaction('READ COMMITTED', async (m) => {
      const s = await this.lock(m,id);
      if (['in_transit','delivered'].includes(s.status)) return;
      if (s.status !== 'picked_up') throw new ConflictException('Shipment has not been picked up');
      await m.query("UPDATE shipments SET status='in_transit',in_transit_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1", [id]);
      await m.query("INSERT INTO shipment_events (shipment_id,action,courier_reference) VALUES ($1,'in_transit',$2)", [id,s.courier_reference]);
      await this.enqueue(m,s,'shipment.in_transit','shipment:transit:');
    });
  }

  async confirm(id: string, reference: string): Promise<void> {
    this.requireId(id);
    if (typeof reference !== 'string' || !reference.trim() || reference.trim().length > 160) {
      throw new ConflictException('Invalid delivery evidence reference');
    }
    const ref = reference.trim();
    const proof = await this.evidence.confirmed(id,ref);
    if (!proof || proof.shipmentId !== id || proof.reference !== ref ||
      !['buyer_confirmation','admin_alternative'].includes(proof.kind)) throw new ConflictException('Delivery evidence is unavailable');
    await this.db.transaction('READ COMMITTED', async (m) => {
      const s = await this.lock(m,id);
      if (s.status === 'delivered') {
        const [previous] = await m.query('SELECT evidence_reference,evidence_kind FROM shipment_delivery_evidence WHERE shipment_id=$1', [id]) as Array<{ evidence_reference: string; evidence_kind: string }>;
        if (previous?.evidence_reference !== ref || previous.evidence_kind !== proof.kind) throw new ConflictException('Delivery evidence differs');
        return;
      }
      if (!['picked_up','in_transit'].includes(s.status)) throw new ConflictException('Shipment is not in delivery');
      const items = await m.query('SELECT order_item_id,quantity FROM shipment_items WHERE shipment_id=$1 ORDER BY order_item_id', [id]) as Array<{ order_item_id: string; quantity: number }>;
      if (!items.length) throw new ConflictException('Shipment items missing');
      for (const item of items) {
        const changed = await m.query(`WITH changed AS (UPDATE order_items
          SET shipped_not_delivered_quantity=shipped_not_delivered_quantity-$2,
            delivered_pending_completion_quantity=delivered_pending_completion_quantity+$2
          WHERE id=$1 AND shipped_not_delivered_quantity>=$2 RETURNING id) SELECT id FROM changed`, [item.order_item_id,item.quantity]) as unknown[];
        if (!changed.length) throw new ConflictException('Delivery quantity exceeds shipped quantity');
      }
      await m.query('INSERT INTO shipment_delivery_evidence (shipment_id,evidence_reference,evidence_kind) VALUES ($1,$2,$3)', [id,ref,proof.kind]);
      await m.query("UPDATE shipments SET status='delivered',delivered_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1", [id]);
      await m.query("INSERT INTO shipment_events (shipment_id,action,courier_reference) VALUES ($1,'delivered',$2)", [id,s.courier_reference]);
      await this.projection.recomputeShipmentProgress(m,s.seller_order_id);
      await this.projection.recomputeParent(m,s.parent_order_id);
      await this.enqueue(m,s,'shipment.delivered','shipment:delivered:');
      await enqueueNotification(this.outbox,m,'shipment_delivered',s.parent_order_id,s.id);
    });
  }

  async completeDue(limit = 20): Promise<{ completed: number; blocked: number; errors: number }> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new RangeError('Invalid completion batch size');
    const rows = await this.db.query(`SELECT s.id FROM seller_orders s JOIN shipments h ON h.seller_order_id=s.id
      WHERE s.fulfillment_status='delivered' AND ($2::uuid IS NULL OR s.id>$2) GROUP BY s.id
      HAVING bool_and(h.status='delivered') AND max(h.delivered_at)<=clock_timestamp()-interval '3 days'
      ORDER BY s.id LIMIT $1`, [limit,this.completionCursor]) as Array<{ id: string }>;
    this.completionCursor = rows.length === limit ? rows[rows.length-1].id : null;
    let completed = 0, blocked = 0, errors = 0;
    for (const row of rows) {
      try {
        const result = await this.db.transaction('READ COMMITTED', async (m) => {
          const [scope] = await m.query('SELECT parent_order_id FROM seller_orders WHERE id=$1', [row.id]) as Array<{ parent_order_id: string }>;
          if (!scope) return 'skipped';
          await m.query('SELECT id FROM parent_orders WHERE id=$1 FOR UPDATE', [scope.parent_order_id]);
          const [seller] = await m.query('SELECT fulfillment_status FROM seller_orders WHERE id=$1 FOR UPDATE', [row.id]) as Array<{ fulfillment_status: string }>;
          if (seller?.fulfillment_status !== 'delivered') return 'skipped';
          const [due] = await m.query(`SELECT count(*)>0 AND bool_and(status='delivered')
            AND max(delivered_at)<=clock_timestamp()-interval '3 days' AS ready,
            max(delivered_at)+interval '3 days' AS eligible_at FROM shipments WHERE seller_order_id=$1`, [row.id]) as Array<{ ready: boolean; eligible_at: Date }>;
          if (!due.ready) return 'skipped';
          const [holds] = await m.query(`SELECT EXISTS(SELECT 1 FROM refunds WHERE seller_order_id=$1 AND status<>'succeeded')
            OR EXISTS(SELECT 1 FROM return_requests WHERE seller_order_id=$1 AND status NOT IN ('withdrawn','resolved')) AS pending`, [row.id]) as Array<{ pending: boolean }>;
          if (holds.pending || !await this.clearance.isClear(m,scope.parent_order_id,row.id)) return 'blocked';
          const items = await m.query(`WITH changed AS (UPDATE order_items
            SET completed_quantity=completed_quantity+delivered_pending_completion_quantity,delivered_pending_completion_quantity=0
            WHERE seller_order_id=$1 AND delivered_pending_completion_quantity>0 RETURNING id) SELECT id FROM changed`, [row.id]) as unknown[];
          if (!items.length) throw new ConflictException('Delivered quantities missing');
          await m.query("UPDATE seller_orders SET fulfillment_status='completed',version=version+1,updated_at=clock_timestamp() WHERE id=$1", [row.id]);
          await m.query('INSERT INTO seller_delivery_completion (seller_order_id,eligible_at) VALUES ($1,$2)', [row.id,due.eligible_at]);
          await this.projection.recomputeParent(m,scope.parent_order_id);
          await this.outbox.enqueue(m,{ eventType: 'seller.order_completed', aggregateType: 'parent_order', aggregateId: scope.parent_order_id,
            aggregateVersion: 1, idempotencyKey: 'seller:completed:' + row.id, payload: { referenceId: row.id } });
          await enqueueNotification(this.outbox,m,'order_completed',scope.parent_order_id,row.id);
          return 'completed';
        });
        if (result === 'completed') completed++;
        if (result === 'blocked') blocked++;
      } catch { errors++; }
    }
    return { completed, blocked, errors };
  }

  private requireId(id: string) {
    if (!isUUID(id)) throw new ConflictException('Invalid shipment');
  }

  private async lock(m: EntityManager, id: string): Promise<ShipmentScope> {
    const [scope] = await m.query('SELECT parent_order_id FROM shipments WHERE id=$1', [id]) as Array<{ parent_order_id: string }>;
    if (!scope) throw new NotFoundException('Shipment not found');
    await m.query('SELECT id FROM parent_orders WHERE id=$1 FOR UPDATE', [scope.parent_order_id]);
    const [s] = await m.query('SELECT * FROM shipments WHERE id=$1 FOR UPDATE', [id]) as ShipmentScope[];
    return s;
  }

  private async enqueue(m: EntityManager, s: ShipmentScope, eventType: string, key: string) {
    await this.outbox.enqueue(m,{ eventType, aggregateType: 'parent_order', aggregateId: s.parent_order_id,
      aggregateVersion: 1, idempotencyKey: key + s.id, payload: { referenceId: s.id } });
  }
}
