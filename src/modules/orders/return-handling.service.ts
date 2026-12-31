import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { ReturnRestockService } from '../inventory/return-restock.service.js';
import { OutboxService } from '../outbox/outbox.service.js';

type Action = 'approved' | 'dispute_required' | 'received' | 'inspection_complete' | 'inspection_review';
type Result = { returnId: string; status: Action };
type InspectionLine = { orderItemId: string; sellable: number; unsellable: number; rejected: number; condition: string };
type Scope = { parentId: string; sellerId: string; status: string };

/** Seller-side physical handling. Refund calculation remains a separate workflow. */
@Injectable()
export class ReturnHandlingService {
  constructor(private readonly db: DataSource, private readonly outbox: OutboxService, private readonly restock: ReturnRestockService) {}

  async decide(id: string, actor: string, key: string, approve: boolean, note: string): Promise<Result> {
    this.validate(id,actor,key);
    id = id.toLowerCase(); actor = actor.toLowerCase();
    if (typeof approve !== 'boolean' || typeof note !== 'string' || !note.trim() || note.trim().length > 300) throw new BadRequestException('Decision and note required');
    const action = approve ? 'approved' : 'dispute_required';
    return this.command(id,actor,key,'decide',[approve,note.trim()],async (m,s,claim) => {
      if (s.status !== 'review_required') throw new ConflictException('Return is not awaiting review');
      await m.query('UPDATE return_requests SET status=$2 WHERE id=$1', [id,action]);
      await this.finish(m,s,id,actor,claim,action,note.trim());
      return { returnId: id, status: action };
    });
  }

  async receive(id: string, actor: string, key: string, warehouseId: string): Promise<Result> {
    this.validate(id,actor,key);
    id = id.toLowerCase(); actor = actor.toLowerCase();
    if (!isUUID(warehouseId)) throw new BadRequestException('Invalid warehouse');
    const warehouse = warehouseId.toLowerCase();
    return this.command(id,actor,key,'receive',[warehouse],async (m,s,claim) => {
      if (s.status !== 'approved') throw new ConflictException('Return is not approved');
      const [w] = await m.query('SELECT seller_id,is_active FROM warehouses WHERE id=$1 FOR UPDATE', [warehouse]) as Array<{ seller_id: string; is_active: boolean }>;
      if (!w || w.seller_id !== s.sellerId || !w.is_active) throw new ConflictException('Return warehouse is unavailable');
      await m.query('INSERT INTO return_receipts (return_request_id,warehouse_id,received_by) VALUES ($1,$2,$3)', [id,warehouse,actor]);
      await m.query("UPDATE return_requests SET status='received' WHERE id=$1", [id]);
      await this.finish(m,s,id,actor,claim,'received');
      return { returnId: id, status: 'received' };
    });
  }

  async inspect(id: string, actor: string, key: string, input: InspectionLine[], evidence: string[] = []): Promise<Result> {
    this.validate(id,actor,key);
    id = id.toLowerCase(); actor = actor.toLowerCase();
    if (!Array.isArray(input) || !input.length || input.length > 100 || !Array.isArray(evidence) || evidence.length > 10 ||
      evidence.some((e) => typeof e !== 'string' || !e.trim() || e.trim().length > 160)) throw new BadRequestException('Invalid inspection');
    const lines = input.map((l) => {
      if (!l || !isUUID(l.orderItemId) || ![l.sellable,l.unsellable,l.rejected].every((q) => Number.isSafeInteger(q) && q>=0 && q<=2147483647) ||
        typeof l.condition !== 'string' || !l.condition.trim() || l.condition.trim().length > 300) throw new BadRequestException('Invalid inspection item');
      return { orderItemId: l.orderItemId.toLowerCase(), sellable: l.sellable, unsellable: l.unsellable,
        rejected: l.rejected, condition: l.condition.trim() };
    }).sort((a,b) => a.orderItemId.localeCompare(b.orderItemId));
    if (new Set(lines.map((l) => l.orderItemId)).size !== lines.length) throw new BadRequestException('Duplicate inspection item');
    const refs = [...new Set(evidence.map((e) => e.trim()))].sort();
    return this.command(id,actor,key,'inspect',[lines,refs],async (m,s,claim) => {
      if (s.status !== 'received') throw new ConflictException('Return has not been received');
      const rows = await m.query(`SELECT x.order_item_id,x.quantity,i.product_id,i.variant_id,i.delivered_pending_completion_quantity,
        i.completed_quantity,i.returned_quantity FROM return_request_items x JOIN order_items i ON i.id=x.order_item_id
        WHERE x.return_request_id=$1 ORDER BY i.id FOR UPDATE OF i`, [id]) as Array<{
          order_item_id: string; quantity: number; product_id: string; variant_id: string; delivered_pending_completion_quantity: number;
          completed_quantity: number; returned_quantity: number;
        }>;
      if (rows.length !== lines.length) throw new ConflictException('Inspection must cover all requested items');
      const restock = [];
      let accepted = 0, rejected = 0;
      for (const row of rows) {
        const l = lines.find((x) => x.orderItemId===row.order_item_id);
        if (!l || BigInt(l.sellable)+BigInt(l.unsellable)+BigInt(l.rejected)!==BigInt(row.quantity) ||
          l.sellable+l.unsellable > row.delivered_pending_completion_quantity+row.completed_quantity-row.returned_quantity) {
          throw new ConflictException('Inspection quantities do not match the return');
        }
        accepted += l.sellable+l.unsellable; rejected += l.rejected;
        if (l.sellable) restock.push({ orderItemId: row.order_item_id, productId: row.product_id, variantId: row.variant_id, quantity: l.sellable });
      }
      const [receipt] = await m.query('SELECT warehouse_id FROM return_receipts WHERE return_request_id=$1', [id]) as Array<{ warehouse_id: string }>;
      if (!receipt) throw new ConflictException('Return receipt missing');
      await this.restock.restock(m,s.sellerId,receipt.warehouse_id,id,actor,restock);
      await m.query('INSERT INTO return_inspections (return_request_id,inspected_by,evidence_references) VALUES ($1,$2,$3::jsonb)', [id,actor,JSON.stringify(refs)]);
      for (const l of lines) {
        await m.query(`INSERT INTO return_inspection_items (return_request_id,order_item_id,sellable_quantity,unsellable_quantity,rejected_quantity,item_condition)
          VALUES ($1,$2,$3,$4,$5,$6)`, [id,l.orderItemId,l.sellable,l.unsellable,l.rejected,l.condition]);
        if (l.sellable+l.unsellable) await m.query('UPDATE order_items SET returned_quantity=returned_quantity+$2 WHERE id=$1', [l.orderItemId,l.sellable+l.unsellable]);
      }
      const status = rejected ? 'inspection_review' : 'inspection_complete';
      await m.query('UPDATE return_requests SET status=$2 WHERE id=$1', [id,status]);
      await this.finish(m,s,id,actor,claim,status);
      if (accepted) await this.outbox.enqueue(m,{ eventType: 'return.refund_required', aggregateType: 'parent_order',
        aggregateId: s.parentId, aggregateVersion: 1, idempotencyKey: 'return:refund-required:' + id, payload: { referenceId: id } });
      return { returnId: id, status };
    });
  }

  private validate(id: string, actor: string, key: string) {
    if (!isUUID(id) || !isUUID(actor) || typeof key !== 'string' || !/^[a-zA-Z0-9_.-]{1,100}$/.test(key)) throw new BadRequestException('Invalid return command');
  }

  private async command(id: string, actor: string, key: string, kind: string, payload: unknown,
    run: (m: EntityManager, scope: Scope, claim: string) => Promise<Result>): Promise<Result> {
    id = id.toLowerCase(); actor = actor.toLowerCase();
    const hash = createHash('sha256').update(JSON.stringify([id,payload])).digest('hex');
    return this.db.transaction('READ COMMITTED', async (m) => {
      const [claim] = await m.query(`INSERT INTO order_operation_claims (operation_type,scope_id,operation_key,request_hash)
        VALUES ('return_command',$1,$2,$3) ON CONFLICT DO NOTHING RETURNING id`, [actor,kind + ':' + key,hash]) as Array<{ id: string }>;
      if (!claim) {
        const [prior] = await m.query(`SELECT c.request_hash,c.state,c.result_reference,e.action FROM order_operation_claims c
          LEFT JOIN return_request_events e ON e.operation_claim_id=c.id
          WHERE c.operation_type='return_command' AND c.scope_id=$1 AND c.operation_key=$2`, [actor,kind + ':' + key]) as Array<{
            request_hash: string; state: string; result_reference: string; action: Action;
          }>;
        if (!prior || prior.request_hash !== hash || prior.state !== 'completed' || !prior.action) throw new ConflictException('Return command key differs');
        return { returnId: prior.result_reference, status: prior.action };
      }
      const [scope] = await m.query(`SELECT r.parent_order_id,r.seller_profile_id,r.seller_order_id FROM return_requests r
        JOIN seller_profiles p ON p.id=r.seller_profile_id WHERE r.id=$1 AND p.user_id=$2`, [id,actor]) as Array<{
          parent_order_id: string; seller_profile_id: string; seller_order_id: string;
        }>;
      if (!scope) throw new NotFoundException('Return request not found');
      await m.query('SELECT id FROM parent_orders WHERE id=$1 FOR UPDATE', [scope.parent_order_id]);
      const [seller] = await m.query('SELECT user_id,approval_status,seller_status,archived_at FROM seller_profiles WHERE id=$1 FOR UPDATE', [scope.seller_profile_id]) as Array<{
        user_id: string; approval_status: string; seller_status: string; archived_at: Date | null;
      }>;
      if (!seller || seller.user_id!==actor || seller.approval_status!=='approved' || seller.seller_status!=='active' || seller.archived_at) throw new ConflictException('Seller is unavailable');
      await m.query('SELECT id FROM seller_orders WHERE id=$1 FOR UPDATE', [scope.seller_order_id]);
      const [request] = await m.query('SELECT status FROM return_requests WHERE id=$1 FOR UPDATE', [id]) as Array<{ status: string }>;
      return run(m,{ parentId: scope.parent_order_id, sellerId: scope.seller_profile_id, status: request.status },claim.id);
    });
  }

  private async finish(m: EntityManager, s: Scope, id: string, actor: string, claim: string, action: Action, note: string | null = null) {
    await m.query(`INSERT INTO return_request_events (return_request_id,action,operation_claim_id,actor_user_id,note)
      VALUES ($1,$2,$3,$4,$5)`, [id,action,claim,actor,note]);
    await m.query("UPDATE order_operation_claims SET state='completed',result_reference=$2,completed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1", [claim,id]);
    await this.outbox.enqueue(m,{ eventType: 'return.' + action, aggregateType: 'parent_order', aggregateId: s.parentId,
      aggregateVersion: 1, idempotencyKey: 'return:handling:' + action + ':' + id, payload: { referenceId: id } });
  }
}
