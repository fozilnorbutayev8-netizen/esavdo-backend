import { ConflictException, Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { OutboxService } from '../outbox/outbox.service.js';
import type { OutboxLease } from '../outbox/outbox.service.js';

type JsonObject = Record<string,unknown>;
export type FiscalSourceAllocation = {
  sellerOrderId: string; sellerProfileId: string; amount: string; deliveryAmount: string; taxAmount: string | null;
  items: Array<{ orderItemId: string; quantity: number; amount: string; productName: string; variantName: string; sku: string }>;
};
export type FiscalSource = {
  kind: 'payment' | 'refund'; parentOrderId: string; paymentId: string; refundId: string | null;
  paymentCategory: string; refundReason: string | null; amount: string; currency: string;
  allocations: FiscalSourceAllocation[];
  original: { decision: 'skip' | 'issue'; policyVersion: string; documentId: string | null; status: string | null;
    provider: string | null; receiptNumber: string | null; data: JsonObject | null;
    allocations: Array<{ sellerOrderId: string; amount: string; taxAmount: string | null; details: JsonObject;
      correctedAmount: string; correctedTax: string }> } | null;
};
export type FiscalDecision = { kind: 'review' } | { kind: 'skip'; version: string } | {
  kind: 'issue'; version: string; provider: string; data: JsonObject;
  allocations: Array<{ sellerOrderId: string; amount: string; taxAmount: string | null; details: JsonObject }>;
};

/** Legal/operator-approved rules supply fiscal fields and decide the treatment of late payments. */
export abstract class FiscalPolicy {
  abstract get configured(): boolean;
  abstract evaluate(source: FiscalSource): FiscalDecision;
}
@Injectable()
export class UnconfiguredFiscalPolicy extends FiscalPolicy {
  get configured() { return false; }
  evaluate(): FiscalDecision { return { kind: 'review' }; }
}
export type FiscalRequest = {
  documentId: string; idempotencyKey: string; kind: 'receipt' | 'correction'; amount: string; currency: string;
  originalProviderDocumentId: string | null; data: JsonObject;
  allocations: Array<{ sellerOrderId: string; amount: string; taxAmount: string | null; details: JsonObject }>;
};
export type FiscalResult = { kind: 'unknown' | 'not_found' } | {
  kind: 'pending' | 'issued' | 'failed'; documentId: string; amount: string; currency: string;
  providerDocumentId: string | null; receiptNumber: string | null; verificationReference: string | null;
};
/** The adapter uses the stable document key for idempotent issuance and lookup.
 * not_found is conclusive absence of a document for that key. */
export interface FiscalProvider {
  issue(request: FiscalRequest, signal: AbortSignal): Promise<FiscalResult>;
  lookup(request: FiscalRequest, signal: AbortSignal): Promise<FiscalResult>;
}
export abstract class FiscalProviders {
  abstract get configured(): boolean;
  abstract get(name: string): FiscalProvider | undefined;
}
@Injectable()
export class UnconfiguredFiscalProviders extends FiscalProviders {
  get configured() { return false; }
  get(): undefined { return undefined; }
}

type DocumentRow = { id: string; kind: 'receipt' | 'correction'; amount: string; currency: string; provider: string;
  document_data: JsonObject; status: string; provider_document_id: string | null; original_provider_id: string | null };

@Injectable()
export class FiscalDocumentService {
  constructor(private readonly db: DataSource, private readonly outbox: OutboxService,
    private readonly policy: FiscalPolicy, private readonly providers: FiscalProviders) {}

  async runBatch(owner: string, limit = 10): Promise<{ claimed: number; errors: number }> {
    if (!Number.isSafeInteger(limit) || limit<1 || limit>100) throw new RangeError('Invalid fiscal batch size');
    const types = [
      ...(this.policy.configured ? ['fiscal.payment_recorded','fiscal.refund_recorded'] : []),
      ...(this.providers.configured ? ['fiscal.issue'] : []),
    ];
    if (!types.length) return { claimed: 0, errors: 0 };
    let claimed=0, errors=0;
    for (let i=0; i<limit; i++) {
      const [lease]=await this.outbox.claim(owner,1,60,types);
      if (!lease) break;
      claimed++;
      try {
        if (lease.event_type==='fiscal.issue') await this.issue(lease);
        else await this.prepare(lease);
      } catch {
        errors++;
        try {
          await this.db.transaction('READ COMMITTED',(m) => this.retry(m,lease,'fiscal_review'));
        } catch { /* Lease expired. */ }
      }
    }
    return { claimed, errors };
  }

  private async prepare(lease: OutboxLease) {
    const id=lease.payload.referenceId;
    if (lease.aggregate_type!=='parent_order' || !id || !isUUID(id)) throw new ConflictException('Invalid fiscal event');
    const refund=lease.event_type==='fiscal.refund_recorded';
    await this.db.transaction('READ COMMITTED',async (m) => {
      await m.query('SELECT id FROM parent_orders WHERE id=$1 FOR UPDATE', [lease.aggregate_id]);
      const [payment]=await m.query(refund
        ? `SELECT p.id,p.amount,p.currency,p.result_category FROM payment_attempts p JOIN refunds f ON f.payment_attempt_id=p.id
          WHERE f.id=$1 AND f.parent_order_id=$2 AND f.status='succeeded' AND p.status='succeeded'`
        : "SELECT id,amount,currency,result_category FROM payment_attempts WHERE id=$1 AND parent_order_id=$2 AND status='succeeded'",
      [id,lease.aggregate_id]) as Array<{ id: string; amount: string; currency: string; result_category: string }>;
      if (!payment || !['confirmed','late_success'].includes(payment.result_category)) throw new ConflictException('Fiscal payment evidence missing');
      const [existing]=await m.query(`SELECT id FROM fiscal_decisions WHERE payment_attempt_id=$1
        AND (($2::uuid IS NULL AND refund_id IS NULL) OR refund_id=$2)`, [payment.id,refund ? id : null]) as unknown[];
      if (existing) { await this.outbox.finish(m,lease,{ status: 'processed' }); return; }
      const [f]=refund ? await m.query('SELECT seller_order_id,amount,reason,return_request_id FROM refunds WHERE id=$1', [id]) as
        Array<{ seller_order_id: string; amount: string; reason: string; return_request_id: string | null }> : [];
      const allocations=await this.allocations(m,payment.id,f?.seller_order_id ?? null,f ? id : null,f?.return_request_id ?? null);
      const [original]=refund ? await m.query(`SELECT x.outcome,x.policy_version,d.id,d.status,d.provider,d.kind,d.receipt_number,d.document_data FROM fiscal_decisions x
        LEFT JOIN fiscal_documents d ON d.decision_id=x.id WHERE x.payment_attempt_id=$1 AND x.refund_id IS NULL`, [payment.id]) as
        Array<{ outcome: 'skip' | 'issue'; policy_version: string; id: string | null; status: string | null; provider: string | null;
          kind: string | null; receipt_number: string | null; document_data: JsonObject | null }> : [];
      const originalRows=original?.id ? await m.query(`SELECT a.seller_order_id,a.amount,a.tax_amount,a.details,
        coalesce((SELECT sum(c.amount) FROM fiscal_allocations c JOIN fiscal_documents d ON d.id=c.document_id
          WHERE d.original_document_id=a.document_id AND c.seller_order_id=a.seller_order_id),0) AS corrected_amount,
        coalesce((SELECT sum(c.tax_amount) FROM fiscal_allocations c JOIN fiscal_documents d ON d.id=c.document_id
          WHERE d.original_document_id=a.document_id AND c.seller_order_id=a.seller_order_id),0) AS corrected_tax
        FROM fiscal_allocations a WHERE a.document_id=$1 ORDER BY a.seller_order_id`, [original.id]) as Array<{
          seller_order_id: string; amount: string; tax_amount: string | null; details: JsonObject; corrected_amount: string; corrected_tax: string;
        }> : [];
      const source: FiscalSource = { kind: refund ? 'refund' : 'payment', parentOrderId: lease.aggregate_id, paymentId: payment.id,
        refundId: refund ? id : null, paymentCategory: payment.result_category, refundReason: f?.reason ?? null,
        amount: f?.amount ?? payment.amount, currency: payment.currency, allocations,
        original: original ? { decision: original.outcome, policyVersion: original.policy_version, documentId: original.id,
          status: original.status, provider: original.provider, receiptNumber: original.receipt_number, data: original.document_data,
          allocations: originalRows.map((a) => ({ sellerOrderId: a.seller_order_id, amount: a.amount, taxAmount: a.tax_amount,
            details: a.details, correctedAmount: a.corrected_amount, correctedTax: a.corrected_tax })) } : null };
      if (allocations.reduce((sum,a) => sum+this.money(a.amount),0n)!==this.money(source.amount)) throw new ConflictException('Fiscal source does not balance');
      if (refund && !original) { await this.retry(m,lease,'awaiting_fiscal_payment'); return; }
      const decision=this.policy.evaluate(source);
      if (decision.kind==='review') {
        await this.outbox.finish(m,lease,{ status: 'dead_letter', errorCategory: 'fiscal_policy_review' }); return;
      }
      if (!this.label(decision.version,64)) throw new ConflictException('Fiscal policy version required');
      if (decision.kind==='issue') {
        if (payment.result_category==='late_success' || (refund && (!original?.id || original.kind!=='receipt'))) {
          throw new ConflictException('Fiscal issuance requires a confirmed original payment and receipt');
        }
        if (refund && original.status!=='issued') { await this.retry(m,lease,'awaiting_fiscal_receipt'); return; }
        if (!this.label(decision.provider,64) || (refund && original.provider!==decision.provider)) throw new ConflictException('Fiscal provider differs');
        this.validate(decision,source);
        if (refund) await this.checkCorrectionCap(m,original.id!,decision);
      }
      const [record]=await m.query(`INSERT INTO fiscal_decisions
        (parent_order_id,payment_attempt_id,refund_id,outcome,policy_version) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [lease.aggregate_id,payment.id,refund ? id : null,decision.kind,decision.version]) as Array<{ id: string }>;
      if (decision.kind==='issue') {
        const [doc]=await m.query(`INSERT INTO fiscal_documents
          (decision_id,parent_order_id,kind,original_document_id,provider,amount,currency,document_data,status)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,'requested') RETURNING id`,
        [record.id,lease.aggregate_id,refund ? 'correction' : 'receipt',refund ? original.id : null,
          decision.provider,source.amount,source.currency,JSON.stringify(decision.data)]) as Array<{ id: string }>;
        for (const a of decision.allocations) {
          const scope=allocations.find((s) => s.sellerOrderId===a.sellerOrderId)!;
          await m.query(`INSERT INTO fiscal_allocations (document_id,parent_order_id,seller_order_id,seller_profile_id,amount,tax_amount,details)
            VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
          [doc.id,lease.aggregate_id,a.sellerOrderId,scope.sellerProfileId,a.amount,a.taxAmount,JSON.stringify(a.details)]);
        }
        await this.outbox.enqueue(m,{ eventType: 'fiscal.issue', aggregateType: 'fiscal_document', aggregateId: doc.id,
          aggregateVersion: 1, idempotencyKey: 'fiscal:issue:' + doc.id, payload: { referenceId: doc.id } });
      }
      await this.outbox.finish(m,lease,{ status: 'processed' });
    });
  }

  private async allocations(m: EntityManager, payment: string, seller: string | null, refund: string | null, returnId: string | null)
    : Promise<FiscalSourceAllocation[]> {
    const rows=await m.query(`SELECT seller_order_id,seller_profile_id,total_amount,delivery_amount,tax_amount
      FROM payment_allocations WHERE payment_attempt_id=$1 AND ($2::uuid IS NULL OR seller_order_id=$2) ORDER BY seller_order_id`,
    [payment,seller]) as Array<{ seller_order_id: string; seller_profile_id: string; total_amount: string; delivery_amount: string; tax_amount: string | null }>;
    const result: FiscalSourceAllocation[]=[];
    for (const row of rows) {
      const items=await m.query(`SELECT i.id AS order_item_id,coalesce(f.quantity,i.quantity) AS quantity,
        coalesce(f.amount,i.net_line_amount) AS amount,i.product_name_snapshot,i.variant_name_snapshot,i.sku_snapshot
        FROM order_items i LEFT JOIN refund_items f ON f.order_item_id=i.id AND f.refund_id=$2
        WHERE i.seller_order_id=$1 AND ($2::uuid IS NULL OR f.order_item_id IS NOT NULL) ORDER BY i.id`,
      [row.seller_order_id,refund]) as Array<{ order_item_id: string; quantity: number; amount: string;
        product_name_snapshot: string; variant_name_snapshot: string; sku_snapshot: string }>;
      let delivery=row.delivery_amount, tax=row.tax_amount, amount=row.total_amount;
      if (refund) {
        const [f]=await m.query('SELECT amount FROM refunds WHERE id=$1', [refund]) as Array<{ amount: string }>;
        amount=f.amount;
        if (returnId) {
          const [calc]=await m.query('SELECT delivery_amount,tax_amount FROM return_refund_calculations WHERE return_request_id=$1 AND refund_id=$2',
            [returnId,refund]) as Array<{ delivery_amount: string; tax_amount: string }>;
          if (!calc) throw new ConflictException('Fiscal refund calculation missing');
          delivery=calc.delivery_amount; tax=calc.tax_amount;
        }
      }
      if (items.reduce((s,i) => s+this.money(i.amount),0n)+this.money(delivery)+this.money(tax ?? '0')!==this.money(amount)) {
        throw new ConflictException('Fiscal allocation source differs');
      }
      result.push({ sellerOrderId: row.seller_order_id, sellerProfileId: row.seller_profile_id, amount, deliveryAmount: delivery, taxAmount: tax,
        items: items.map((i) => ({ orderItemId: i.order_item_id, quantity: i.quantity, amount: i.amount,
          productName: i.product_name_snapshot, variantName: i.variant_name_snapshot, sku: i.sku_snapshot })) });
    }
    if (!result.length || (seller && result.length!==1)) throw new ConflictException('Fiscal allocation missing');
    return result;
  }

  private validate(decision: Extract<FiscalDecision,{ kind: 'issue' }>, source: FiscalSource) {
    if (!this.object(decision.data) || !Array.isArray(decision.allocations) || decision.allocations.length!==source.allocations.length) {
      throw new ConflictException('Invalid fiscal document data');
    }
    const seen=new Set<string>();
    for (const a of decision.allocations) {
      const s=source.allocations.find((v) => v.sellerOrderId===a.sellerOrderId);
      if (!s || seen.has(a.sellerOrderId) || this.money(a.amount)!==this.money(s.amount) ||
        (a.taxAmount!==null && this.money(a.taxAmount)>this.money(a.amount)) ||
        (s.taxAmount!==null && a.taxAmount!==s.taxAmount) || !this.object(a.details)) throw new ConflictException('Invalid fiscal allocation');
      seen.add(a.sellerOrderId);
    }
  }

  private async checkCorrectionCap(m: EntityManager, original: string, decision: Extract<FiscalDecision,{ kind: 'issue' }>) {
    const rows=await m.query(`SELECT a.seller_order_id,a.amount,a.tax_amount,coalesce((SELECT sum(c.amount) FROM fiscal_allocations c
      JOIN fiscal_documents d ON d.id=c.document_id WHERE d.original_document_id=$1 AND c.seller_order_id=a.seller_order_id),0) AS corrected,
      coalesce((SELECT sum(c.tax_amount) FROM fiscal_allocations c JOIN fiscal_documents d ON d.id=c.document_id
        WHERE d.original_document_id=$1 AND c.seller_order_id=a.seller_order_id),0) AS corrected_tax
      FROM fiscal_allocations a WHERE a.document_id=$1`, [original]) as Array<{
        seller_order_id: string; amount: string; tax_amount: string | null; corrected: string; corrected_tax: string;
      }>;
    for (const a of decision.allocations) {
      const row=rows.find((r) => r.seller_order_id===a.sellerOrderId);
      if (!row || this.money(a.amount)+this.money(row.corrected)>this.money(row.amount) ||
        (row.tax_amount===null ? a.taxAmount!==null : a.taxAmount===null ||
          this.money(a.taxAmount)+this.money(row.corrected_tax)>this.money(row.tax_amount))) {
        throw new ConflictException('Fiscal correction exceeds receipt');
      }
    }
  }

  private money(v: string): bigint {
    if (typeof v!=='string' || !/^(0|[1-9][0-9]{0,19})$/.test(v)) throw new ConflictException('Invalid fiscal amount');
    return BigInt(v);
  }
  private label(v: string, max: number) { return typeof v==='string' && !!v.trim() && v.length<=max; }
  private object(v: unknown): v is JsonObject {
    if (!v || typeof v!=='object' || Array.isArray(v)) return false;
    try { const json=JSON.stringify(v); return !!json && Buffer.byteLength(json,'utf8')<=65536; } catch { return false; }
  }
  private async retry(m: EntityManager, lease: OutboxLease, category: string) {
    const [time]=await m.query("SELECT clock_timestamp()+interval '60 seconds' AS at") as Array<{ at: Date }>;
    await this.outbox.finish(m,lease,{ status: 'retry', retryAt: time.at, errorCategory: category });
  }

  private async issue(lease: OutboxLease) {
    const id=lease.payload.referenceId;
    if (lease.aggregate_type!=='fiscal_document' || id!==lease.aggregate_id || !id || !isUUID(id)) {
      throw new ConflictException('Invalid fiscal issuance event');
    }
    const start=await this.db.transaction('READ COMMITTED',async (m) => {
      const doc=await this.lockDocument(m,id);
      if (doc.status==='issued' || doc.status==='failed') {
        await this.outbox.finish(m,lease,{ status: 'processed' }); return null;
      }
      const adapter=this.providers.get(doc.provider);
      if (!adapter) { await this.retry(m,lease,'fiscal_provider_unavailable'); return null; }
      const initiate=doc.status==='requested';
      if (initiate) await m.query("UPDATE fiscal_documents SET status='processing',updated_at=clock_timestamp() WHERE id=$1", [id]);
      const rows=await m.query(`SELECT seller_order_id,amount,tax_amount,details FROM fiscal_allocations
        WHERE document_id=$1 ORDER BY seller_order_id`, [id]) as Array<{ seller_order_id: string; amount: string; tax_amount: string | null; details: JsonObject }>;
      const request: FiscalRequest = { documentId: id, idempotencyKey: 'fiscal:' + id, kind: doc.kind,
        amount: doc.amount, currency: doc.currency, originalProviderDocumentId: doc.original_provider_id, data: doc.document_data,
        allocations: rows.map((a) => ({ sellerOrderId: a.seller_order_id, amount: a.amount, taxAmount: a.tax_amount, details: a.details })) };
      return { adapter, initiate, request, providerId: doc.provider_document_id };
    });
    if (!start) return;
    let result=await this.call((signal) => start.initiate
      ? start.adapter.issue(start.request,signal) : start.adapter.lookup(start.request,signal));
    if (result.kind==='not_found' && !start.initiate && !start.providerId) {
      result=await this.call((signal) => start.adapter.issue(start.request,signal));
    }
    await this.db.transaction('READ COMMITTED',async (m) => {
      const doc=await this.lockDocument(m,id);
      if (doc.status==='issued' || doc.status==='failed') { await this.outbox.finish(m,lease,{ status: 'processed' }); return; }
      const valid='documentId' in result && result.documentId===id && result.amount===doc.amount && result.currency===doc.currency &&
        (result.providerDocumentId===null || this.label(result.providerDocumentId,160)) &&
        (result.receiptNumber===null || this.label(result.receiptNumber,160)) &&
        (result.verificationReference===null || this.label(result.verificationReference,500)) &&
        (result.kind==='failed' || !!result.providerDocumentId) && (result.kind!=='issued' || !!result.receiptNumber) &&
        (!doc.provider_document_id || doc.provider_document_id===result.providerDocumentId);
      if (!valid || !('documentId' in result) || result.kind==='pending') {
        if (valid && 'documentId' in result && result.providerDocumentId) {
          await m.query("UPDATE fiscal_documents SET provider_document_id=$2,updated_at=clock_timestamp() WHERE id=$1", [id,result.providerDocumentId]);
        }
        await this.retry(m,lease,'fiscal_unresolved'); return;
      }
      await m.query(`UPDATE fiscal_documents SET status=$2,provider_document_id=$3,receipt_number=$4,
        verification_reference=$5,updated_at=clock_timestamp() WHERE id=$1`,
      [id,result.kind==='issued' ? 'issued' : 'failed',result.providerDocumentId,result.receiptNumber,result.verificationReference]);
      await this.outbox.finish(m,lease,{ status: 'processed' });
    });
  }

  private async lockDocument(m: EntityManager, id: string): Promise<DocumentRow> {
    const [doc]=await m.query(`SELECT d.*,o.provider_document_id AS original_provider_id
      FROM fiscal_documents d LEFT JOIN fiscal_documents o ON o.id=d.original_document_id
      WHERE d.id=$1 FOR UPDATE OF d`, [id]) as DocumentRow[];
    if (!doc) throw new ConflictException('Fiscal document missing');
    return doc;
  }

  private async call(fn: (signal: AbortSignal) => Promise<FiscalResult>): Promise<FiscalResult> {
    const controller=new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout=new Promise<FiscalResult>((resolve) => {
        timer=setTimeout(() => { controller.abort(); resolve({ kind: 'unknown' }); },15000);
      });
      const result=await Promise.race([fn(controller.signal),timeout]);
      return result && ['unknown','not_found','pending','issued','failed'].includes(result.kind) ? result : { kind: 'unknown' };
    } catch { return { kind: 'unknown' }; }
    finally { if (timer) clearTimeout(timer); }
  }
}
