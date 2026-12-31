import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import { OutboxService } from '../outbox/outbox.service.js';
import { OrderProjectionService } from './order-projection.service.js';
import { ShipmentAllocationService } from './shipment-allocation.service.js';

type Action = 'start' | 'ready' | 'extend';
type Result = { sellerOrderId: string; fulfillmentStatus: string; preparationDeadlineAt: Date };

@Injectable()
export class SellerPreparationService {
  constructor(private readonly db: DataSource, private readonly projection: OrderProjectionService,
    private readonly outbox: OutboxService, private readonly shipments: ShipmentAllocationService) {}

  start(id: string, user: string, key: string) { return this.change(id,user,key,'start'); }
  ready(id: string, user: string, key: string) { return this.change(id,user,key,'ready'); }
  extend(id: string, user: string, key: string, deadline: string, reason: string) {
    return this.change(id,user,key,'extend',deadline,reason);
  }

  private async change(orderId: string, userId: string, key: string, action: Action, deadline?: string, reason?: string): Promise<Result> {
    if (!isUUID(orderId) || !isUUID(userId) || typeof key !== 'string' || !/^[a-zA-Z0-9_.-]{1,100}$/.test(key)) {
      throw new BadRequestException('Buyurtma yoki idempotency kaliti yaroqsiz');
    }
    let nextDeadline: string | null = null;
    let normalizedReason: string | null = null;
    if (action === 'extend') {
      if (typeof deadline !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(deadline) ||
        !Number.isFinite(Date.parse(deadline)) || typeof reason !== 'string' || !reason.trim() || reason.trim().length > 300) {
        throw new BadRequestException('Yangi muddat va sabab talab qilinadi');
      }
      nextDeadline = new Date(deadline).toISOString();
      normalizedReason = reason.trim();
    }
    const id = orderId.toLowerCase(), user = userId.toLowerCase();
    const hash = createHash('sha256').update(JSON.stringify([action,user,nextDeadline,normalizedReason])).digest('hex');
    const operationKey = 'preparation:' + action + ':' + key;
    return this.db.transaction('READ COMMITTED', async (m) => {
      const [scope] = await m.query(`SELECT s.parent_order_id,s.seller_profile_id FROM seller_orders s
        JOIN seller_profiles p ON p.id=s.seller_profile_id WHERE s.id=$1 AND p.user_id=$2
        AND p.approval_status='approved' AND p.seller_status='active' AND p.archived_at IS NULL`, [id,user]) as Array<{
          parent_order_id: string; seller_profile_id: string;
        }>;
      if (!scope) throw new NotFoundException('Seller order topilmadi');
      const [claim] = await m.query(`INSERT INTO order_operation_claims
        (operation_type,scope_id,operation_key,request_hash) VALUES ('seller_command',$1,$2,$3)
        ON CONFLICT DO NOTHING RETURNING id`, [id,operationKey,hash]) as Array<{ id: string }>;
      if (!claim) {
        const [prior] = await m.query(`SELECT c.request_hash,c.state,e.new_status,e.new_deadline_at
          FROM order_operation_claims c LEFT JOIN seller_preparation_events e ON e.operation_claim_id=c.id
          WHERE c.operation_type='seller_command' AND c.scope_id=$1 AND c.operation_key=$2`,
        [id,operationKey]) as Array<{ request_hash: string; state: string; new_status: string; new_deadline_at: Date }>;
        if (!prior || prior.request_hash !== hash || prior.state !== 'completed' || !prior.new_deadline_at) {
          throw new ConflictException('Idempotency kaliti boshqa qarorga tegishli');
        }
        return { sellerOrderId: id, fulfillmentStatus: prior.new_status, preparationDeadlineAt: prior.new_deadline_at };
      }
      await m.query('SELECT id FROM parent_orders WHERE id=$1 FOR UPDATE', [scope.parent_order_id]);
      const [profile] = await m.query('SELECT user_id,approval_status,seller_status,archived_at FROM seller_profiles WHERE id=$1 FOR UPDATE',
        [scope.seller_profile_id]) as Array<{ user_id: string; approval_status: string; seller_status: string; archived_at: Date | null }>;
      if (!profile || profile.user_id !== user || profile.approval_status !== 'approved' ||
        profile.seller_status !== 'active' || profile.archived_at) throw new ForbiddenException('Seller profili faol emas');
      const [order] = await m.query(`SELECT s.fulfillment_status,s.preparation_deadline_at::text AS deadline,
        p.payment_status,p.paid_at IS NOT NULL AND EXISTS (SELECT 1 FROM payment_allocations a JOIN payment_attempts t
          ON t.id=a.payment_attempt_id WHERE a.seller_order_id=s.id AND a.total_amount=0 AND t.status='succeeded') AS zero_paid
        FROM seller_orders s JOIN parent_orders p ON p.id=s.parent_order_id WHERE s.id=$1 FOR UPDATE OF s`,
      [id]) as Array<{ fulfillment_status: string; deadline: string | null; payment_status: string; zero_paid: boolean }>;
      if (!order?.deadline || (!['paid','partially_refunded'].includes(order.payment_status) &&
        !(order.payment_status === 'refunded' && order.zero_paid)) ||
        (action === 'start' && order.fulfillment_status !== 'confirmed') ||
        (action === 'ready' && order.fulfillment_status !== 'preparing') ||
        (action === 'extend' && !['confirmed','preparing'].includes(order.fulfillment_status))) {
        throw new ConflictException('Tayyorlash holati yaroqsiz');
      }
      if (action === 'extend') {
        const [valid] = await m.query('SELECT $1::timestamptz>preparation_deadline_at AND $1::timestamptz>clock_timestamp() AS ok ' +
          'FROM seller_orders WHERE id=$2', [nextDeadline,id]) as Array<{ ok: boolean }>;
        if (!valid.ok) throw new ConflictException('Yangi muddat amaldagi muddatdan keyin bo‘lishi kerak');
      }
      if (action === 'ready') {
        const [quantity] = await m.query(`SELECT count(*) FILTER (WHERE i.remaining_unshipped_quantity>0) AS n,
          coalesce(bool_and(i.remaining_unshipped_quantity=coalesce((
            SELECT sum(r.remaining_quantity) FROM inventory_reservation_items r
            WHERE r.order_item_id=i.id AND r.seller_order_id=$1 AND r.status IN ('confirmed','partially_settled')
          ),0)),false) AS covered FROM order_items i WHERE i.seller_order_id=$1`, [id]) as Array<{ n: string; covered: boolean }>;
        if (quantity.n === '0' || !quantity.covered) throw new ConflictException('Jo‘natiladigan rezerv miqdori mos emas');
      }
      const status = action === 'start' ? 'preparing' : action === 'ready' ? 'ready_to_ship' : order.fulfillment_status;
      if (action === 'start') {
        await m.query("UPDATE seller_orders SET fulfillment_status='preparing',preparation_started_at=clock_timestamp()," +
          'version=version+1,updated_at=clock_timestamp() WHERE id=$1', [id]);
      } else if (action === 'ready') {
        await m.query("UPDATE seller_orders SET fulfillment_status='ready_to_ship',ready_to_ship_at=clock_timestamp()," +
          'version=version+1,updated_at=clock_timestamp() WHERE id=$1', [id]);
        await this.shipments.plan(m,id);
      } else {
        await m.query('UPDATE seller_orders SET preparation_deadline_at=$2::timestamptz,version=version+1,updated_at=clock_timestamp() WHERE id=$1',
          [id,nextDeadline]);
      }
      const [event] = await m.query(`INSERT INTO seller_preparation_events
        (seller_order_id,operation_claim_id,actor_user_id,action,previous_status,new_status,previous_deadline_at,new_deadline_at,reason)
        SELECT $1::uuid,$2::uuid,$3::uuid,$4::varchar,$5::varchar,$6::varchar,$7::timestamptz,preparation_deadline_at,$8::text
        FROM seller_orders WHERE id=$1
        RETURNING new_status,new_deadline_at`, [id,claim.id,user,action,order.fulfillment_status,status,order.deadline,normalizedReason]
      ) as Array<{ new_status: string; new_deadline_at: Date }>;
      await m.query("UPDATE order_operation_claims SET state='completed',result_reference=$2,completed_at=clock_timestamp()," +
        'updated_at=clock_timestamp() WHERE id=$1', [claim.id,id]);
      await this.projection.recomputeParent(m,scope.parent_order_id);
      if (action !== 'extend') {
        await this.outbox.enqueue(m,{ eventType: action === 'start' ? 'seller.preparation_started' : 'seller.ready_to_ship',
          aggregateType: 'parent_order', aggregateId: scope.parent_order_id, aggregateVersion: 1,
          idempotencyKey: 'seller:preparation:' + id + ':' + action, payload: { referenceId: id } });
      }
      return { sellerOrderId: id, fulfillmentStatus: event.new_status, preparationDeadlineAt: event.new_deadline_at };
    });
  }
}
