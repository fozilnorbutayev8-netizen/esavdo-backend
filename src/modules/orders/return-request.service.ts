import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { OutboxService } from '../outbox/outbox.service.js';
import { enqueueNotification } from '../notifications/notification-events.js';

export type ReturnPolicyDecision = { decision: 'eligible' | 'review' | 'ineligible'; version: string | null };

/** The approved category policy interprets the checkout-time snapshot. */
export abstract class ReturnEligibilityPolicy {
  abstract evaluate(snapshot: unknown, deliveredAt: Date, requestedAt: Date): ReturnPolicyDecision;
}

@Injectable()
export class UnconfiguredReturnEligibilityPolicy extends ReturnEligibilityPolicy {
  evaluate(): ReturnPolicyDecision { return { decision: 'review', version: null }; }
}

type ReturnLine = { orderItemId: string; quantity: number };
type OpenReturn = { buyerId: string; parentId: string; shipmentId: string; key: string; reason: string;
  comment?: string; evidenceReferences?: string[]; items: ReturnLine[] };
type Result = { returnId: string; status: 'review_required' | 'approved' | 'withdrawn' };
type ItemRow = { order_item_id: string; shipment_quantity: number; delivered_quantity: number; returned_quantity: number;
  active_shipment: string; active_item: string; return_policy_snapshot: unknown };

/** Internal return-request commands. Physical receipt, inspection and refunds are separate workflows. */
@Injectable()
export class ReturnRequestService {
  constructor(private readonly db: DataSource, private readonly outbox: OutboxService,
    private readonly policy: ReturnEligibilityPolicy) {}

  async open(input: OpenReturn): Promise<Result> {
    if (!input || !isUUID(input.buyerId) || !isUUID(input.parentId) || !isUUID(input.shipmentId) ||
      !Array.isArray(input.items) || !input.items.length || input.items.length > 100 ||
      typeof input.reason !== 'string' || !input.reason.trim() || input.reason.trim().length > 300 ||
      (input.comment !== undefined && (typeof input.comment !== 'string' || input.comment.trim().length > 1000)) ||
      (input.evidenceReferences !== undefined && (!Array.isArray(input.evidenceReferences) || input.evidenceReferences.length > 10 ||
        input.evidenceReferences.some((v) => typeof v !== 'string' || !v.trim() || v.trim().length > 160)))) {
      throw new BadRequestException('Invalid return request');
    }
    this.requireKey(input.key);
    const items = input.items.map((i) => {
      if (!i || !isUUID(i.orderItemId) || !Number.isSafeInteger(i.quantity) || i.quantity < 1 || i.quantity > 2147483647) {
        throw new BadRequestException('Invalid return item');
      }
      return { orderItemId: i.orderItemId.toLowerCase(), quantity: i.quantity };
    }).sort((a,b) => a.orderItemId.localeCompare(b.orderItemId));
    if (new Set(items.map((i) => i.orderItemId)).size !== items.length) throw new BadRequestException('Duplicate return item');
    const buyer = input.buyerId.toLowerCase(), parent = input.parentId.toLowerCase(), shipment = input.shipmentId.toLowerCase();
    const reason = input.reason.trim(), comment = input.comment?.trim() || null;
    const references = [...new Set((input.evidenceReferences ?? []).map((v) => v.trim()))].sort();
    const hash = this.hash([parent,shipment,reason,comment,references,items]);
    return this.db.transaction('READ COMMITTED', async (m) => {
      const claim = await this.claim(m,buyer,'open:' + input.key,hash);
      if (claim.result) return claim.result;
      const [scope] = await m.query(`SELECT p.id,h.seller_order_id,h.seller_profile_id,h.status,h.delivered_at
        FROM parent_orders p JOIN shipments h ON h.parent_order_id=p.id
        WHERE p.id=$1 AND p.buyer_user_id=$2 AND h.id=$3 FOR UPDATE OF p`, [parent,buyer,shipment]) as Array<{
          id: string; seller_order_id: string; seller_profile_id: string; status: string; delivered_at: Date | null;
        }>;
      if (!scope) throw new NotFoundException('Shipment not found');
      if (scope.status !== 'delivered' || !scope.delivered_at) throw new ConflictException('Delivered shipment required');
      const [time] = await m.query('SELECT clock_timestamp() AS at') as Array<{ at: Date }>;
      const rows = await m.query(`SELECT i.id AS order_item_id,h.quantity AS shipment_quantity,
        i.delivered_pending_completion_quantity+i.completed_quantity AS delivered_quantity,i.returned_quantity,i.return_policy_snapshot,
        coalesce((SELECT sum(CASE WHEN r.status='resolved' THEN coalesce(y.sellable_quantity,0)+coalesce(y.unsellable_quantity,0) ELSE x.quantity END)
          FROM return_request_items x JOIN return_requests r ON r.id=x.return_request_id
          LEFT JOIN return_inspection_items y ON y.return_request_id=x.return_request_id AND y.order_item_id=x.order_item_id
          WHERE x.shipment_id=$1 AND x.order_item_id=i.id AND r.status<>'withdrawn'),0) AS active_shipment,
        coalesce((SELECT sum(x.quantity-coalesce(y.sellable_quantity,0)-coalesce(y.unsellable_quantity,0))
          FROM return_request_items x JOIN return_requests r ON r.id=x.return_request_id
          LEFT JOIN return_inspection_items y ON y.return_request_id=x.return_request_id AND y.order_item_id=x.order_item_id
          WHERE x.order_item_id=i.id AND r.status NOT IN ('withdrawn','resolved')),0) AS active_item
        FROM shipment_items h JOIN order_items i ON i.id=h.order_item_id
        WHERE h.shipment_id=$1 AND i.id=ANY($2::uuid[]) ORDER BY i.id FOR UPDATE OF i`,
      [shipment,items.map((i) => i.orderItemId)]) as ItemRow[];
      if (rows.length !== items.length) throw new ConflictException('Return items do not belong to shipment');
      const decisions = rows.map((row) => {
        const qty = items.find((i) => i.orderItemId === row.order_item_id)!.quantity;
        if (qty > row.shipment_quantity - Number(row.active_shipment) ||
          qty > row.delivered_quantity - row.returned_quantity - Number(row.active_item)) {
          throw new ConflictException('Return quantity exceeds available delivered quantity');
        }
        const result = this.policy.evaluate(row.return_policy_snapshot,scope.delivered_at!,time.at);
        if (result.decision === 'ineligible') throw new ConflictException('Return is outside the applicable policy');
        if (!['eligible','review'].includes(result.decision) || (result.decision === 'eligible' && !result.version) || (result.version !== null &&
          (typeof result.version !== 'string' || !result.version.trim() || result.version.length > 64))) {
          throw new ConflictException('Return policy decision is invalid');
        }
        return result;
      });
      const status = decisions.every((d) => d.decision === 'eligible') ? 'approved' : 'review_required';
      const [request] = await m.query(`INSERT INTO return_requests
        (buyer_user_id,parent_order_id,seller_order_id,seller_profile_id,shipment_id,status,reason,comment,evidence_references,requested_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10) RETURNING id`,
      [buyer,parent,scope.seller_order_id,scope.seller_profile_id,shipment,status,reason,comment,JSON.stringify(references),time.at]) as Array<{ id: string }>;
      for (let n=0; n<rows.length; n++) {
        const row = rows[n];
        await m.query(`INSERT INTO return_request_items (return_request_id,shipment_id,order_item_id,quantity,policy_snapshot,policy_version)
          VALUES ($1,$2,$3,$4,$5::jsonb,$6)`, [request.id,shipment,row.order_item_id,
          items.find((i) => i.orderItemId === row.order_item_id)!.quantity,JSON.stringify(row.return_policy_snapshot),decisions[n].version]);
      }
      await this.finish(m,claim.id,request.id,status,parent);
      return { returnId: request.id, status };
    });
  }

  async withdraw(buyerId: string, returnId: string, key: string): Promise<Result> {
    if (!isUUID(buyerId) || !isUUID(returnId)) throw new BadRequestException('Invalid return request');
    this.requireKey(key);
    const buyer = buyerId.toLowerCase(), id = returnId.toLowerCase();
    return this.db.transaction('READ COMMITTED', async (m) => {
      const claim = await this.claim(m,buyer,'withdraw:' + key,this.hash([id]));
      if (claim.result) return claim.result;
      const [scope] = await m.query('SELECT parent_order_id FROM return_requests WHERE id=$1 AND buyer_user_id=$2', [id,buyer]) as Array<{ parent_order_id: string }>;
      if (!scope) throw new NotFoundException('Return request not found');
      await m.query('SELECT id FROM parent_orders WHERE id=$1 FOR UPDATE', [scope.parent_order_id]);
      const [request] = await m.query('SELECT status FROM return_requests WHERE id=$1 AND buyer_user_id=$2 FOR UPDATE', [id,buyer]) as Array<{ status: string }>;
      if (!request || !['review_required','approved'].includes(request.status)) throw new ConflictException('Return cannot be withdrawn');
      await m.query("UPDATE return_requests SET status='withdrawn',withdrawn_at=clock_timestamp() WHERE id=$1", [id]);
      await this.finish(m,claim.id,id,'withdrawn',scope.parent_order_id);
      return { returnId: id, status: 'withdrawn' };
    });
  }

  private requireKey(key: string) {
    if (typeof key !== 'string' || !/^[a-zA-Z0-9_.-]{1,100}$/.test(key)) throw new BadRequestException('Invalid request key');
  }
  private hash(value: unknown) { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
  private async claim(m: EntityManager, buyer: string, key: string, hash: string): Promise<{ id: string; result?: Result }> {
    const [created] = await m.query(`INSERT INTO order_operation_claims (operation_type,scope_id,operation_key,request_hash)
      VALUES ('return_command',$1,$2,$3) ON CONFLICT DO NOTHING RETURNING id`, [buyer,key,hash]) as Array<{ id: string }>;
    if (created) return created;
    const [prior] = await m.query(`SELECT c.id,c.request_hash,c.state,c.result_reference,e.action FROM order_operation_claims c
      LEFT JOIN return_request_events e ON e.operation_claim_id=c.id
      WHERE c.operation_type='return_command' AND c.scope_id=$1 AND c.operation_key=$2`, [buyer,key]) as Array<{
        id: string; request_hash: string; state: string; result_reference: string; action: Result['status'];
      }>;
    if (!prior || prior.request_hash !== hash || prior.state !== 'completed' || !prior.result_reference || !prior.action) {
      throw new ConflictException('Request key belongs to another operation');
    }
    return { id: prior.id, result: { returnId: prior.result_reference, status: prior.action } };
  }
  private async finish(m: EntityManager, claim: string, id: string, status: Result['status'], parent: string) {
    await m.query('INSERT INTO return_request_events (return_request_id,action,operation_claim_id) VALUES ($1,$2,$3)', [id,status,claim]);
    await m.query("UPDATE order_operation_claims SET state='completed',result_reference=$2,completed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1", [claim,id]);
    await this.outbox.enqueue(m,{ eventType: status === 'withdrawn' ? 'return.withdrawn' : 'return.requested',
      aggregateType: 'parent_order', aggregateId: parent, aggregateVersion: 1,
      idempotencyKey: 'return:' + status + ':' + id, payload: { referenceId: id } });
    if (status!=='withdrawn') await enqueueNotification(this.outbox,m,'return_requested',parent,id);
  }
}
