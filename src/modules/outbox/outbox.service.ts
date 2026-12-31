import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import type { OutboxPayload } from './outbox-event.entity.js';

type Enqueue = {
  eventType: string; aggregateType: string; aggregateId: string; aggregateVersion: number;
  idempotencyKey: string; payload?: OutboxPayload; availableAt?: Date;
};
export type OutboxLease = {
  id: string; event_type: string; aggregate_type: string; aggregate_id: string; aggregate_version: number;
  idempotency_key: string; payload: OutboxPayload; attempts: number; lease_token: string; lease_until: Date;
};
export type OutboxOutcome =
  | { status: 'processed' }
  | { status: 'retry'; retryAt: Date; errorCategory: string }
  | { status: 'dead_letter'; errorCategory: string };

/** Persistence primitives only. Dispatch and provider I/O belong outside transactions. */
@Injectable()
export class OutboxService {
  constructor(private readonly dataSource: DataSource) {}

  async enqueue(manager: EntityManager, input: Enqueue): Promise<string> {
    this.requireTransaction(manager);
    const validName = (s: unknown, max: number) => typeof s === 'string' && s.length <= max && /^[a-z][a-z0-9_.-]*$/.test(s);
    const validDate = (d: unknown) => d instanceof Date && Number.isFinite(d.getTime());
    if (!input || !validName(input.eventType,80) || !validName(input.aggregateType,64) ||
      !isUUID(input.aggregateId) || !Number.isSafeInteger(input.aggregateVersion) ||
      input.aggregateVersion < 1 || input.aggregateVersion > 2147483647 ||
      typeof input.idempotencyKey !== 'string' || !/^[a-zA-Z0-9:._/-]{1,255}$/.test(input.idempotencyKey) ||
      (input.availableAt !== undefined && !validDate(input.availableAt))) throw new BadRequestException('Invalid outbox envelope');
    const payload = input.payload ?? {};
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
      Object.keys(payload).some((k) => !['referenceId','correlationId'].includes(k)) ||
      Object.values(payload).some((v) => typeof v !== 'string' || !isUUID(v))) {
      throw new BadRequestException('Invalid outbox payload');
    }
    const normalized = Object.fromEntries(Object.entries(payload).map(([k,v]) => [k,v.toLowerCase()]));
    const params = [input.eventType,input.aggregateType,input.aggregateId.toLowerCase(),input.aggregateVersion,
      input.idempotencyKey,JSON.stringify(normalized),input.availableAt ?? null];
    const inserted = await manager.query(
      'INSERT INTO outbox_events (event_type,aggregate_type,aggregate_id,aggregate_version,idempotency_key,payload,available_at) ' +
      'VALUES ($1,$2,$3,$4,$5,$6::jsonb,coalesce($7::timestamptz,now())) ON CONFLICT (idempotency_key) DO NOTHING RETURNING id',
      params,
    ) as Array<{ id: string }>;
    if (inserted[0]) return inserted[0].id;
    const [existing] = await manager.query(
      'SELECT id FROM outbox_events WHERE event_type=$1 AND aggregate_type=$2 AND aggregate_id=$3 AND aggregate_version=$4 ' +
      'AND idempotency_key=$5 AND payload=$6::jsonb AND ($7::timestamptz IS NULL OR available_at=$7)',
      params,
    ) as Array<{ id: string }>;
    if (!existing) throw new ConflictException('Outbox key belongs to a different envelope');
    return existing.id;
  }

  /** Call from a worker outside any aggregate transaction. The lease commits before returning. */
  async claim(owner: string, limit: number, leaseSeconds: number, eventTypes?: readonly string[]): Promise<OutboxLease[]> {
    if (typeof owner !== 'string' || !/^[a-zA-Z0-9_.-]{1,80}$/.test(owner) ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
      !Number.isSafeInteger(leaseSeconds) || leaseSeconds < 1 || leaseSeconds > 300 ||
      (eventTypes !== undefined && (!Array.isArray(eventTypes) || !eventTypes.length || eventTypes.length > 100 ||
        eventTypes.some((type) => typeof type !== 'string' || !/^[a-z][a-z0-9_.-]{0,79}$/.test(type))))) {
      throw new BadRequestException('Invalid outbox lease parameters');
    }
    return this.dataSource.transaction('READ COMMITTED', async (manager) => manager.query(
      `WITH candidates AS (
        SELECT id FROM outbox_events
        WHERE ((status='ready' AND coalesce(next_retry_at,available_at) <= clock_timestamp())
           OR (status='leased' AND lease_until <= clock_timestamp()))
          AND ($4::text[] IS NULL OR event_type=ANY($4::text[]))
        ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED
      ), leased AS (
        UPDATE outbox_events e SET status='leased',attempts=e.attempts+1,next_retry_at=NULL,
          lease_token=uuid_generate_v4(),lease_owner=$2,lease_until=clock_timestamp()+$3*interval '1 second'
        FROM candidates c WHERE e.id=c.id
        RETURNING e.id,e.event_type,e.aggregate_type,e.aggregate_id,e.aggregate_version,e.idempotency_key,
          e.payload,e.attempts,e.lease_token,e.lease_until
      ) SELECT * FROM leased ORDER BY id`,
      [limit,owner,leaseSeconds,eventTypes ?? null],
    ) as Promise<OutboxLease[]>);
  }

  /** Call last in the result transaction, after any aggregate locks and updates. */
  async finish(manager: EntityManager, lease: Pick<OutboxLease,'id' | 'lease_token'>, outcome: OutboxOutcome): Promise<void> {
    this.requireTransaction(manager);
    if (!lease || !isUUID(lease.id) || !isUUID(lease.lease_token) || !outcome ||
      !['processed','retry','dead_letter'].includes(outcome.status)) throw new BadRequestException('Invalid outbox result');
    const error = outcome.status === 'processed' ? null : outcome.errorCategory;
    const retry = outcome.status === 'retry' ? outcome.retryAt : null;
    if ((error !== null && (typeof error !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(error))) ||
      (outcome.status === 'retry' && (!(retry instanceof Date) || !Number.isFinite(retry.getTime())))) {
      throw new BadRequestException('Invalid outbox retry or error category');
    }
    const status = outcome.status === 'retry' ? 'ready' : outcome.status;
    const rows = await manager.query(
      `WITH changed AS (
        UPDATE outbox_events SET status=$3,lease_token=NULL,lease_owner=NULL,lease_until=NULL,
          next_retry_at=$4::timestamptz,error_category=$5,
          processed_at=CASE WHEN $3='processed' THEN clock_timestamp() ELSE NULL END,
          dead_letter_at=CASE WHEN $3='dead_letter' THEN clock_timestamp() ELSE NULL END
        WHERE id=$1 AND lease_token=$2 AND status='leased' AND lease_until > clock_timestamp()
          AND ($3 <> 'ready' OR $4::timestamptz > clock_timestamp()) RETURNING id
      ) SELECT id FROM changed`,
      [lease.id,lease.lease_token,status,retry,error],
    ) as Array<{ id: string }>;
    if (!rows.length) throw new ConflictException('Outbox lease expired, changed, or retry time is invalid');
  }

  private requireTransaction(manager: EntityManager) {
    if (!manager.queryRunner?.isTransactionActive) throw new Error('Outbox write requires an active transaction');
  }
}
