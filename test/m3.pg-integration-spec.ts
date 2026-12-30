import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DataSource } from 'typeorm';
import { CheckoutIdempotencyService } from '../src/checkout/checkout-idempotency.service.js';
import { AddCheckoutIdempotencyAndParentOrder1798444481001 } from '../src/database/migrations/1798444481001-AddCheckoutIdempotencyAndParentOrder.js';
import { initializeM3TestDataSource } from './m3-test-data-source.js';

let dataSource: DataSource;

const buyer = () => randomUUID();
const claimId = () => randomUUID();
const orderId = () => randomUUID();

async function createUser(): Promise<string> {
  const id = buyer();
  await dataSource.query('INSERT INTO users (id, phone) VALUES ($1, $2)', [id, `m3-${id.slice(0, 8)}`]);
  return id;
}

beforeAll(async () => {
  dataSource = await initializeM3TestDataSource();
});

afterAll(async () => {
  await dataSource?.destroy();
});

describe('M3 PostgreSQL 17 integration', () => {
  it('UP migration creates tables, triggers, index and constraints', async () => {
    const tables = await dataSource.query(`
      SELECT tablename FROM pg_tables
      WHERE schemaname='public' AND tablename IN ('checkout_idempotency_claims','parent_orders')
      ORDER BY tablename
    `) as Array<{ tablename: string }>;
    expect(tables.map((r) => r.tablename)).toEqual([
      'checkout_idempotency_claims',
      'parent_orders',
    ]);

    const triggers = await dataSource.query(`
      SELECT tgname FROM pg_trigger
      WHERE tgname IN ('trg_claim_reciprocal_at_commit','trg_parent_claim_at_commit')
      ORDER BY tgname
    `) as Array<{ tgname: string }>;
    expect(triggers.map((r) => r.tgname)).toEqual([
      'trg_claim_reciprocal_at_commit',
      'trg_parent_claim_at_commit',
    ]);

  });

  it('uses an immediate buyer/key unique constraint and the exact expiry predicate', async () => {
    const constraints = await dataSource.query(`
      SELECT contype, condeferrable, condeferred
      FROM pg_constraint
      WHERE conrelid = 'checkout_idempotency_claims'::regclass
        AND conname = 'UQ_checkout_idempotency_buyer_operation'
    `) as Array<{ contype: string; condeferrable: boolean; condeferred: boolean }>;
    expect(constraints).toEqual([{ contype: 'u', condeferrable: false, condeferred: false }]);

    const indexes = await dataSource.query(`
      SELECT i.indisvalid, i.indisready, pg_get_expr(i.indpred, i.indrelid) AS predicate
      FROM pg_index i
      JOIN pg_class idx ON idx.oid = i.indexrelid
      JOIN pg_class tbl ON tbl.oid = i.indrelid
      WHERE tbl.relname = 'parent_orders'
        AND idx.relname = 'IX_parent_orders_expiry_pending'
    `) as Array<{ indisvalid: boolean; indisready: boolean; predicate: string }>;
    expect(indexes).toHaveLength(1);
    expect(indexes[0].indisvalid).toBe(true);
    expect(indexes[0].indisready).toBe(true);
    const predicate = indexes[0].predicate.toLowerCase();
    expect(predicate).toContain('payment_status');
    expect(predicate).toMatch(/\bin\s*\(|=\s*any\s*\(/);
    expect([...predicate.matchAll(/'([^']+)'/g)].map((match) => match[1]).sort()).toEqual([
      'pending',
      'processing',
    ]);
  });

  it('claim-first parent-second deferred FK cycle commits', async () => {
    const buyerUserId = await createUser();
    const claim = claimId();
    const order = orderId();
    await dataSource.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO checkout_idempotency_claims
          (id, buyer_user_id, operation_key, request_hash, status,
           result_payload, result_http_status, result_version, parent_order_id)
         VALUES ($1,$2,$3,$4,'processing',NULL,NULL,0,$5)`,
        [claim, buyerUserId, 'cycle-ok', 'hash-cycle', order],
      );
      await manager.query(
        `INSERT INTO parent_orders
          (id, buyer_user_id, checkout_claim_id, payment_status, order_status, payment_expires_at)
         VALUES ($1,$2,$3,'pending','awaiting_payment', clock_timestamp() + interval '15 minutes')`,
        [order, buyerUserId, claim],
      );
      await manager.query(
        `UPDATE checkout_idempotency_claims
         SET status='completed', result_payload='{"ok":true}', result_http_status=201, result_version=1
         WHERE id=$1`,
        [claim],
      );
    });
  });

  it('rolls back when reciprocal linkage is broken', async () => {
    const buyerUserId = await createUser();
    const badOrder = orderId();
    await expect(dataSource.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO checkout_idempotency_claims
          (id, buyer_user_id, operation_key, request_hash, status,
           result_payload, result_http_status, result_version, parent_order_id)
         VALUES ($1,$2,$3,$4,'completed','{"ok":true}',201,1,$5)`,
        [claimId(), buyerUserId, 'break-link', 'hash-break', badOrder],
      );
      await manager.query(
        `INSERT INTO parent_orders
          (id, buyer_user_id, checkout_claim_id, payment_status, order_status, payment_expires_at)
         VALUES ($1,$2,$3,'pending','awaiting_payment', clock_timestamp() + interval '15 minutes')`,
        [badOrder, buyerUserId, claimId()],
      );
    })).rejects.toThrow();
  });

  it('rolls back when buyer IDs mismatch', async () => {
    const otherBuyer = await createUser();
    await expect(dataSource.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO parent_orders
          (id, buyer_user_id, checkout_claim_id, payment_status, order_status, payment_expires_at)
         VALUES ($1,$2,$3,'pending','awaiting_payment', clock_timestamp() + interval '15 minutes')`,
        [orderId(), otherBuyer, claimId()],
      );
    })).rejects.toThrow();
  });

  it('rejects a real Claim-to-ParentOrder buyer mismatch with the composite FK', async () => {
    const buyerA = await createUser();
    const buyerB = await createUser();
    const claim = claimId();
    const order = orderId();

    const failure = await dataSource.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO checkout_idempotency_claims
          (id, buyer_user_id, operation_key, request_hash, status,
           result_payload, result_http_status, result_version, parent_order_id)
         VALUES ($1,$2,$3,$4,'completed','{"ok":true}',201,1,$5)`,
        [claim, buyerA, 'scope-mismatch', 'hash-scope-mismatch', order],
      );
      const claims = await manager.query(
        'SELECT buyer_user_id FROM checkout_idempotency_claims WHERE id=$1',
        [claim],
      ) as Array<{ buyer_user_id: string }>;
      expect(claims).toEqual([{ buyer_user_id: buyerA }]);

      await manager.query(
        `INSERT INTO parent_orders
          (id, buyer_user_id, checkout_claim_id, payment_status, order_status, payment_expires_at)
         VALUES ($1,$2,$3,'pending','awaiting_payment', clock_timestamp() + interval '15 minutes')`,
        [order, buyerB, claim],
      );
      await manager.query('SET CONSTRAINTS "FK_parent_orders_claim_buyer" IMMEDIATE');
      return null;
    }).then(
      () => null,
      (error: unknown) => error as { driverError?: { code?: string; constraint?: string } },
    );

    expect(failure?.driverError?.code).toBe('23503');
    expect(failure?.driverError?.constraint).toBe('FK_parent_orders_claim_buyer');
    const rows = await dataSource.query(
      `SELECT
        (SELECT count(*)::int FROM checkout_idempotency_claims WHERE id=$1) AS claims,
        (SELECT count(*)::int FROM parent_orders WHERE id=$2) AS parent_orders`,
      [claim, order],
    ) as Array<{ claims: number; parent_orders: number }>;
    expect(rows).toEqual([{ claims: 0, parent_orders: 0 }]);
  });

  it('lets the waiting same-key request claim after the first transaction rolls back', async () => {
    const buyerUserId = await createUser();
    const key = `rollback-race-${randomUUID()}`;
    const hash = 'hash-rollback-race';
    const firstClaimId = claimId();
    const firstOrderId = orderId();
    const secondClaimId = claimId();
    const secondOrderId = orderId();
    const service = new CheckoutIdempotencyService(dataSource);

    let rollbackFirst!: () => void;
    const firstRollbackGate = new Promise<void>((resolve) => { rollbackFirst = resolve; });
    let enteredFirstMutation!: (pid: number) => void;
    const firstMutationEntered = new Promise<number>((resolve) => { enteredFirstMutation = resolve; });
    let secondMutationCount = 0;

    const firstRequest = service.runClaim({
      buyerUserId,
      operationKey: key,
      requestHash: hash,
      claimId: firstClaimId,
      parentOrderId: firstOrderId,
      paymentExpiresAt: new Date(Date.now() + 15 * 60_000),
    }, async (manager) => {
      const backend = await manager.query('SELECT pg_backend_pid() AS pid') as Array<{ pid: number }>;
      enteredFirstMutation(Number(backend[0].pid));
      await firstRollbackGate;
      throw new Error('M3 intentional first-claim rollback');
    }).then(
      () => ({ failedAsExpected: false, message: '' }),
      (error: unknown) => ({ failedAsExpected: true, message: error instanceof Error ? error.message : '' }),
    );

    const firstBackendPid = await firstMutationEntered;
    const secondRequest = service.runClaim({
      buyerUserId,
      operationKey: key,
      requestHash: hash,
      claimId: secondClaimId,
      parentOrderId: secondOrderId,
      paymentExpiresAt: new Date(Date.now() + 15 * 60_000),
    }, async (_manager, claim) => {
      secondMutationCount += 1;
      return { httpStatus: 201, payload: { parentOrderId: claim.parentOrderId, created: true } };
    });

    let observedWaiter: { blockers: number[]; wait_event_type: string } | undefined;
    const waitDeadline = Date.now() + 8_000;
    try {
      while (Date.now() < waitDeadline && !observedWaiter) {
        const waiters = await dataSource.query(`
          SELECT a.wait_event_type, pg_blocking_pids(a.pid) AS blockers
          FROM pg_stat_activity a
          WHERE a.pid <> pg_backend_pid()
            AND a.application_name = 'esavdo-m3-postgres-integration-test'
            AND a.wait_event_type = 'Lock'
            AND a.query ILIKE 'INSERT%'
            AND a.query ILIKE '%checkout_idempotency_claims%'
            AND $1::int = ANY(pg_blocking_pids(a.pid))
        `, [firstBackendPid]) as Array<{ blockers: number[]; wait_event_type: string }>;
        observedWaiter = waiters[0];
        if (!observedWaiter) await new Promise((resolve) => setTimeout(resolve, 20));
      }
    } finally {
      rollbackFirst();
    }

    const [firstOutcome, secondOutcome] = await Promise.all([firstRequest, secondRequest]);
    expect(observedWaiter).toBeDefined();
    expect(observedWaiter?.wait_event_type).toBe('Lock');
    expect(observedWaiter?.blockers.map(Number)).toContain(firstBackendPid);
    expect(firstOutcome).toEqual({
      failedAsExpected: true,
      message: 'M3 intentional first-claim rollback',
    });
    expect(secondOutcome).toEqual({
      result: { httpStatus: 201, payload: { parentOrderId: secondOrderId, created: true } },
      replayed: false,
    });
    expect(secondMutationCount).toBe(1);

    const rows = await dataSource.query(`
      SELECT
        (SELECT count(*)::int FROM checkout_idempotency_claims
          WHERE buyer_user_id=$1 AND operation_key=$2 AND request_hash=$3) AS claims,
        (SELECT count(*)::int FROM parent_orders p
          JOIN checkout_idempotency_claims c ON c.id=p.checkout_claim_id
          WHERE c.buyer_user_id=$1 AND c.operation_key=$2) AS parent_orders,
        (SELECT count(*)::int FROM checkout_idempotency_claims
          WHERE id=$4) AS rolled_back_claims,
        (SELECT count(*)::int FROM parent_orders
          WHERE id=$5) AS rolled_back_orders,
        (SELECT count(*)::int FROM checkout_idempotency_claims c
          LEFT JOIN parent_orders p ON p.checkout_claim_id=c.id
          WHERE c.buyer_user_id=$1 AND c.operation_key=$2 AND p.id IS NULL) AS orphan_claims
    `, [buyerUserId, key, hash, firstClaimId, firstOrderId]) as Array<{
      claims: number;
      parent_orders: number;
      rolled_back_claims: number;
      rolled_back_orders: number;
      orphan_claims: number;
    }>;
    expect(rows).toEqual([{
      claims: 1,
      parent_orders: 1,
      rolled_back_claims: 0,
      rolled_back_orders: 0,
      orphan_claims: 0,
    }]);
  });

  it('does not allow a processing claim to commit', async () => {
    const buyerUserId = await createUser();
    await expect(dataSource.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO checkout_idempotency_claims
          (id, buyer_user_id, operation_key, request_hash, status,
           result_payload, result_http_status, result_version, parent_order_id)
         VALUES ($1,$2,$3,$4,'processing',NULL,NULL,0,NULL)`,
        [claimId(), buyerUserId, 'proc', 'hash-proc'],
      );
    })).rejects.toThrow(/not completed/);
  });

  it('rejects a completed claim with incomplete results', async () => {
    const buyerUserId = await createUser();
    await expect(dataSource.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO checkout_idempotency_claims
          (id, buyer_user_id, operation_key, request_hash, status,
           result_payload, result_http_status, result_version, parent_order_id)
         VALUES ($1,$2,$3,$4,'completed',NULL,NULL,NULL,NULL)`,
        [claimId(), buyerUserId, 'incomplete', 'hash-incomplete', null],
      );
    })).rejects.toThrow();
  });

  it('returns the stored result for the same key and hash', async () => {
    const buyerUserId = await createUser();
    const key = `replay-${randomUUID()}`;
    const hash = 'hash-replay';
    const service = new CheckoutIdempotencyService(dataSource);
    let mutationCount = 0;
    const input = {
      buyerUserId,
      operationKey: key,
      requestHash: hash,
      claimId: claimId(),
      parentOrderId: orderId(),
      paymentExpiresAt: new Date(Date.now() + 15 * 60_000),
    };
    const first = await service.runClaim(input, async () => {
      mutationCount += 1;
      return { httpStatus: 201, payload: { created: true } };
    });
    const replay = await service.runClaim({
      ...input,
      claimId: claimId(),
      parentOrderId: orderId(),
    }, async () => {
      mutationCount += 1;
      return { httpStatus: 202, payload: { created: false } };
    });
    expect(first).toEqual({ result: { httpStatus: 201, payload: { created: true } }, replayed: false });
    expect(replay).toEqual({ result: first.result, replayed: true });
    expect(mutationCount).toBe(1);

    const rows = await dataSource.query(
      `SELECT count(*)::int AS claims FROM checkout_idempotency_claims
       WHERE buyer_user_id=$1 AND operation_key=$2`,
      [buyerUserId, key],
    ) as Array<{ claims: number }>;
    const orders = await dataSource.query(
      'SELECT count(*)::int AS orders FROM parent_orders WHERE buyer_user_id=$1',
      [buyerUserId],
    ) as Array<{ orders: number }>;
    expect(rows[0].claims).toBe(1);
    expect(orders[0].orders).toBe(1);
  });

  it('returns 409 for the same key with a different hash', async () => {
    const buyerUserId = await createUser();
    const key = `conflict-${randomUUID()}`;
    const service = new CheckoutIdempotencyService(dataSource);
    await service.runClaim({
      buyerUserId,
      operationKey: key,
      requestHash: 'hash-a',
      claimId: claimId(),
      parentOrderId: orderId(),
      paymentExpiresAt: new Date(Date.now() + 15 * 60_000),
    }, async () => ({ httpStatus: 201, payload: {} }));

    const error = await service.runClaim({
      buyerUserId,
      operationKey: key,
      requestHash: 'hash-b',
      claimId: claimId(),
      parentOrderId: orderId(),
      paymentExpiresAt: new Date(Date.now() + 15 * 60_000),
    }, async () => ({ httpStatus: 201, payload: {} })).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getStatus()).toBe(409);
    expect((error as Error).message).toContain('different payload');
  });

  it('creates only one parent order under parallel same-key requests', async () => {
    const buyerUserId = await createUser();
    const key = `parallel-${randomUUID()}`;
    const hash = 'hash-parallel';
    const service = new CheckoutIdempotencyService(dataSource);
    let mutationCount = 0;
    const results = await Promise.all([
      service.runClaim({
        buyerUserId,
        operationKey: key,
        requestHash: hash,
        claimId: claimId(),
        parentOrderId: orderId(),
        paymentExpiresAt: new Date(Date.now() + 15 * 60_000),
      }, async (_manager, claim) => {
        mutationCount += 1;
        return { httpStatus: 201, payload: { parentOrderId: claim.parentOrderId, created: true } };
      }),
      service.runClaim({
        buyerUserId,
        operationKey: key,
        requestHash: hash,
        claimId: claimId(),
        parentOrderId: orderId(),
        paymentExpiresAt: new Date(Date.now() + 15 * 60_000),
      }, async (_manager, claim) => {
        mutationCount += 1;
        return { httpStatus: 201, payload: { parentOrderId: claim.parentOrderId, created: true } };
      }),
    ]);

    expect(results.map(({ replayed }) => replayed).sort((left, right) => Number(left) - Number(right))).toEqual([false, true]);
    expect(results[0].result).toEqual(results[1].result);
    expect(mutationCount).toBe(1);

    const claims = await dataSource.query(
      `SELECT count(*)::int AS n FROM checkout_idempotency_claims
       WHERE buyer_user_id=$1 AND operation_key=$2 AND request_hash=$3`,
      [buyerUserId, key, hash],
    ) as Array<{ n: number }>;
    const orders = await dataSource.query(
      `SELECT count(*)::int AS n FROM parent_orders
       WHERE buyer_user_id=$1 AND checkout_claim_id=(
         SELECT id FROM checkout_idempotency_claims WHERE buyer_user_id=$1 AND operation_key=$2
       )`,
      [buyerUserId, key],
    ) as Array<{ n: number }>;
    expect(claims[0].n).toBe(1);
    expect(orders[0].n).toBe(1);
  });

  it('rejects payment_expires_at changes', async () => {
    const buyerUserId = await createUser();
    const order = orderId();
    const claim = claimId();
    await dataSource.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO checkout_idempotency_claims
          (id, buyer_user_id, operation_key, request_hash, status,
           result_payload, result_http_status, result_version, parent_order_id)
         VALUES ($1,$2,$3,$4,'completed','{"ok":true}',201,1,$5)`,
        [claim, buyerUserId, 'immutable', 'hash-immutable', order],
      );
      await manager.query(
        `INSERT INTO parent_orders
          (id, buyer_user_id, checkout_claim_id, payment_status, order_status, payment_expires_at)
         VALUES ($1,$2,$3,'pending','awaiting_payment', clock_timestamp() + interval '15 minutes')`,
        [order, buyerUserId, claim],
      );
    });

    const before = await dataSource.query(
      'SELECT payment_expires_at FROM parent_orders WHERE id=$1',
      [order],
    ) as Array<{ payment_expires_at: Date }>;
    const failure = await dataSource.query(
      `UPDATE parent_orders
       SET payment_expires_at = clock_timestamp() + INTERVAL '30 minutes'
       WHERE id=$1`,
      [order],
    ).then(
      () => null,
      (error: unknown) => error as { driverError?: { code?: string; message?: string } },
    );
    expect(failure).not.toBeNull();
    expect(failure?.driverError?.code).toBe('P0001');
    expect(failure?.driverError?.message).toBe('payment_expires_at is immutable');
    const after = await dataSource.query(
      'SELECT payment_expires_at FROM parent_orders WHERE id=$1',
      [order],
    ) as Array<{ payment_expires_at: Date }>;
    expect(after[0].payment_expires_at.toISOString()).toBe(before[0].payment_expires_at.toISOString());
  });

  it('blocks DOWN migration while M3 data exists', async () => {
    const buyerUserId = await createUser();
    const claim = claimId();
    const order = orderId();
    await dataSource.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO checkout_idempotency_claims
          (id, buyer_user_id, operation_key, request_hash, status,
           result_payload, result_http_status, result_version, parent_order_id)
         VALUES ($1,$2,$3,$4,'completed','{"ok":true}',201,1,$5)`,
        [claim, buyerUserId, 'down-block', 'hash-down', order],
      );
      await manager.query(
        `INSERT INTO parent_orders
          (id, buyer_user_id, checkout_claim_id, payment_status, order_status, payment_expires_at)
         VALUES ($1,$2,$3,'pending','awaiting_payment', clock_timestamp() + interval '15 minutes')`,
        [order, buyerUserId, claim],
      );
    });

    const migration = new AddCheckoutIdempotencyAndParentOrder1798444481001();
    const queryRunner = dataSource.createQueryRunner();
    await queryRunner.connect();
    try {
      const before = await queryRunner.query(`
        SELECT
          (SELECT count(*) FROM checkout_idempotency_claims)::int AS claims,
          (SELECT count(*) FROM parent_orders)::int AS parent_orders,
          (SELECT count(*) FROM pg_constraint
            WHERE conrelid IN ('checkout_idempotency_claims'::regclass, 'parent_orders'::regclass))::int AS constraints,
          (SELECT count(*) FROM pg_trigger
            WHERE tgrelid IN ('checkout_idempotency_claims'::regclass, 'parent_orders'::regclass)
              AND NOT tgisinternal)::int AS triggers
      `) as Array<{ claims: number; parent_orders: number; constraints: number; triggers: number }>;
      await queryRunner.startTransaction();
      try {
        await expect(migration.down(queryRunner)).rejects.toThrow(
          /^Cannot roll back M3 while checkout idempotency or parent order data exists$/i,
        );
      } finally {
        if (queryRunner.isTransactionActive) await queryRunner.rollbackTransaction();
      }
      const after = await queryRunner.query(`
        SELECT
          (SELECT count(*) FROM checkout_idempotency_claims)::int AS claims,
          (SELECT count(*) FROM parent_orders)::int AS parent_orders,
          (SELECT count(*) FROM pg_constraint
            WHERE conrelid IN ('checkout_idempotency_claims'::regclass, 'parent_orders'::regclass))::int AS constraints,
          (SELECT count(*) FROM pg_trigger
            WHERE tgrelid IN ('checkout_idempotency_claims'::regclass, 'parent_orders'::regclass)
              AND NOT tgisinternal)::int AS triggers
      `) as Array<{ claims: number; parent_orders: number; constraints: number; triggers: number }>;
      expect(after).toEqual(before);
      const ownRows = await queryRunner.query(
        `SELECT c.id AS claim_id, p.id AS parent_order_id
         FROM checkout_idempotency_claims c
         JOIN parent_orders p ON p.checkout_claim_id=c.id
         WHERE c.id=$1 AND p.id=$2`,
        [claim, order],
      );
      expect(ownRows).toHaveLength(1);
    } finally {
      await queryRunner.release();
    }
  });

  it('leaves no orphan rows after rollback', async () => {
    const buyerUserId = await createUser();
    const beforeClaims = await dataSource.query(
      'SELECT count(*)::int AS n FROM checkout_idempotency_claims WHERE buyer_user_id=$1',
      [buyerUserId],
    );
    await expect(dataSource.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO checkout_idempotency_claims
          (id, buyer_user_id, operation_key, request_hash, status,
           result_payload, result_http_status, result_version, parent_order_id)
         VALUES ($1,$2,$3,$4,'processing',NULL,NULL,0,$5)`,
        [claimId(), buyerUserId, 'orphan', 'hash-orphan', orderId()],
      );
      throw new Error('intentional rollback');
    })).rejects.toThrow(/intentional rollback/);

    const afterClaims = await dataSource.query(
      'SELECT count(*)::int AS n FROM checkout_idempotency_claims WHERE buyer_user_id=$1',
      [buyerUserId],
    );
    const afterOrders = await dataSource.query(
      'SELECT count(*)::int AS n FROM parent_orders WHERE buyer_user_id=$1',
      [buyerUserId],
    );
    expect(afterClaims[0].n).toBe(beforeClaims[0].n);
    expect(afterOrders[0].n).toBe(0);
  });
});
