import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { OutboxService } from '../outbox/outbox.service.js';
import { finishUpheldInspection } from './return-resolution.js';

export type DisputeResolution = { disputeId: string; actorId: string; reference: string; outcome: 'uphold' | 'reconsider'; note: string };
/** Supplies a recorded Support decision and its evidence reference. */
export abstract class DisputeResolutionReader {
  abstract confirmed(disputeId: string, reference: string): Promise<DisputeResolution | null>;
}
@Injectable()
export class UnconfiguredDisputeResolutionReader extends DisputeResolutionReader {
  async confirmed(): Promise<null> { return null; }
}

type Status = 'seller_review' | 'escalated' | 'resolved';
type Result = { disputeId: string; status: Status };
type Scope = { returnId: string; parentId: string; buyerId: string; sellerUserId: string; sellerId: string; sellerOrderId: string; returnStatus: string };
type Dispute = { id: string; stage: 'seller_decision' | 'inspection'; status: Status };

@Injectable()
export class ReturnDisputeService {
  constructor(private readonly db: DataSource, private readonly outbox: OutboxService, private readonly resolutions: DisputeResolutionReader) {}

  async open(returnId: string, buyer: string, key: string, message: string, evidence: string[] = []): Promise<Result> {
    this.validate(returnId,buyer,key);
    const content = this.content(message,evidence);
    return this.command(returnId,null,buyer,key,'open',content,async (m,s,_,claim) => {
      if (s.buyerId!==buyer.toLowerCase()) throw new NotFoundException('Return not found');
      const stage = s.returnStatus==='dispute_required' ? 'seller_decision' : s.returnStatus==='inspection_review' ? 'inspection' : null;
      if (!stage) throw new ConflictException('Return has no disputed decision');
      const [prior] = await m.query('SELECT id FROM return_disputes WHERE return_request_id=$1 AND stage=$2', [s.returnId,stage]) as unknown[];
      if (prior) throw new ConflictException('Dispute already exists');
      const [d] = await m.query('INSERT INTO return_disputes (return_request_id,stage,opened_by) VALUES ($1,$2,$3) RETURNING id',
        [s.returnId,stage,buyer]) as Array<{ id: string }>;
      const msg = await this.messageRow(m,d.id,buyer,'buyer',content);
      await this.finish(m,s,d.id,claim,buyer,'opened','seller_review',msg);
      return { disputeId: d.id, status: 'seller_review' };
    });
  }

  async message(disputeId: string, actor: string, key: string, message: string, evidence: string[] = []): Promise<Result> {
    this.validate(disputeId,actor,key);
    const content = this.content(message,evidence);
    return this.command(null,disputeId,actor,key,'message',content,async (m,s,d,claim) => {
      if (!d || d.status==='resolved') throw new ConflictException('Dispute is closed');
      const role = s.buyerId===actor.toLowerCase() ? 'buyer' : s.sellerUserId===actor.toLowerCase() ? 'seller' : null;
      if (!role) throw new NotFoundException('Dispute not found');
      const msg = await this.messageRow(m,d.id,actor,role,content);
      await this.finish(m,s,d.id,claim,actor,'message',d.status,msg);
      return { disputeId: d.id, status: d.status };
    });
  }

  async escalate(disputeId: string, buyer: string, key: string): Promise<Result> {
    this.validate(disputeId,buyer,key);
    return this.command(null,disputeId,buyer,key,'escalate',null,async (m,s,d,claim) => {
      if (s.buyerId!==buyer.toLowerCase()) throw new NotFoundException('Dispute not found');
      if (!d || d.status!=='seller_review') throw new ConflictException('Dispute cannot be escalated');
      await m.query("UPDATE return_disputes SET status='escalated',escalated_at=clock_timestamp() WHERE id=$1", [d.id]);
      await this.finish(m,s,d.id,claim,buyer,'escalated','escalated');
      return { disputeId: d.id, status: 'escalated' };
    });
  }

  async resolve(disputeId: string, reference: string, key: string): Promise<Result> {
    if (!isUUID(disputeId) || typeof reference !== 'string' || !reference.trim() || reference.trim().length>160 ||
      typeof key !== 'string' || !/^[a-zA-Z0-9_.-]{1,100}$/.test(key)) throw new BadRequestException('Invalid resolution');
    const proof = await this.resolutions.confirmed(disputeId.toLowerCase(),reference.trim());
    if (!proof || proof.disputeId!==disputeId.toLowerCase() || proof.reference!==reference.trim() || !isUUID(proof.actorId) ||
      !['uphold','reconsider'].includes(proof.outcome) || typeof proof.note!=='string' || !proof.note.trim() || proof.note.trim().length>1000) {
      throw new ConflictException('Support resolution is unavailable');
    }
    return this.command(null,disputeId,proof.actorId,key,'resolve',proof,async (m,s,d,claim) => {
      if (!d || d.status!=='escalated') throw new ConflictException('Dispute is not escalated');
      if ((d.stage==='seller_decision' && s.returnStatus!=='dispute_required') ||
        (d.stage==='inspection' && s.returnStatus!=='inspection_review')) throw new ConflictException('Return stage changed');
      await m.query(`UPDATE return_disputes SET status='resolved',resolved_at=clock_timestamp(),resolution_actor_id=$2,
        resolution_reference=$3,resolution_outcome=$4,resolution_note=$5 WHERE id=$1`,
      [d.id,proof.actorId,proof.reference,proof.outcome,proof.note.trim()]);
      if (d.stage==='seller_decision' && s.returnStatus==='dispute_required') {
        await m.query('UPDATE return_requests SET status=$2 WHERE id=$1', [s.returnId,proof.outcome==='uphold' ? 'resolved' : 'approved']);
      } else if (d.stage==='inspection' && proof.outcome==='uphold') await finishUpheldInspection(m,s.returnId);
      await this.finish(m,s,d.id,claim,proof.actorId,'resolved','resolved');
      return { disputeId: d.id, status: 'resolved' };
    });
  }

  private validate(id: string, actor: string, key: string) {
    if (!isUUID(id) || !isUUID(actor) || typeof key!=='string' || !/^[a-zA-Z0-9_.-]{1,100}$/.test(key)) throw new BadRequestException('Invalid dispute command');
  }
  private content(message: string, evidence: string[]) {
    if (typeof message!=='string' || !message.trim() || message.trim().length>2000 || !Array.isArray(evidence) || evidence.length>10 ||
      evidence.some((e) => typeof e!=='string' || !e.trim() || e.trim().length>160)) throw new BadRequestException('Invalid dispute message');
    return { message: message.trim(), evidence: [...new Set(evidence.map((e) => e.trim()))].sort() };
  }
  private async command(returnId: string | null, disputeId: string | null, actor: string, key: string, kind: string, payload: unknown,
    run: (m: EntityManager, s: Scope, d: Dispute | null, claim: string) => Promise<Result>): Promise<Result> {
    actor = actor.toLowerCase();
    const target = (returnId ?? disputeId)!.toLowerCase();
    const hash = createHash('sha256').update(JSON.stringify([target,payload])).digest('hex');
    return this.db.transaction('READ COMMITTED',async (m) => {
      const [claim] = await m.query(`INSERT INTO order_operation_claims (operation_type,scope_id,operation_key,request_hash)
        VALUES ('return_command',$1,$2,$3) ON CONFLICT DO NOTHING RETURNING id`, [actor,'dispute-' + kind + ':' + key,hash]) as Array<{ id: string }>;
      if (!claim) {
        const [prior] = await m.query(`SELECT c.request_hash,c.state,c.result_reference,e.result_status FROM order_operation_claims c
          LEFT JOIN return_dispute_events e ON e.operation_claim_id=c.id WHERE c.operation_type='return_command' AND c.scope_id=$1 AND c.operation_key=$2`,
        [actor,'dispute-' + kind + ':' + key]) as Array<{ request_hash: string; state: string; result_reference: string; result_status: Status }>;
        if (!prior || prior.request_hash!==hash || prior.state!=='completed' || !prior.result_status) throw new ConflictException('Dispute command key differs');
        return { disputeId: prior.result_reference, status: prior.result_status };
      }
      const [row] = await m.query(`SELECT r.id AS return_id,r.parent_order_id,r.buyer_user_id,r.seller_profile_id,r.seller_order_id,r.status,p.user_id
        FROM return_requests r JOIN seller_profiles p ON p.id=r.seller_profile_id
        WHERE r.id=coalesce($1::uuid,(SELECT return_request_id FROM return_disputes WHERE id=$2))`,
      [returnId,disputeId]) as Array<{ return_id: string; parent_order_id: string; buyer_user_id: string; seller_profile_id: string;
        seller_order_id: string; status: string; user_id: string }>;
      if (!row) throw new NotFoundException('Return dispute not found');
      await m.query('SELECT id FROM parent_orders WHERE id=$1 FOR UPDATE', [row.parent_order_id]);
      await m.query('SELECT id FROM seller_profiles WHERE id=$1 FOR UPDATE', [row.seller_profile_id]);
      await m.query('SELECT id FROM seller_orders WHERE id=$1 FOR UPDATE', [row.seller_order_id]);
      const [current] = await m.query('SELECT status FROM return_requests WHERE id=$1 FOR UPDATE', [row.return_id]) as Array<{ status: string }>;
      const [d] = disputeId ? await m.query('SELECT id,stage,status FROM return_disputes WHERE id=$1 FOR UPDATE', [disputeId]) as Dispute[] : [];
      return run(m,{ returnId: row.return_id, parentId: row.parent_order_id, buyerId: row.buyer_user_id,
        sellerUserId: row.user_id, sellerId: row.seller_profile_id, sellerOrderId: row.seller_order_id, returnStatus: current.status },d ?? null,claim.id);
    });
  }
  private async messageRow(m: EntityManager, id: string, actor: string, role: 'buyer' | 'seller', content: { message: string; evidence: string[] }) {
    const [row] = await m.query(`INSERT INTO return_dispute_messages (dispute_id,actor_user_id,actor_role,message,evidence_references)
      VALUES ($1,$2,$3,$4,$5::jsonb) RETURNING id`, [id,actor,role,content.message,JSON.stringify(content.evidence)]) as Array<{ id: string }>;
    return row.id;
  }
  private async finish(m: EntityManager, s: Scope, id: string, claim: string, actor: string, action: string, status: Status, messageId: string | null = null) {
    await m.query(`INSERT INTO return_dispute_events (dispute_id,action,result_status,actor_user_id,operation_claim_id,message_id)
      VALUES ($1,$2,$3,$4,$5,$6)`, [id,action,status,actor,claim,messageId]);
    await m.query("UPDATE order_operation_claims SET state='completed',result_reference=$2,completed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1", [claim,id]);
    await this.outbox.enqueue(m,{ eventType: 'return.dispute_' + action, aggregateType: 'parent_order', aggregateId: s.parentId,
      aggregateVersion: 1, idempotencyKey: 'return:dispute:' + claim, payload: { referenceId: id } });
  }
}
