import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import { InventoryReservationService } from '../inventory/reservations/inventory-reservation.service.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { enqueueNotification } from '../notifications/notification-events.js';
import { OrderProjectionService } from './order-projection.service.js';
import { SellerPreparationPolicy } from './seller-preparation.policy.js';

type Action = 'accept' | 'reject' | 'timeout';
type Decision = { sellerOrderId: string; outcome: 'accepted' | 'cancelled' };
type Scope = { id: string; parent_order_id: string; seller_profile_id: string };
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

@Injectable()
export class SellerOrderDecisionService {
  constructor(private readonly db: DataSource, private readonly reservations: InventoryReservationService,
    private readonly projection: OrderProjectionService, private readonly outbox: OutboxService,
    private readonly preparation: SellerPreparationPolicy = new SellerPreparationPolicy()) {}

  accept(orderId: string, userId: string, key: string): Promise<Decision> {
    return this.decide(orderId,'accept',userId,key);
  }

  reject(orderId: string, userId: string, key: string, reason: string): Promise<Decision> {
    return this.decide(orderId,'reject',userId,key,reason);
  }

  /** Internal only. The database deadline is rechecked while holding the parent lock. */
  timeout(orderId: string): Promise<Decision> {
    return this.decide(orderId,'timeout',undefined,'deadline');
  }

  async runTimeoutBatch(limit = 20): Promise<{ cancelled: number; errors: number }> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new RangeError('Invalid seller timeout batch size');
    const rows = await this.db.query(`SELECT id FROM seller_orders WHERE fulfillment_status='awaiting_seller_confirmation'
      AND seller_response_deadline_at<=clock_timestamp() ORDER BY seller_response_deadline_at,id LIMIT $1`, [limit]) as Array<{ id: string }>;
    let cancelled = 0, errors = 0;
    for (const row of rows) {
      try { await this.timeout(row.id); cancelled++; }
      catch (error) {
        if (!(error instanceof ConflictException)) { errors++; continue; }
        const stillDue = await this.db.query("SELECT 1 FROM seller_orders WHERE id=$1 AND fulfillment_status='awaiting_seller_confirmation' " +
          'AND seller_response_deadline_at<=clock_timestamp()', [row.id]) as unknown[];
        if (stillDue.length) errors++;
      }
    }
    return { cancelled, errors };
  }

  private async decide(orderId: string, action: Action, userId: string | undefined, key: string, reason?: string): Promise<Decision> {
    if (!isUUID(orderId) || (action !== 'timeout' && (!userId || !isUUID(userId))) ||
      typeof key !== 'string' || !/^[a-zA-Z0-9_.-]{1,100}$/.test(key) ||
      (action === 'reject' && (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 300))) {
      throw new BadRequestException('Buyurtma qarori parametrlari yaroqsiz');
    }
    const normalized = reason?.trim() ?? null;
    const id = orderId.toLowerCase();
    const operationKey = action + ':' + key;
    const requestHash = digest([action,userId ?? null,normalized]);
    return this.db.transaction('READ COMMITTED', async (m) => {
      // Ownership is scoped in the query and checked again after locking.
      const [scope] = await m.query(`SELECT s.id,s.parent_order_id,s.seller_profile_id FROM seller_orders s
        JOIN seller_profiles p ON p.id=s.seller_profile_id WHERE s.id=$1
        AND ($2::uuid IS NULL OR (p.user_id=$2 AND p.approval_status='approved'
          AND p.seller_status='active' AND p.archived_at IS NULL))`, [id,userId ?? null]) as Scope[];
      if (!scope) throw new NotFoundException('Seller order topilmadi');
      const inserted = await m.query(`INSERT INTO order_operation_claims
        (operation_type,scope_id,operation_key,request_hash) VALUES ($1,$2,$3,$4)
        ON CONFLICT DO NOTHING RETURNING id`,
      [action === 'timeout' ? 'expiry_job' : 'seller_command',id,operationKey,requestHash]) as Array<{ id: string }>;
      const type = action === 'timeout' ? 'expiry_job' : 'seller_command';
      if (!inserted.length) {
        const [prior] = await m.query(`SELECT request_hash,state,result_reference FROM order_operation_claims
          WHERE operation_type=$1 AND scope_id=$2 AND operation_key=$3`, [type,id,operationKey]) as Array<{
            request_hash: string; state: string; result_reference: string | null;
          }>;
        if (!prior || prior.request_hash !== requestHash || prior.state !== 'completed' || prior.result_reference !== id) {
          throw new ConflictException('Idempotency kaliti boshqa qarorga tegishli');
        }
        return { sellerOrderId: id, outcome: action === 'accept' ? 'accepted' : 'cancelled' };
      }
      const prepared = [];
      if (action !== 'accept') {
        const items = await m.query(`SELECT i.id,i.remaining_quantity FROM inventory_reservation_items i
          WHERE i.seller_order_id=$1 ORDER BY i.id`, [id]) as Array<{ id: string; remaining_quantity: number }>;
        if (!items.length || items.some((i) => i.remaining_quantity < 1)) throw new ConflictException('Rezerv holati yaroqsiz');
        for (const item of items) {
          prepared.push(await this.reservations.prepare(m,{ type: 'release', parentOrderId: scope.parent_order_id,
            allocationId: item.id, quantity: item.remaining_quantity, operationKey: 'seller-release:' + item.id,
            correlationId: id, actorUserId: userId, reason: action === 'timeout' ? 'seller_timeout' : normalized! }));
        }
      }
      await m.query('SELECT id FROM parent_orders WHERE id=$1 FOR UPDATE', [scope.parent_order_id]);
      const [profile] = await m.query('SELECT user_id,approval_status,seller_status,archived_at FROM seller_profiles WHERE id=$1 FOR UPDATE',
        [scope.seller_profile_id]) as Array<{ user_id: string; approval_status: string; seller_status: string; archived_at: Date | null }>;
      if (!profile || (userId && (profile.user_id !== userId || profile.approval_status !== 'approved' ||
        profile.seller_status !== 'active' || profile.archived_at))) throw new ForbiddenException('Seller profili faol emas');
      const [order] = await m.query(`SELECT s.fulfillment_status,p.payment_status,
        (p.paid_at IS NOT NULL AND EXISTS (SELECT 1 FROM payment_allocations a JOIN payment_attempts t ON t.id=a.payment_attempt_id
          WHERE a.seller_order_id=s.id AND a.parent_order_id=p.id AND a.total_amount=0 AND t.status='succeeded')) AS zero_paid,
        s.seller_response_deadline_at<=clock_timestamp() AS due FROM seller_orders s
        JOIN parent_orders p ON p.id=s.parent_order_id WHERE s.id=$1 AND s.parent_order_id=$2 FOR UPDATE OF s`,
      [id,scope.parent_order_id]) as Array<{ fulfillment_status: string; payment_status: string; due: boolean; zero_paid: boolean }>;
      if (!order || order.fulfillment_status !== 'awaiting_seller_confirmation' ||
        (!['paid','partially_refunded'].includes(order.payment_status) && !(order.payment_status === 'refunded' && order.zero_paid)) ||
        (action === 'timeout' ? !order.due : order.due)) {
        throw new ConflictException('Seller qarori uchun holat yoki muddat yaroqsiz');
      }
      if (action === 'accept') {
        const policy = await this.preparation.forAcceptance(m);
        await m.query(`WITH t AS MATERIALIZED (SELECT clock_timestamp() AS at)
          UPDATE seller_orders SET fulfillment_status='confirmed',accepted_at=t.at,
          preparation_deadline_at=t.at+$3::int*interval '1 hour',preparation_policy_version=$4,
          action_actor_user_id=$2,version=version+1,updated_at=t.at FROM t WHERE id=$1`,
        [id,userId,policy.hours,policy.version]);
      } else {
        for (const item of prepared) await this.reservations.applyPrepared(m,item);
        await m.query('UPDATE order_items SET cancelled_quantity=cancelled_quantity+remaining_unshipped_quantity,' +
          'remaining_unshipped_quantity=0 WHERE seller_order_id=$1', [id]);
        await m.query("UPDATE seller_orders SET fulfillment_status='cancelled',cancellation_status='full'," +
          "cancelled_at=clock_timestamp(),rejected_at=CASE WHEN $2::text='reject' THEN clock_timestamp() ELSE NULL END," +
          'action_actor_user_id=$3,action_reason=$4,version=version+1,updated_at=clock_timestamp() WHERE id=$1',
        [id,action,userId ?? null,action === 'timeout' ? 'seller_timeout' : normalized]);
        await this.outbox.enqueue(m,{ eventType: 'seller.refund_required', aggregateType: 'parent_order',
          aggregateId: scope.parent_order_id, aggregateVersion: 1, idempotencyKey: 'seller:refund:' + id,
          payload: { referenceId: id } });
      }
      await this.projection.recomputeParent(m,scope.parent_order_id);
      await m.query(`INSERT INTO seller_order_decisions
        (seller_order_id,operation_claim_id,actor_user_id,action,previous_status,new_status,reason)
        VALUES ($1,$2,$3,$4,'awaiting_seller_confirmation',$5,$6)`,
      [id,inserted[0].id,userId ?? null,action,action === 'accept' ? 'confirmed' : 'cancelled',
        action === 'timeout' ? 'seller_timeout' : normalized]);
      await this.outbox.enqueue(m,{ eventType: action === 'accept' ? 'seller.order_accepted' : 'seller.order_cancelled',
        aggregateType: 'parent_order', aggregateId: scope.parent_order_id, aggregateVersion: 1,
        idempotencyKey: 'seller:decision:' + id + ':' + action, payload: { referenceId: id } });
      await enqueueNotification(this.outbox,m,action==='accept' ? 'seller_accepted' : 'seller_cancelled',scope.parent_order_id,id);
      await m.query("UPDATE order_operation_claims SET state='completed',result_reference=$2,completed_at=clock_timestamp()," +
        'updated_at=clock_timestamp() WHERE id=$1', [inserted[0].id,id]);
      return { sellerOrderId: id, outcome: action === 'accept' ? 'accepted' : 'cancelled' };
    });
  }
}
