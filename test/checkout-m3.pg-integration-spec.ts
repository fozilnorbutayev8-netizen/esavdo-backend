import { randomInt, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { DataSource, QueryRunner } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AddCheckoutScopedTargets1796250000000 } from '../src/database/migrations/1796250000000-AddCheckoutScopedTargets.js';
import { CreateCheckoutQuoteEvidence1796260000000 } from '../src/database/migrations/1796260000000-CreateCheckoutQuoteEvidence.js';
import { CreateCheckoutClaimsAndParentOrders1796270000000 } from '../src/database/migrations/1796270000000-CreateCheckoutClaimsAndParentOrders.js';
import { CheckoutClaim, OrderOperationClaim } from '../src/modules/checkout/checkout-claim.entity.js';
import { ParentOrder } from '../src/modules/orders/parent-order.entity.js';
import { initializeCartTestDatabase } from './cart-test-data-source.js';

describe('Checkout M3 PostgreSQL claims and orders', () => {
  let dataSource: DataSource;
  const schema = `m3_${randomUUID().replaceAll('-', '')}`;
  const migration = new CreateCheckoutClaimsAndParentOrders1796270000000();

  async function transaction(): Promise<QueryRunner> {
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    await runner.query(`SET LOCAL search_path TO "${schema}", public`);
    return runner;
  }

  async function close(runner: QueryRunner) {
    if (runner.isTransactionActive) await runner.rollbackTransaction();
    await runner.release();
  }

  beforeAll(async () => {
    dataSource = await initializeCartTestDatabase();
    await dataSource.query(`CREATE SCHEMA "${schema}"`);
    const runner = await transaction();
    try {
      // Private copies keep committed race-test data isolated from other suites.
      for (const table of ['users', 'products', 'product_variants', 'warehouses']) {
        await runner.query(`CREATE TABLE "${schema}".${table} (LIKE public.${table} INCLUDING ALL)`);
      }
      await new AddCheckoutScopedTargets1796250000000().up(runner);
      await new CreateCheckoutQuoteEvidence1796260000000().up(runner);
      await migration.up(runner);
      await migration.down(runner);
      await migration.up(runner);
      await runner.commitTransaction();
    } finally { await close(runner); }
  }, 60_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      try { await dataSource.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); }
      finally { await dataSource.destroy(); }
    }
  });

  async function evidence(runner: QueryRunner) {
    const [buyer, quote, consent] = [randomUUID(), randomUUID(), randomUUID()];
    await runner.query('INSERT INTO users (id,phone,"isActive") VALUES ($1,$2,true)',
      [buyer, `+99890${randomInt(1_000_000, 9_999_999)}`]);
    const [seller, product, variant, item, warehouse, shipment] = Array.from({ length: 6 }, () => randomUUID());
    await runner.query(`INSERT INTO products (id,seller_id,category_id,name,status) VALUES ($1,$2,$3,'P','approved')`,
      [product, seller, randomUUID()]);
    await runner.query(`INSERT INTO product_variants (id,product_id,name,sku,price_uzs,stock)
      VALUES ($1,$2,'V',$3,100,0)`, [variant, product, variant]);
    await runner.query(`INSERT INTO warehouses (id,seller_id,name,address,latitude,longitude)
      VALUES ($1,$2,'W','Address',41,69)`, [warehouse, seller]);
    await runner.query(`INSERT INTO checkout_quotes
      (id,buyer_user_id,cart_fingerprint,currency,calculation_version,payload_hash,delivery_address_snapshot,
       items_subtotal_amount,discount_amount,delivery_amount,grand_total_amount,expires_at)
      VALUES ($1,$2,'cart','UZS','v1','quote-hash','{}',100,0,0,100,now()+interval '10 minutes')`, [quote, buyer]);
    await runner.query(`INSERT INTO checkout_quote_items
      (id,quote_id,buyer_user_id,cart_item_id,product_id,variant_id,seller_profile_id,requested_quantity,
       is_available,unavailable_reason,product_name_snapshot,variant_name_snapshot,sku_snapshot,attributes_snapshot,
       current_unit_price,marketplace_discount_amount,seller_discount_amount,discount_inputs_snapshot,gross_line_amount,net_line_amount)
      VALUES ($1,$2,$3,$4,$5,$6,$7,1,true,NULL,'P','V','S','{}',100,0,0,'{}',100,100)`,
    [item, quote, buyer, randomUUID(), product, variant, seller]);
    await runner.query(`INSERT INTO checkout_quote_shipments
      (id,quote_id,buyer_user_id,seller_profile_id,warehouse_id,delivery_mode,road_distance_m,eta_value,eta_unit,
       route_provider,route_calculated_at,tariff_id,tariff_version,tariff_inputs_snapshot,delivery_fee,destination_snapshot)
      VALUES ($1,$2,$3,$4,$5,'seller_delivery',100,10,'minutes','test',now(),'t','v1','{}',0,'{}')`,
    [shipment, quote, buyer, seller, warehouse]);
    await runner.query(`INSERT INTO checkout_quote_shipment_items
      (quote_shipment_id,quote_item_id,quote_id,seller_profile_id,quantity) VALUES ($1,$2,$3,$4,1)`,
    [shipment, item, quote, seller]);
    await runner.query(`INSERT INTO checkout_consents (id,quote_id,buyer_user_id,quote_hash,consent_hash,accepted_shipment_plan)
      VALUES ($1,$2,$3,'quote-hash','consent-hash',$4)`,
    [consent, quote, buyer, JSON.stringify([{ quoteShipmentId: shipment, deliveryFee: '0' }])]);
    await runner.query(`INSERT INTO checkout_consent_items
      (consent_id,quote_id,buyer_user_id,quote_item_id,selected,accepted_unit_price)
      VALUES ($1,$2,$3,$4,true,100)`, [consent, quote, buyer, item]);
    return { buyer, quote, consent };
  }

  async function claim(runner: QueryRunner, buyer: string, id: string, order: string, key: string, hash = 'request-hash') {
    return runner.query(`INSERT INTO checkout_claims (id,buyer_user_id,idempotency_key,request_hash,parent_order_id)
      VALUES ($1,$2,$3,$4,$5) ON CONFLICT (buyer_user_id,idempotency_key) DO NOTHING RETURNING id`,
    [id, buyer, key, hash, order]) as Promise<Array<{ id: string }>>;
  }

  async function order(runner: QueryRunner, e: { buyer: string; quote: string; consent: string }, id: string, claimId: string,
    subtotal = 100, quoteHash = 'quote-hash') {
    await runner.query(`INSERT INTO parent_orders
      (id,public_order_number,buyer_user_id,checkout_claim_id,currency,items_subtotal_amount,discount_amount,
       delivery_amount,grand_total_amount,accepted_quote_id,accepted_consent_id,accepted_quote_hash,accepted_consent_hash,
       delivery_address_snapshot)
      VALUES ($1,$2,$3,$4,'UZS',$7,0,0,$7,$5,$6,$8,'consent-hash','{}')`,
    [id, id, e.buyer, claimId, e.quote, e.consent, subtotal, quoteHash]);
  }

  it('commits the exact claim/order pair and rejects snapshot changes', async () => {
    const runner = await transaction();
    try {
      const e = await evidence(runner);
      const [claimId, orderId] = [randomUUID(), randomUUID()];
      expect(await claim(runner, e.buyer, claimId, orderId, 'first')).toEqual([{ id: claimId }]);
      await order(runner, e, orderId, claimId);
      await runner.query('SET CONSTRAINTS ALL IMMEDIATE');
      await runner.query("UPDATE parent_orders SET payment_status='processing',version=2 WHERE id=$1", [orderId]);
      await runner.query("UPDATE checkout_claims SET state='completed',completed_at=now() WHERE id=$1", [claimId]);
      await runner.query('SAVEPOINT immutable');
      try {
        await expect(runner.query('UPDATE parent_orders SET grand_total_amount=1 WHERE id=$1', [orderId]))
          .rejects.toMatchObject({ code: '55000' });
      } finally { await runner.query('ROLLBACK TO SAVEPOINT immutable'); }
      await expect(migration.down(runner)).rejects.toThrow('M3 rollback refused');
    } finally { await close(runner); }
  });

  it('rejects a claim without its order at commit and rolls it back', async () => {
    const runner = await transaction();
    try {
      const e = await evidence(runner);
      await claim(runner, e.buyer, randomUUID(), randomUUID(), 'orphan');
      await expect(runner.commitTransaction()).rejects.toMatchObject({ code: '23503', constraint: 'fk_checkout_claim_parent' });
    } finally { await close(runner); }
  });

  it('rejects changed totals and mismatched quote hashes', async () => {
    const runner = await transaction();
    try {
      const e = await evidence(runner);
      const [claimId, orderId] = [randomUUID(), randomUUID()];
      await claim(runner, e.buyer, claimId, orderId, 'totals');
      await runner.query('SAVEPOINT wrong_hash');
      try {
        await expect(order(runner, e, orderId, claimId, 100, 'wrong')).rejects.toMatchObject({
          code: '23503', constraint: 'fk_parent_order_quote',
        });
      } finally { await runner.query('ROLLBACK TO SAVEPOINT wrong_hash'); }
      await order(runner, e, orderId, claimId, 99);
      await runner.query('SAVEPOINT wrong_total');
      try {
        await expect(runner.query('SET CONSTRAINTS parent_order_evidence IMMEDIATE')).rejects.toMatchObject({
          code: '23514', constraint: 'chk_parent_order_evidence_totals',
        });
      } finally { await runner.query('ROLLBACK TO SAVEPOINT wrong_total'); }
    } finally { await close(runner); }
  });

  it('rejects crossed claim/order pairs even for the same buyer', async () => {
    const runner = await transaction();
    try {
      const e = await evidence(runner);
      const [claimA, claimB, orderA, orderB] = Array.from({ length: 4 }, () => randomUUID());
      await claim(runner, e.buyer, claimA, orderA, 'cross-a');
      await claim(runner, e.buyer, claimB, orderB, 'cross-b');
      await order(runner, e, orderA, claimB);
      await order(runner, e, orderB, claimA);
      await runner.query('SAVEPOINT crossed');
      try {
        await expect(runner.query('SET CONSTRAINTS fk_parent_order_claim IMMEDIATE'))
          .rejects.toMatchObject({ code: '23503', constraint: 'fk_parent_order_claim' });
      } finally { await runner.query('ROLLBACK TO SAVEPOINT crossed'); }
    } finally { await close(runner); }
  });

  it.each(['commit', 'rollback'] as const)('serializes competing claims when the winner %ss', async (outcome) => {
    const setup = await transaction();
    let e: Awaited<ReturnType<typeof evidence>>;
    try {
      e = await evidence(setup);
      await setup.commitTransaction();
    } finally { await close(setup); }

    const winner = await transaction();
    const loser = await transaction();
    try {
      const [firstClaim, firstOrder, secondClaim, secondOrder] = Array.from({ length: 4 }, () => randomUUID());
      const key = randomUUID();
      expect(await claim(winner, e.buyer, firstClaim, firstOrder, key, 'first-hash')).toHaveLength(1);
      const [{ pid }] = await loser.query('SELECT pg_backend_pid() AS pid') as Array<{ pid: number }>;
      const waiting = claim(loser, e.buyer, secondClaim, secondOrder, key, 'second-hash');
      // Observe the actual PostgreSQL wait before releasing the first transaction.
      let blocked = false;
      for (let attempt = 0; attempt < 100 && !blocked; attempt++) {
        const [row] = await dataSource.query('SELECT cardinality(pg_blocking_pids($1)) > 0 AS blocked', [pid]) as Array<{ blocked: boolean }>;
        blocked = row.blocked;
        if (!blocked) await delay(25);
      }
      expect(blocked).toBe(true);
      if (outcome === 'commit') {
        await order(winner, e, firstOrder, firstClaim);
        await winner.commitTransaction();
        expect(await waiting).toEqual([]);
        await loser.rollbackTransaction();
      } else {
        await winner.rollbackTransaction();
        expect(await waiting).toEqual([{ id: secondClaim }]);
        await order(loser, e, secondOrder, secondClaim);
        await loser.commitTransaction();
      }
      const read = await transaction();
      try {
        const rows = await read.query('SELECT request_hash,parent_order_id FROM checkout_claims WHERE buyer_user_id=$1 AND idempotency_key=$2',
          [e.buyer, key]);
        expect(rows).toEqual([{ request_hash: outcome === 'commit' ? 'first-hash' : 'second-hash',
          parent_order_id: outcome === 'commit' ? firstOrder : secondOrder }]);
      } finally { await close(read); }
    } finally {
      // Release the blocker first if an assertion failed.
      await close(winner);
      await close(loser);
    }
  }, 30_000);

  it('protects operation claim identity and completed results', async () => {
    const runner = await transaction();
    try {
      const id = randomUUID();
      await runner.query(`INSERT INTO order_operation_claims (id,operation_type,scope_id,operation_key,request_hash)
        VALUES ($1,'seller_command',$2,'command','hash')`, [id, randomUUID()]);
      await runner.query("UPDATE order_operation_claims SET state='completed',completed_at=now(),result_reference=$2 WHERE id=$1", [id, randomUUID()]);
      await runner.query('SAVEPOINT immutable_operation');
      try {
        await expect(runner.query("UPDATE order_operation_claims SET request_hash='other' WHERE id=$1", [id]))
          .rejects.toMatchObject({ code: '55000' });
      } finally { await runner.query('ROLLBACK TO SAVEPOINT immutable_operation'); }
    } finally { await close(runner); }
  });

  it('enforces operation keys and state checks', async () => {
    const runner = await transaction();
    try {
      const scope = randomUUID();
      await runner.query(`INSERT INTO order_operation_claims (operation_type,scope_id,operation_key,request_hash)
        VALUES ('expiry_job',$1,'expiry','hash')`, [scope]);
      await runner.query('SAVEPOINT invalid_operation');
      try {
        await expect(runner.query(`INSERT INTO order_operation_claims (operation_type,scope_id,operation_key,request_hash)
          VALUES ('expiry_job',$1,'expiry','different')`, [scope]))
          .rejects.toMatchObject({ code: '23505', constraint: 'uq_operation_claim_key' });
      } finally { await runner.query('ROLLBACK TO SAVEPOINT invalid_operation'); }
      await runner.query('SAVEPOINT invalid_state');
      try {
        await expect(runner.query(`INSERT INTO order_operation_claims (operation_type,scope_id,operation_key,request_hash,state)
          VALUES ('expiry_job',$1,'other','hash','failed')`, [scope]))
          .rejects.toMatchObject({ code: '23514', constraint: 'chk_operation_claim_state' });
      } finally { await runner.query('ROLLBACK TO SAVEPOINT invalid_state'); }
    } finally { await close(runner); }
  });

  it('maps the claim and parent order columns in TypeORM', async () => {
    const runner = await transaction();
    try {
      for (const entity of [CheckoutClaim, OrderOperationClaim, ParentOrder]) {
        const metadata = dataSource.getMetadata(entity);
        const columns = await runner.query(
          'SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',
          [schema, metadata.tableName],
        ) as Array<{ column_name: string }>;
        expect(metadata.columns.map((column) => column.databaseName).sort()).toEqual(columns.map((column) => column.column_name).sort());
      }
    } finally { await close(runner); }
  });
});
