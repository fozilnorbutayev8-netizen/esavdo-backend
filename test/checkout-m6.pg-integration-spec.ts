import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { DataSource, EntityManager, QueryRunner } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CreatePaymentAndOutboxFoundation1796300000000 } from '../src/database/migrations/1796300000000-CreatePaymentAndOutboxFoundation.js';
import { PAYMENT_ENTITIES } from '../src/modules/payments/payment-foundation.entity.js';
import { PaymentInboxService } from '../src/modules/payments/payment-inbox.service.js';
import { OutboxEvent } from '../src/modules/outbox/outbox-event.entity.js';
import { OutboxService } from '../src/modules/outbox/outbox.service.js';
import { initializeCartTestDatabase } from './cart-test-data-source.js';

describe('M6 payment and outbox foundation', () => {
  let dataSource: DataSource;
  const schema = 'm6_' + randomUUID().replaceAll('-', '');
  const migration = new CreatePaymentAndOutboxFoundation1796300000000();
  const inbox = new PaymentInboxService();
  let outbox: OutboxService;

  async function transaction(): Promise<QueryRunner> {
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction('READ COMMITTED');
    await runner.query('SET LOCAL search_path TO "' + schema + '", public');
    return runner;
  }
  async function close(runner: QueryRunner) {
    if (runner.isTransactionActive) await runner.rollbackTransaction();
    await runner.release();
  }
  async function committed<T>(fn: (manager: EntityManager) => Promise<T>): Promise<T> {
    const runner = await transaction();
    try {
      const result = await fn(runner.manager);
      await runner.commitTransaction();
      return result;
    } finally { await close(runner); }
  }
  async function rejected(runner: QueryRunner, sql: string, params: unknown[], code: string) {
    await runner.query('SAVEPOINT invalid_m6');
    try { await expect(runner.query(sql,params)).rejects.toMatchObject({ code }); }
    finally { await runner.query('ROLLBACK TO SAVEPOINT invalid_m6'); await runner.query('RELEASE SAVEPOINT invalid_m6'); }
  }

  beforeAll(async () => {
    dataSource = await initializeCartTestDatabase();
    await dataSource.query('CREATE SCHEMA "' + schema + '"');
    const runner = await transaction();
    try {
      await runner.query('CREATE TABLE parent_orders (id uuid PRIMARY KEY,currency char(3) NOT NULL,grand_total_amount numeric(20,0) NOT NULL)');
      await runner.query('CREATE TABLE seller_orders (id uuid PRIMARY KEY,parent_order_id uuid NOT NULL,seller_profile_id uuid NOT NULL,' +
        'UNIQUE (id,parent_order_id,seller_profile_id))');
      await migration.up(runner);
      await migration.down(runner);
      await migration.up(runner);
      await runner.commitTransaction();
    } finally { await close(runner); }
    // The worker opens independent connections, each scoped to this isolated schema.
    outbox = new OutboxService({
      transaction: (_isolation: string, fn: (manager: EntityManager) => Promise<unknown>) => committed(fn),
    } as unknown as DataSource);
  }, 60_000);
  afterAll(async () => {
    if (dataSource?.isInitialized) {
      try { await dataSource.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE'); }
      finally { await dataSource.destroy(); }
    }
  });

  it('binds attempts to the full parent amount and allows one unresolved attempt', async () => {
    const runner = await transaction();
    try {
      const [parent,other,seller,child,attempt] = Array.from({ length: 5 }, () => randomUUID());
      await runner.query("INSERT INTO parent_orders VALUES ($1,'UZS',100),($2,'UZS',100)", [parent,other]);
      await runner.query('INSERT INTO seller_orders VALUES ($1,$2,$3)', [child,parent,seller]);
      const insert = 'INSERT INTO payment_attempts (id,parent_order_id,attempt_number,provider,provider_idempotency_key,amount,currency) ' +
        "VALUES ($1,$2,$3,'test',$4,$5,'UZS')";
      await rejected(runner,insert,[attempt,parent,1,'wrong-amount',99],'23503');
      await runner.query(insert,[attempt,parent,1,'first',100]);
      await rejected(runner,insert,[randomUUID(),parent,2,'second',100],'23505');
      await runner.query("UPDATE payment_attempts SET status='unknown_reconciliation',provider_transaction_id='tx-1' WHERE id=$1", [attempt]);
      await rejected(runner,insert,[randomUUID(),parent,2,'second',100],'23505');
      await rejected(runner,"UPDATE payment_attempts SET provider_transaction_id='tx-2' WHERE id=$1",[attempt],'55000');
      await runner.query("UPDATE payment_attempts SET status='failed',resolved_at=now() WHERE id=$1", [attempt]);
      await runner.query(insert,[randomUUID(),parent,2,'second',100]);
      await runner.query(insert,[randomUUID(),other,1,'other',100]);
      const allocation = 'INSERT INTO payment_allocations (payment_attempt_id,parent_order_id,seller_order_id,seller_profile_id,' +
        "currency,items_amount,delivery_amount,tax_amount,total_amount) VALUES ($1,$2,$3,$4,'UZS',90,10,NULL,$5)";
      await rejected(runner,allocation,[attempt,other,child,seller,100],'23503');
      await rejected(runner,allocation,[attempt,parent,child,seller,99],'23514');
      await runner.query(allocation,[attempt,parent,child,seller,100]);
      await rejected(runner,'UPDATE payment_allocations SET total_amount=100 WHERE payment_attempt_id=$1',[attempt],'55000');
      await rejected(runner,'DELETE FROM payment_attempts WHERE id=$1',[attempt],'55000');
      await expect(migration.down(runner)).rejects.toThrow('M6 rollback refused');
    } finally { await close(runner); }
  });

  it('deduplicates verified provider envelopes and protects terminal history', async () => {
    const runner = await transaction();
    try {
      const event = { provider: 'test', eventId: randomUUID(), eventType: 'payment.succeeded',
        transactionId: 'tx-1', payloadSha256: 'a'.repeat(64), amount: '100', currency: 'UZS' };
      const first = await inbox.recordVerified(runner.manager,event);
      expect(first.replayed).toBe(false);
      await expect(inbox.recordVerified(runner.manager,event)).resolves.toEqual({ id: first.id, replayed: true });
      await expect(inbox.recordVerified(runner.manager,{ ...event, payloadSha256: 'b'.repeat(64) }))
        .rejects.toBeInstanceOf(ConflictException);
      await expect(inbox.recordVerified(runner.manager,{ ...event, currency: undefined })).rejects.toThrow();
      await runner.query("UPDATE payment_provider_inbox SET status='processed',processed_at=now() WHERE id=$1",[first.id]);
      await rejected(runner,"UPDATE payment_provider_inbox SET status='received',processed_at=NULL WHERE id=$1",[first.id],'55000');
      await rejected(runner,'DELETE FROM payment_provider_inbox WHERE id=$1',[first.id],'55000');
    } finally { await close(runner); }
  });

  it('maps all M6 entities to the database and rejects unsafe outbox payloads', async () => {
    const runner = await transaction();
    try {
      for (const entity of [...PAYMENT_ENTITIES,OutboxEvent]) {
        const metadata = dataSource.getMetadata(entity);
        const columns = await runner.query('SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',
          [schema,metadata.tableName]) as Array<{ column_name: string }>;
        expect(metadata.columns.map((c) => c.databaseName).sort()).toEqual(columns.map((c) => c.column_name).sort());
      }
      const envelope = { eventType: 'payment.init', aggregateType: 'parent_order', aggregateId: randomUUID(),
        aggregateVersion: 1, idempotencyKey: 'payment:' + randomUUID() };
      await expect(outbox.enqueue(runner.manager,{ ...envelope, payload: { phone: '+998' } as never })).rejects.toThrow();
      const id = await outbox.enqueue(runner.manager,{ ...envelope, payload: { referenceId: randomUUID() } });
      const [row] = await runner.query('SELECT payload FROM outbox_events WHERE id=$1',[id]);
      await expect(outbox.enqueue(runner.manager,{ ...envelope, payload: row.payload })).resolves.toBe(id);
      await expect(outbox.enqueue(runner.manager,{ ...envelope, eventType: 'payment.other' })).rejects.toBeInstanceOf(ConflictException);
      await rejected(runner,"UPDATE outbox_events SET payload='{}'::jsonb WHERE id=$1",[id],'55000');
      await rejected(runner, "INSERT INTO outbox_events (event_type,aggregate_type,aggregate_id,aggregate_version,idempotency_key,payload) " +
        "VALUES ('a','b',$1,1,'bad','{\"secret\":\"x\"}')",[randomUUID()],'23514');
    } finally { await close(runner); }
  });

  it('leases in parallel without locking the aggregate, fences stale workers and persists retry results', async () => {
    const parent = randomUUID();
    const ids = await committed(async (manager) => {
      await manager.query("INSERT INTO parent_orders VALUES ($1,'UZS',100)",[parent]);
      const result: string[] = [];
      for (let i = 0; i < 2; i++) result.push(await outbox.enqueue(manager,{
        eventType: 'payment.init', aggregateType: 'parent_order', aggregateId: parent,
        aggregateVersion: i + 1, idempotencyKey: 'lease:' + parent + ':' + i, payload: { referenceId: parent },
      }));
      return result;
    });
    const locked = await transaction();
    let leases: Awaited<ReturnType<OutboxService['claim']>>[];
    try {
      await locked.query('SELECT id FROM parent_orders WHERE id=$1 FOR UPDATE',[parent]);
      leases = await Promise.all([outbox.claim('worker-a',1,60),outbox.claim('worker-b',1,60)]);
      expect(leases.flat().map((l) => l.id).sort()).toEqual(ids.sort());
    } finally { await close(locked); }
    const [a,b] = leases.flat();
    await committed(async (manager) => {
      await manager.query("UPDATE outbox_events SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1",[a.id]);
    });
    const [reclaimed] = await outbox.claim('worker-c',1,60);
    expect(reclaimed.id).toBe(a.id);
    expect(reclaimed.lease_token).not.toBe(a.lease_token);
    expect(reclaimed.attempts).toBe(2);
    await expect(committed((manager) => outbox.finish(manager,a,{ status: 'processed' }))).rejects.toBeInstanceOf(ConflictException);
    await committed(async (manager) => {
      await manager.query('SELECT id FROM parent_orders WHERE id=$1 FOR UPDATE',[parent]);
      await outbox.finish(manager,reclaimed,{ status: 'retry', retryAt: new Date(Date.now()+60_000), errorCategory: 'timeout' });
      await outbox.finish(manager,b,{ status: 'processed' });
    });
    expect(await outbox.claim('worker-d',10,60)).toEqual([]);
    await committed(async (manager) => {
      await manager.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE id=$1",[a.id]);
    });
    const [retry] = await outbox.claim('worker-d',1,60);
    expect(retry.attempts).toBe(3);
    await committed((manager) => outbox.finish(manager,retry,{ status: 'dead_letter', errorCategory: 'provider_rejected' }));
    expect(await outbox.claim('worker-e',10,60)).toEqual([]);
    await expect(outbox.claim('worker',0,60)).rejects.toThrow();
  });
  it('deduplicates simultaneous verified inbox inserts', async () => {
    const event = { provider: 'test', eventId: randomUUID(), eventType: 'payment.pending', payloadSha256: 'c'.repeat(64) };
    const results = await Promise.all([0,1].map(() => committed((manager) => inbox.recordVerified(manager,event))));
    expect(results[0].id).toBe(results[1].id);
    expect(results.map((r) => r.replayed).sort((a,b) => Number(a)-Number(b))).toEqual([false,true]);
  });

  it('skips locked events and rolls back a result with its aggregate transaction', async () => {
    const parent = randomUUID();
    const ids = await committed(async (manager) => {
      await manager.query("INSERT INTO parent_orders VALUES ($1,'UZS',100)",[parent]);
      const result: string[] = [];
      for (let i = 0; i < 2; i++) result.push(await outbox.enqueue(manager,{
        eventType: 'test.event', aggregateType: 'parent_order', aggregateId: parent,
        aggregateVersion: i + 1, idempotencyKey: 'skip:' + parent + ':' + i,
      }));
      return result;
    });
    const locked = await transaction();
    let first: Awaited<ReturnType<OutboxService['claim']>>[number];
    try {
      await locked.query('SELECT id FROM outbox_events WHERE id=$1 FOR UPDATE',[ids[0]]);
      [first] = await outbox.claim('skip-worker',1,60);
      expect(first.id).toBe(ids[1]);
      expect(await outbox.claim('other-worker',1,60)).toEqual([]);
    } finally { await close(locked); }
    const [second] = await outbox.claim('other-worker',1,60);
    expect(second.id).toBe(ids[0]);
    await expect(committed(async (manager) => {
      await manager.query('SELECT id FROM parent_orders WHERE id=$1 FOR UPDATE',[parent]);
      await manager.query('UPDATE parent_orders SET grand_total_amount=101 WHERE id=$1',[parent]);
      await outbox.finish(manager,first,{ status: 'processed' });
      throw new Error('simulated rollback');
    })).rejects.toThrow('simulated rollback');
    await committed(async (manager) => {
      const [row] = await manager.query('SELECT status FROM outbox_events WHERE id=$1',[first.id]);
      const [order] = await manager.query('SELECT grand_total_amount FROM parent_orders WHERE id=$1',[parent]);
      expect(row.status).toBe('leased');
      expect(order.grand_total_amount).toBe('100');
      await outbox.finish(manager,first,{ status: 'processed' });
      await outbox.finish(manager,second,{ status: 'processed' });
    });
  });
});
