import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { OutboxService } from '../outbox/outbox.service.js';
import type { OutboxLease } from '../outbox/outbox.service.js';
import { NOTIFICATION_EVENTS } from './notification-events.js';
import type { NotificationEvent } from './notification-events.js';
import { renderNotification } from './notification-templates.js';
import type { NotificationLocale, NotificationTemplate } from './notification-templates.js';

export type NotificationChannel = 'sms' | 'telegram' | 'email' | 'push';
export type NotificationRoute = { channel: NotificationChannel; locale: NotificationLocale; provider: string };
/** Product-approved preferences and locale fallback. The default delivers to the center only. */
export abstract class NotificationPreferences {
  abstract routes(m: EntityManager, userId: string, template: NotificationTemplate): Promise<NotificationRoute[]>;
}
@Injectable()
export class CenterOnlyNotificationPreferences extends NotificationPreferences {
  async routes(): Promise<NotificationRoute[]> { return []; }
}
export type NotificationMessage = { deliveryId: string; idempotencyKey: string; userId: string;
  channel: NotificationChannel; locale: NotificationLocale; text: string };
export type NotificationResult = { kind: 'unknown' | 'not_found' } | {
  kind: 'sent' | 'pending' | 'failed'; deliveryId: string; providerReference: string | null;
};
/** Resolves the approved destination and supports idempotent send and lookup.
 * failed is definitive; uncertain outcomes use unknown. not_found means conclusive absence. */
export interface NotificationProvider {
  send(message: NotificationMessage, signal: AbortSignal): Promise<NotificationResult>;
  lookup(message: NotificationMessage, signal: AbortSignal): Promise<NotificationResult>;
}
export abstract class NotificationProviders {
  abstract get configured(): boolean;
  abstract get(name: string, channel: NotificationChannel): NotificationProvider | undefined;
}
@Injectable()
export class UnconfiguredNotificationProviders extends NotificationProviders {
  get configured() { return false; }
  get(): undefined { return undefined; }
}

type Recipient = { user: string; template: NotificationTemplate; parameters: Record<string,string> };
type CenterRow = { id: string; template_key: NotificationTemplate; template_version: number; parameters: Record<string,string>;
  read_at: Date | null; created_at: Date; cursor_at: string };
type DeliveryRow = { id: string; user_id: string; channel: NotificationChannel; locale: NotificationLocale; provider: string;
  status: string; provider_reference: string | null; template_key: NotificationTemplate; template_version: number; parameters: Record<string,string> };

@Injectable()
export class NotificationCenterService {
  constructor(private readonly db: DataSource, private readonly outbox: OutboxService,
    private readonly preferences: NotificationPreferences, private readonly providers: NotificationProviders) {}

  async list(user: string, locale: NotificationLocale, limit=20, cursor?: { at: string; id: string }) {
    if (!isUUID(user) || !['uz','ru','en'].includes(locale) || !Number.isSafeInteger(limit) || limit<1 || limit>100 ||
      (cursor && (!isUUID(cursor.id) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(cursor.at) ||
        !Number.isFinite(Date.parse(cursor.at))))) throw new ConflictException('Invalid notification query');
    const rows=await this.db.query(`SELECT id,template_key,template_version,parameters,read_at,created_at,
      to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at FROM notifications
      WHERE user_id=$1 AND ($2::timestamptz IS NULL OR (created_at,id)<($2::timestamptz,$3::uuid))
      ORDER BY created_at DESC,id DESC LIMIT $4`, [user,cursor?.at ?? null,cursor?.id ?? null,limit+1]) as CenterRow[];
    const page=rows.slice(0,limit);
    const last=page[page.length-1];
    return { items: page.map((r) => ({ id: r.id, text: renderNotification(r.template_key,r.template_version,locale,r.parameters),
      readAt: r.read_at, createdAt: r.created_at })),
      nextCursor: rows.length>limit ? { at: last.cursor_at, id: last.id } : null };
  }

  async markRead(user: string, id: string): Promise<void> {
    if (!isUUID(user) || !isUUID(id)) throw new NotFoundException('Notification not found');
    await this.db.transaction('READ COMMITTED',async (m) => {
      const [row]=await m.query('SELECT read_at FROM notifications WHERE id=$1 AND user_id=$2 FOR UPDATE', [id,user]) as Array<{ read_at: Date | null }>;
      if (!row) throw new NotFoundException('Notification not found');
      if (!row.read_at) await m.query('UPDATE notifications SET read_at=clock_timestamp() WHERE id=$1 AND user_id=$2', [id,user]);
    });
  }

  async runBatch(owner: string, limit=20): Promise<{ claimed: number; errors: number }> {
    if (!Number.isSafeInteger(limit) || limit<1 || limit>100) throw new RangeError('Invalid notification batch size');
    const types=NOTIFICATION_EVENTS.map((e) => 'notification.' + e);
    if (this.providers.configured) types.push('notification.deliver');
    let claimed=0, errors=0;
    for (let i=0; i<limit; i++) {
      const [lease]=await this.outbox.claim(owner,1,60,types);
      if (!lease) break;
      claimed++;
      try {
        if (lease.event_type==='notification.deliver') await this.deliver(lease);
        else await this.project(lease);
      } catch {
        errors++;
        try {
          await this.db.transaction('READ COMMITTED',async (m) => {
            if (lease.event_type!=='notification.deliver' && lease.attempts>=20) {
              await this.outbox.finish(m,lease,{ status: 'dead_letter', errorCategory: 'notification_review' });
            } else await this.retry(m,lease,'notification_review');
          });
        } catch { /* Lease expired. */ }
      }
    }
    return { claimed, errors };
  }

  private async project(lease: OutboxLease) {
    const event=lease.event_type.slice('notification.'.length) as NotificationEvent;
    const ref=lease.payload.referenceId;
    if (!NOTIFICATION_EVENTS.includes(event) || !ref || !isUUID(ref)) throw new ConflictException('Invalid notification event');
    await this.db.transaction('READ COMMITTED',async (m) => {
      const recipients=await this.recipients(m,event,lease.aggregate_type,lease.aggregate_id,ref);
      for (const r of recipients) {
        const [notification]=await m.query(`INSERT INTO notifications
          (source_event_id,user_id,template_key,template_version,parameters) VALUES ($1,$2,$3,1,$4::jsonb)
          ON CONFLICT(source_event_id,user_id,template_key) DO NOTHING RETURNING id`,
        [lease.id,r.user,r.template,JSON.stringify(r.parameters)]) as Array<{ id: string }>;
        if (!notification) continue;
        const routes=await this.preferences.routes(m,r.user,r.template);
        const seen=new Set<string>();
        for (const route of routes) {
          if (!['sms','telegram','email','push'].includes(route.channel) || !['uz','ru','en'].includes(route.locale) ||
            typeof route.provider!=='string' || !route.provider.trim() || route.provider.length>64 || seen.has(route.channel)) {
            throw new ConflictException('Invalid notification route');
          }
          seen.add(route.channel);
          const [delivery]=await m.query(`INSERT INTO notification_deliveries
            (notification_id,channel,locale,provider,status) VALUES ($1,$2,$3,$4,'pending') RETURNING id`,
          [notification.id,route.channel,route.locale,route.provider]) as Array<{ id: string }>;
          await this.outbox.enqueue(m,{ eventType: 'notification.deliver', aggregateType: 'notification_delivery',
            aggregateId: delivery.id, aggregateVersion: 1, idempotencyKey: 'notification:delivery:' + delivery.id,
            payload: { referenceId: delivery.id } });
        }
      }
      await this.outbox.finish(m,lease,{ status: 'processed' });
    });
  }

  private async recipients(m: EntityManager, event: NotificationEvent, aggregateType: string, aggregate: string, ref: string): Promise<Recipient[]> {
    if (event.startsWith('payout_')) {
      if (aggregateType!=='seller_payout' || aggregate!==ref) throw new ConflictException('Invalid payout notification');
      const [p]=await m.query(`SELECT s.user_id,p.amount,p.fee,p.status FROM seller_payouts p
        JOIN seller_profiles s ON s.id=p.seller_profile_id WHERE p.id=$1`, [ref]) as Array<{ user_id: string; amount: string; fee: string; status: string }>;
      const status=event.slice('payout_'.length);
      if (!p || p.status!==status) throw new ConflictException('Payout notification evidence missing');
      return [{ user: p.user_id, template: event as NotificationTemplate,
        parameters: { amount: (BigInt(p.amount)-(status==='succeeded' ? BigInt(p.fee) : 0n)).toString() } }];
    }
    if (aggregateType!=='parent_order') throw new ConflictException('Invalid order notification');
    const [parent]=await m.query('SELECT buyer_user_id,public_order_number FROM parent_orders WHERE id=$1', [aggregate]) as
      Array<{ buyer_user_id: string; public_order_number: string }>;
    if (!parent) throw new ConflictException('Notification order missing');
    const buyer=parent.buyer_user_id, parameters={ order: parent.public_order_number };
    const buyerOnly=(template: NotificationTemplate): Recipient[] => [{ user: buyer, template, parameters }];
    const sellerUser=async (sql: string) => {
      const [row]=await m.query(sql,[ref,aggregate]) as Array<{ user_id: string }>;
      if (!row) throw new ConflictException('Notification source missing');
      return row.user_id;
    };
    if (event==='order_paid') {
      const [payment]=await m.query("SELECT 1 FROM payment_attempts WHERE id=$1 AND parent_order_id=$2 AND status='succeeded' AND result_category='confirmed'",
        [ref,aggregate]) as unknown[];
      if (!payment) throw new ConflictException('Payment notification evidence missing');
      const sellers=await m.query(`SELECT DISTINCT p.user_id FROM payment_allocations a JOIN seller_profiles p ON p.id=a.seller_profile_id
        WHERE a.payment_attempt_id=$1 AND a.parent_order_id=$2 ORDER BY p.user_id`, [ref,aggregate]) as Array<{ user_id: string }>;
      return [...buyerOnly('order_paid_buyer'),...sellers.map((s) => ({ user: s.user_id, template: 'order_paid_seller' as const, parameters }))];
    }
    if (event==='seller_accepted' || event==='seller_cancelled' || event==='order_completed') {
      const seller=await sellerUser(`SELECT p.user_id FROM seller_orders s JOIN seller_profiles p ON p.id=s.seller_profile_id
        WHERE s.id=$1 AND s.parent_order_id=$2`);
      return event==='order_completed' ? [...buyerOnly('order_completed'),{ user: seller, template: 'order_completed', parameters }]
        : buyerOnly(event);
    }
    if (event==='return_requested') {
      const seller=await sellerUser(`SELECT p.user_id FROM return_requests r JOIN seller_profiles p ON p.id=r.seller_profile_id
        WHERE r.id=$1 AND r.parent_order_id=$2`);
      return [...buyerOnly('return_requested_buyer'),{ user: seller, template: 'return_requested_seller', parameters }];
    }
    if (event==='shipment_delivered' || event==='refund_succeeded') {
      const sql=event==='shipment_delivered' ? "SELECT 1 FROM shipments WHERE id=$1 AND parent_order_id=$2 AND status='delivered'"
        : "SELECT 1 FROM refunds WHERE id=$1 AND parent_order_id=$2 AND status='succeeded'";
      if (!(await m.query(sql,[ref,aggregate]) as unknown[]).length) throw new ConflictException('Notification source missing');
      return buyerOnly(event);
    }
    throw new ConflictException('Unknown notification source');
  }

  private async deliver(lease: OutboxLease) {
    const id=lease.payload.referenceId;
    if (lease.aggregate_type!=='notification_delivery' || !id || id!==lease.aggregate_id || !isUUID(id)) throw new ConflictException('Invalid delivery');
    const start=await this.db.transaction('READ COMMITTED',async (m) => {
      const d=await this.lockDelivery(m,id);
      if (d.status==='sent' || d.status==='failed') { await this.outbox.finish(m,lease,{ status: 'processed' }); return null; }
      const adapter=this.providers.get(d.provider,d.channel);
      if (!adapter) { await this.retry(m,lease,'notification_provider_unavailable'); return null; }
      const operation: 'send' | 'lookup'=d.status==='pending' ? 'send' : 'lookup';
      if (operation==='send') await m.query("UPDATE notification_deliveries SET status='processing',updated_at=clock_timestamp() WHERE id=$1", [id]);
      const operationId=randomUUID();
      await this.attempt(m,id,operationId,operation,'started');
      const message: NotificationMessage = { deliveryId: id, idempotencyKey: 'notification:' + id, userId: d.user_id,
        channel: d.channel, locale: d.locale, text: renderNotification(d.template_key,d.template_version,d.locale,d.parameters) };
      return { adapter, operation: operation as 'send' | 'lookup', operationId, message };
    });
    if (!start) return;
    const result=await this.call((signal) => start.adapter[start.operation](start.message,signal));
    await this.db.transaction('READ COMMITTED',async (m) => {
      const d=await this.lockDelivery(m,id);
      if (d.status==='sent' || d.status==='failed') { await this.outbox.finish(m,lease,{ status: 'processed' }); return; }
      const valid='deliveryId' in result && result.deliveryId===id &&
        (result.providerReference===null || (typeof result.providerReference==='string' && !!result.providerReference.trim() && result.providerReference.length<=160)) &&
        (result.kind==='failed' || !!result.providerReference) && (!d.provider_reference || d.provider_reference===result.providerReference);
      await this.attempt(m,id,start.operationId,start.operation,('deliveryId' in result && !valid) ? 'unknown' : result.kind);
      if (result.kind==='not_found' && start.operation==='lookup' && !d.provider_reference) {
        await m.query("UPDATE notification_deliveries SET status='pending',updated_at=clock_timestamp() WHERE id=$1", [id]);
      } else if (valid && 'deliveryId' in result) {
        const status=result.kind==='pending' ? 'processing' : result.kind;
        await m.query('UPDATE notification_deliveries SET status=$2,provider_reference=$3,updated_at=clock_timestamp() WHERE id=$1',
          [id,status,result.providerReference]);
        if (status==='sent' || status==='failed') { await this.outbox.finish(m,lease,{ status: 'processed' }); return; }
      }
      await this.retry(m,lease,'notification_unresolved');
    });
  }

  private async lockDelivery(m: EntityManager, id: string): Promise<DeliveryRow> {
    const [d]=await m.query(`SELECT d.*,n.user_id,n.template_key,n.template_version,n.parameters
      FROM notification_deliveries d JOIN notifications n ON n.id=d.notification_id WHERE d.id=$1 FOR UPDATE OF d`, [id]) as DeliveryRow[];
    if (!d) throw new ConflictException('Notification delivery missing');
    return d;
  }
  private async attempt(m: EntityManager, id: string, operationId: string, operation: 'send' | 'lookup',
    outcome: NotificationResult['kind'] | 'started') {
    await m.query('INSERT INTO notification_delivery_attempts (delivery_id,operation_id,operation,outcome) VALUES ($1,$2,$3,$4)',
      [id,operationId,operation,outcome]);
  }
  private async retry(m: EntityManager, lease: OutboxLease, category: string) {
    const [time]=await m.query("SELECT clock_timestamp()+interval '60 seconds' AS at") as Array<{ at: Date }>;
    await this.outbox.finish(m,lease,{ status: 'retry', retryAt: time.at, errorCategory: category });
  }
  private async call(fn: (signal: AbortSignal) => Promise<NotificationResult>): Promise<NotificationResult> {
    const controller=new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout=new Promise<NotificationResult>((resolve) => {
        timer=setTimeout(() => { controller.abort(); resolve({ kind: 'unknown' }); },15000);
      });
      const result=await Promise.race([fn(controller.signal),timeout]);
      return result && ['unknown','not_found','sent','pending','failed'].includes(result.kind) ? result : { kind: 'unknown' };
    } catch { return { kind: 'unknown' }; }
    finally { if (timer) clearTimeout(timer); }
  }
}
