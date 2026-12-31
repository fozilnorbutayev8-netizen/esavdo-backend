import { randomInt, randomUUID } from 'node:crypto';
import type { DataSource, QueryRunner } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AddCheckoutScopedTargets1796250000000 } from '../src/database/migrations/1796250000000-AddCheckoutScopedTargets.js';
import { CreateCheckoutQuoteEvidence1796260000000 } from '../src/database/migrations/1796260000000-CreateCheckoutQuoteEvidence.js';
import { CreateCheckoutClaimsAndParentOrders1796270000000 } from '../src/database/migrations/1796270000000-CreateCheckoutClaimsAndParentOrders.js';
import { CreateSellerOrdersAndOrderItems1796280000000 } from '../src/database/migrations/1796280000000-CreateSellerOrdersAndOrderItems.js';
import { CreateInventoryReservations1796290000000 } from '../src/database/migrations/1796290000000-CreateInventoryReservations.js';
import { InventoryReservationService } from '../src/modules/inventory/reservations/inventory-reservation.service.js';
import { InventoryService } from '../src/modules/inventory/inventory.service.js';
import { ConflictException } from '@nestjs/common';
import { initializeCartTestDatabase } from './cart-test-data-source.js';

describe('Inventory reservation core and stock writers', () => {
  let dataSource: DataSource;
  const schema = 'core_' + randomUUID().replaceAll('-', '');
  const migration = new CreateInventoryReservations1796290000000();
  const core = new InventoryReservationService();
  async function transaction(): Promise<QueryRunner> {
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    await runner.query('SET LOCAL search_path TO "' + schema + '", public');
    return runner;
  }
  async function close(runner: QueryRunner) {
    if (runner.isTransactionActive) await runner.rollbackTransaction();
    await runner.release();
  }
  beforeAll(async () => {
    dataSource = await initializeCartTestDatabase();
    await dataSource.query('CREATE SCHEMA "' + schema + '"');
    const runner = await transaction();
    try {
      for (const table of ['users','seller_profiles','products','product_variants','warehouses','warehouse_inventories','categories','inventory_movements']) {
        await runner.query('CREATE TABLE "' + schema + '".' + table + ' (LIKE public.' + table + ' INCLUDING ALL)');
      }
      await new AddCheckoutScopedTargets1796250000000().up(runner);
      await new CreateCheckoutQuoteEvidence1796260000000().up(runner);
      await new CreateCheckoutClaimsAndParentOrders1796270000000().up(runner);
      await new CreateSellerOrdersAndOrderItems1796280000000().up(runner);
      await migration.up(runner);
      await migration.down(runner);
      await migration.up(runner);
      await runner.commitTransaction();
    } finally { await close(runner); }
  }, 60_000);
  afterAll(async () => {
    if (dataSource?.isInitialized) {
      try { await dataSource.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE'); }
      finally { await dataSource.destroy(); }
    }
  });
  async function seed(runner: QueryRunner, expired = false, reuse?: Array<{ user: string; seller: string; product: string; variant: string; warehouse: string }>) {
    const [buyer, parent, claim, quote, consent] = Array.from({ length: 5 }, () => randomUUID());
    await runner.query('INSERT INTO users (id,phone,"isActive") VALUES ($1,$2,true)',
      [buyer, `+99890${randomInt(1_000_000, 9_999_999)}`]);
    const children: Array<{ seller: string; product: string; variant: string; child: string; item: string; warehouse: string; user: string }> = [];
    const evidence: Array<{ quoteItem: string; shipment: string; warehouse: string }> = [];
    for (let index = 0; index < 2; index++) {
      let [user, seller, product, variant, warehouse, quoteItem, shipment, child, item]: string[] =
        Array.from({ length: 9 }, () => randomUUID());
      if (reuse) {
        ({ user, seller, product, variant, warehouse } = reuse[index]);
      } else {
        await runner.query('INSERT INTO users (id,phone,"isActive") VALUES ($1,$2,true)',
          [user, `+99890${randomInt(1_000_000, 9_999_999)}`]);
        await runner.query(`INSERT INTO seller_profiles (id,user_id,business_name,approval_status,seller_status)
          VALUES ($1,$2,'Seller','approved','active')`, [seller, user]);
        const category = randomUUID();
        await runner.query('INSERT INTO categories (id,is_active) VALUES ($1,true)', [category]);
        await runner.query(`INSERT INTO products (id,seller_id,category_id,name,status)
          VALUES ($1,$2,$3,'Product','approved')`, [product, seller, category]);
        await runner.query(`INSERT INTO product_variants (id,product_id,name,sku,price_uzs,stock,inventory_source)
          VALUES ($1,$2,'Variant',$3,100,5,'warehouse')`, [variant, product, variant]);
        await runner.query(`INSERT INTO warehouses (id,seller_id,name,address,latitude,longitude)
          VALUES ($1,$2,'W','Address',41,69)`, [warehouse, seller]);
      }
      children.push({ seller, product, variant, child, item, warehouse, user });
      evidence.push({ quoteItem, shipment, warehouse });
    }
    await runner.query(`INSERT INTO checkout_quotes
      (id,buyer_user_id,cart_fingerprint,currency,calculation_version,payload_hash,delivery_address_snapshot,
       items_subtotal_amount,discount_amount,delivery_amount,grand_total_amount,expires_at)
      VALUES ($1,$2,'cart','UZS','v1','quote-hash','{}',370,30,10,380,now()+interval '10 minutes')`, [quote, buyer]);
    for (let index = 0; index < children.length; index++) {
      const c = children[index];
      const e = evidence[index];
      await runner.query(`INSERT INTO checkout_quote_items
        (id,quote_id,buyer_user_id,cart_item_id,product_id,variant_id,seller_profile_id,requested_quantity,
         is_available,product_name_snapshot,variant_name_snapshot,sku_snapshot,attributes_snapshot,current_unit_price,
         marketplace_discount_amount,seller_discount_amount,discount_inputs_snapshot,gross_line_amount,net_line_amount)
        VALUES ($1,$2,$3,$4,$5,$6,$7,2,true,'Product','Variant','SKU','{}',100,10,5,'{}',200,185)`,
      [e.quoteItem, quote, buyer, randomUUID(), c.product, c.variant, c.seller]);
      await runner.query(`INSERT INTO checkout_quote_shipments
        (id,quote_id,buyer_user_id,seller_profile_id,warehouse_id,delivery_mode,road_distance_m,eta_value,eta_unit,
         route_provider,route_calculated_at,tariff_id,tariff_version,tariff_inputs_snapshot,delivery_fee,destination_snapshot)
        VALUES ($1,$2,$3,$4,$5,'seller_delivery',100,10,'minutes','test',now(),'tariff','v1','{}',5,'{}')`,
      [e.shipment, quote, buyer, c.seller, e.warehouse]);
      await runner.query(`INSERT INTO checkout_quote_shipment_items
        (quote_shipment_id,quote_item_id,quote_id,seller_profile_id,quantity) VALUES ($1,$2,$3,$4,2)`,
      [e.shipment, e.quoteItem, quote, c.seller]);
    }
    await runner.query(`INSERT INTO checkout_consents
      (id,quote_id,buyer_user_id,quote_hash,consent_hash,accepted_shipment_plan)
      VALUES ($1,$2,$3,'quote-hash','consent-hash',$4)`,
    [consent, quote, buyer, JSON.stringify(evidence.map((e) => ({ quoteShipmentId: e.shipment, deliveryFee: '5' })))]);
    for (const e of evidence) {
      await runner.query(`INSERT INTO checkout_consent_items
        (consent_id,quote_id,buyer_user_id,quote_item_id,selected,accepted_unit_price) VALUES ($1,$2,$3,$4,true,100)`,
      [consent, quote, buyer, e.quoteItem]);
    }
    await runner.query(`INSERT INTO checkout_claims (id,buyer_user_id,idempotency_key,request_hash,parent_order_id)
      VALUES ($1,$2,$3,'hash',$4)`, [claim, buyer, claim, parent]);
    await runner.query(`INSERT INTO parent_orders
      (id,public_order_number,buyer_user_id,checkout_claim_id,currency,items_subtotal_amount,discount_amount,
       delivery_amount,grand_total_amount,accepted_quote_id,accepted_consent_id,accepted_quote_hash,accepted_consent_hash,
       delivery_address_snapshot,created_at,payment_expires_at) VALUES ($1,$2,$3,$4,'UZS',370,30,10,380,$5,$6,'quote-hash','consent-hash','{}',
      CASE WHEN $7 THEN now()-interval '20 minutes' ELSE now() END,
      CASE WHEN $7 THEN now()-interval '5 minutes' ELSE now()+interval '15 minutes' END)`,
    [parent, parent, buyer, claim, quote, consent, expired]);
    for (const c of children) {
      await runner.query(`INSERT INTO seller_orders
        (id,parent_order_id,seller_profile_id,seller_order_number,items_subtotal_amount,discount_amount,
         delivery_amount,commission_rate_snapshot,commission_policy_version)
        VALUES ($1,$2,$3,$4,185,15,5,500,'v1')`, [c.child, parent, c.seller, c.child]);
      await runner.query(`INSERT INTO order_items
        (id,seller_order_id,seller_profile_id,product_id,variant_id,quantity,product_name_snapshot,variant_name_snapshot,
         sku_snapshot,unit_price_snapshot,gross_line_amount,marketplace_discount_amount,seller_discount_amount,
         discount_amount,net_line_amount,discount_allocation_snapshot,return_policy_snapshot,pricing_version,
         remaining_unshipped_quantity)
        VALUES ($1,$2,$3,$4,$5,2,'Product','Variant','SKU',100,200,10,5,15,185,'{}','{}','v1',2)`,
      [c.item, c.child, c.seller, c.product, c.variant]);
    }
    return { parent, children };
  }

  async function allocate(runner: QueryRunner, parent: string, child: {
    seller: string; product: string; variant: string; child: string; item: string; warehouse: string;
  }) {
    const reservation = randomUUID();
    const allocation = randomUUID();
    await runner.query('INSERT INTO warehouse_inventories (warehouse_id,variant_id,on_hand_quantity) VALUES ($1,$2,10)',
      [child.warehouse, child.variant]);
    await runner.query('INSERT INTO inventory_reservations (id,parent_order_id,seller_order_id,seller_profile_id) VALUES ($1,$2,$3,$4)',
      [reservation, parent, child.child, child.seller]);
    await runner.query('INSERT INTO inventory_reservation_items ' +
      '(id,reservation_id,seller_order_id,order_item_id,seller_profile_id,warehouse_id,product_id,variant_id,operation_key,reserved_quantity,remaining_quantity) ' +
      'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,2,2)',
    [allocation, reservation, child.child, child.item, child.seller, child.warehouse, child.product, child.variant, allocation]);
    return { reservation, allocation };
  }

  async function inTransaction<T>(fn: (runner: QueryRunner) => Promise<T>): Promise<T> {
    const runner = await transaction();
    try {
      const result = await fn(runner);
      await runner.commitTransaction();
      return result;
    } finally { await close(runner); }
  }

  async function stock(runner: QueryRunner, children: Array<{ warehouse: string; variant: string }>) {
    for (const child of children) {
      await runner.query('INSERT INTO warehouse_inventories (warehouse_id,variant_id,on_hand_quantity) VALUES ($1,$2,10)',
        [child.warehouse,child.variant]);
    }
  }

  function holdRequest(parent: string, children: Array<{ item: string; warehouse: string }>) {
    return {
      type: 'hold' as const, parentOrderId: parent, operationKey: 'hold:' + parent, correlationId: randomUUID(),
      allocations: children.map((c) => ({ orderItemId: c.item, warehouseId: c.warehouse, quantity: 2 })),
    };
  }

  it('holds all lines atomically, replays identical operations and rejects changed payloads', async () => {
    const runner = await transaction();
    try {
      const { parent, children } = await seed(runner);
      await stock(runner,children);
      const request = holdRequest(parent,children);
      await expect(core.execute(runner.manager,request)).resolves.toEqual({ resultId: parent, replayed: false });
      await expect(core.execute(runner.manager,{ ...request, allocations: [...request.allocations].reverse() }))
        .resolves.toEqual({ resultId: parent, replayed: true });
      await expect(core.execute(runner.manager,{ ...request, allocations: [{ ...request.allocations[0], quantity: 1 }] }))
        .rejects.toBeInstanceOf(ConflictException);
      const rows = await runner.query('SELECT count(*)::int AS n FROM inventory_reservation_events') as Array<{ n: number }>;
      expect(rows[0].n).toBe(2);
      const balances = await runner.query('SELECT on_hand_quantity FROM warehouse_inventories ORDER BY id') as Array<{ on_hand_quantity: number }>;
      expect(balances.map((b) => b.on_hand_quantity)).toEqual([10,10]);
      await expect(core.execute(runner.manager,{ ...request, operationKey: 'another' })).rejects.toBeInstanceOf(ConflictException);
      const claims = await runner.query('SELECT count(*)::int AS n FROM order_operation_claims') as Array<{ n: number }>;
      expect(claims[0].n).toBe(1);
    } finally { await close(runner); }
  });

  it('confirms, partially consumes and releases with matching movement and event history', async () => {
    const runner = await transaction();
    try {
      const { parent, children: [a,b] } = await seed(runner);
      await stock(runner,[a,b]);
      await core.execute(runner.manager,holdRequest(parent,[a,b]));
      const confirm = { type: 'confirm' as const, parentOrderId: parent, operationKey: 'confirm', correlationId: randomUUID() };
      const prepared = await core.prepare(runner.manager,confirm);
      await runner.query("UPDATE parent_orders SET payment_status='paid',paid_at=clock_timestamp() WHERE id=$1", [parent]);
      await core.applyPrepared(runner.manager,prepared);
      await runner.query("UPDATE seller_orders SET fulfillment_status='confirmed' WHERE parent_order_id=$1", [parent]);
      const allocations = await runner.query(
        'SELECT id,order_item_id FROM inventory_reservation_items ORDER BY order_item_id',
      ) as Array<{ id: string; order_item_id: string }>;
      const allocationA = allocations.find((i) => i.order_item_id === a.item)!.id;
      const allocationB = allocations.find((i) => i.order_item_id === b.item)!.id;
      const consume = { type: 'consume' as const, parentOrderId: parent, allocationId: allocationA,
        quantity: 1, operationKey: 'ship-1', correlationId: randomUUID() };
      await core.execute(runner.manager,consume);
      await expect(core.execute(runner.manager,consume)).resolves.toMatchObject({ replayed: true });
      await expect(core.execute(runner.manager,{ ...consume, operationKey: 'too-much', quantity: 2 }))
        .rejects.toBeInstanceOf(ConflictException);
      await core.execute(runner.manager,{ ...consume, operationKey: 'ship-2' });
      await core.execute(runner.manager,{ type: 'release', parentOrderId: parent, allocationId: allocationB,
        quantity: 2, operationKey: 'cancel', correlationId: randomUUID(), reason: 'Seller cancellation' });
      const [summary] = await runner.query("SELECT count(*)::int AS movements, sum(quantity_delta)::int AS delta FROM inventory_movements");
      expect(summary).toEqual({ movements: 2, delta: -2 });
      const states = await runner.query('SELECT status FROM inventory_reservations ORDER BY status') as Array<{ status: string }>;
      expect(states.map((s) => s.status)).toEqual(['consumed','released']);
      const [events] = await runner.query('SELECT count(*)::int AS n FROM inventory_reservation_events');
      expect(events.n).toBe(7);
    } finally { await close(runner); }
  });

  it('expires only a cancelled unpaid parent after the database deadline', async () => {
    const runner = await transaction();
    try {
      const { parent, children: [a,b] } = await seed(runner,true);
      await allocate(runner,parent,a);
      await allocate(runner,parent,b);
      const request = { type: 'expire' as const, parentOrderId: parent, operationKey: 'expire', correlationId: randomUUID() };
      await expect(core.execute(runner.manager,request)).rejects.toBeInstanceOf(ConflictException);
      const prepared = await core.prepare(runner.manager,request);
      await runner.query("UPDATE parent_orders SET payment_status='expired',order_status='cancelled' WHERE id=$1", [parent]);
      await core.applyPrepared(runner.manager,prepared);
      await expect(core.execute(runner.manager,request)).resolves.toMatchObject({ replayed: true });
      const states = await runner.query('SELECT status,remaining_quantity,released_quantity FROM inventory_reservation_items');
      expect(states).toEqual([{ status: 'expired', remaining_quantity: 0, released_quantity: 2 },
        { status: 'expired', remaining_quantity: 0, released_quantity: 2 }]);
      const balances = await runner.query('SELECT on_hand_quantity FROM warehouse_inventories');
      expect(balances.map((b: { on_hand_quantity: number }) => b.on_hand_quantity)).toEqual([10,10]);
    } finally { await close(runner); }
  });

  it('serializes a hold against an adjustment and transfer without overselling', async () => {
    const fixture = await inTransaction(async (runner) => {
      const result = await seed(runner);
      await stock(runner,result.children);
      const destination = randomUUID();
      await runner.query("INSERT INTO warehouses (id,seller_id,name,address,latitude,longitude) VALUES ($1,$2,'B','Address',41,69)",
        [destination,result.children[0].seller]);
      return { ...result, destination };
    });
    const [a] = fixture.children;
    const inventory = new InventoryService({
      transaction: (fn: (manager: QueryRunner['manager']) => Promise<unknown>) => inTransaction((r) => fn(r.manager)),
    } as never);
    const holding = await transaction();
    let committed = false;
    try {
      await core.execute(holding.manager,holdRequest(fixture.parent,fixture.children));
      const adjustment = inventory.adjustInventory(a.user,a.warehouse,{
        variantId: a.variant, quantityDelta: -9, reason: 'count', idempotencyKey: randomUUID(),
      });
      const transfer = inventory.transferInventory(a.user,a.warehouse,{
        destinationWarehouseId: fixture.destination, variantId: a.variant, quantity: 9, reason: 'move', idempotencyKey: randomUUID(),
      });
      const outcomes = Promise.allSettled([adjustment,transfer]);
      await new Promise((resolve) => setTimeout(resolve,100));
      await holding.commitTransaction();
      committed = true;
      const results = await outcomes;
      expect(results.map((r) => r.status)).toEqual(['rejected','rejected']);
      for (const result of results) if (result.status === 'rejected') expect(result.reason).toBeInstanceOf(ConflictException);
    } finally {
      if (!committed && holding.isTransactionActive) await holding.rollbackTransaction();
      await holding.release();
    }
    await inTransaction(async (runner) => {
      const [balance] = await runner.query('SELECT on_hand_quantity FROM warehouse_inventories WHERE warehouse_id=$1 AND variant_id=$2',
        [a.warehouse,a.variant]);
      expect(balance.on_hand_quantity).toBe(10);
    });
  });

  it('replays concurrent claims and rejects an allocation after stock is reduced', async () => {
    const fixture = await inTransaction(async (runner) => {
      const result = await seed(runner);
      await stock(runner,result.children);
      return result;
    });
    const request = holdRequest(fixture.parent,fixture.children);
    const results = await Promise.all([0,1].map(() => inTransaction((r) => core.execute(r.manager,request))));
    expect(results.map((r) => r.replayed).sort((a,b) => Number(a) - Number(b))).toEqual([false,true]);
    const another = await inTransaction(async (runner) => {
      const result = await seed(runner);
      await stock(runner,result.children);
      await runner.query('UPDATE warehouse_inventories SET on_hand_quantity=1 WHERE warehouse_id=$1 AND variant_id=$2',
        [result.children[0].warehouse,result.children[0].variant]);
      return result;
    });
    await expect(inTransaction((r) => core.execute(r.manager,holdRequest(another.parent,another.children))))
      .rejects.toBeInstanceOf(ConflictException);
  });
  it('rolls back claims, allocations and events when audit insertion fails', async () => {
    const runner = await transaction();
    try {
      const { parent, children } = await seed(runner);
      await stock(runner,children);
      const tables = ['order_operation_claims','inventory_reservations','inventory_reservation_items','inventory_reservation_events'];
      const counts = async () => {
        const rows: unknown[] = [];
        for (const table of tables) rows.push(await runner.query('SELECT count(*)::int AS n FROM ' + table));
        return rows;
      };
      const before = await counts();
      await expect(core.execute(runner.manager,{
        ...holdRequest(parent,children), actorUserId: randomUUID(),
      })).rejects.toMatchObject({ code: '23503' });
      const after = await counts();
      expect(after).toEqual(before);
    } finally { await close(runner); }
  });

  it('rejects an unresolved mixed terminal projection without changing stock or counters', async () => {
    const runner = await transaction();
    try {
      const { parent, children } = await seed(runner);
      await stock(runner,children);
      await core.execute(runner.manager,holdRequest(parent,children));
      const prepared = await core.prepare(runner.manager,{
        type: 'confirm', parentOrderId: parent, operationKey: 'confirm', correlationId: randomUUID(),
      });
      await runner.query("UPDATE parent_orders SET payment_status='paid',paid_at=clock_timestamp() WHERE id=$1", [parent]);
      await core.applyPrepared(runner.manager,prepared);
      await runner.query("UPDATE seller_orders SET fulfillment_status='confirmed' WHERE parent_order_id=$1", [parent]);
      const [item] = await runner.query('SELECT id FROM inventory_reservation_items WHERE order_item_id=$1', [children[0].item]);
      await core.execute(runner.manager,{ type: 'consume', parentOrderId: parent, allocationId: item.id,
        quantity: 1, operationKey: 'ship', correlationId: randomUUID() });
      await expect(core.execute(runner.manager,{ type: 'release', parentOrderId: parent, allocationId: item.id,
        quantity: 1, operationKey: 'cancel', correlationId: randomUUID() })).rejects.toBeInstanceOf(ConflictException);
      const [state] = await runner.query('SELECT remaining_quantity,consumed_quantity,released_quantity FROM inventory_reservation_items WHERE id=$1', [item.id]);
      expect(state).toEqual({ remaining_quantity: 1, consumed_quantity: 1, released_quantity: 0 });
    } finally { await close(runner); }
  });
  it('allows only one of two independent orders to hold the same stock', async () => {
    const [first,second] = await inTransaction(async (runner) => {
      const a = await seed(runner);
      const b = await seed(runner,false,a.children);
      await stock(runner,a.children);
      for (const child of a.children) {
        await runner.query('UPDATE warehouse_inventories SET on_hand_quantity=3 WHERE warehouse_id=$1 AND variant_id=$2',
          [child.warehouse,child.variant]);
      }
      return [a,b];
    });
    const results = await Promise.allSettled([first,second].map((f) =>
      inTransaction((r) => core.execute(r.manager,holdRequest(f.parent,f.children)))));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictException);
    await inTransaction(async (runner) => {
      const [row] = await runner.query(
        "SELECT sum(remaining_quantity)::int AS reserved FROM inventory_reservation_items " +
        "WHERE warehouse_id=$1 AND variant_id=$2 AND status='payment_pending'",
        [first.children[0].warehouse,first.children[0].variant],
      );
      expect(row.reserved).toBe(2);
    });
  });
  it('rejects stale-snapshot transaction isolation for reservation writes', async () => {
    const runner = await transaction();
    try {
      await runner.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await expect(core.execute(runner.manager,{
        type: 'confirm', parentOrderId: randomUUID(), operationKey: 'confirm', correlationId: randomUUID(),
      })).rejects.toThrow('READ COMMITTED');
    } finally { await close(runner); }
  });
});
