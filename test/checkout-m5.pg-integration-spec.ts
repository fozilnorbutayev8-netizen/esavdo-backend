import { randomInt, randomUUID } from 'node:crypto';
import type { DataSource, QueryRunner } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AddCheckoutScopedTargets1796250000000 } from '../src/database/migrations/1796250000000-AddCheckoutScopedTargets.js';
import { CreateCheckoutQuoteEvidence1796260000000 } from '../src/database/migrations/1796260000000-CreateCheckoutQuoteEvidence.js';
import { CreateCheckoutClaimsAndParentOrders1796270000000 } from '../src/database/migrations/1796270000000-CreateCheckoutClaimsAndParentOrders.js';
import { CreateSellerOrdersAndOrderItems1796280000000 } from '../src/database/migrations/1796280000000-CreateSellerOrdersAndOrderItems.js';
import { CreateInventoryReservations1796290000000 } from '../src/database/migrations/1796290000000-CreateInventoryReservations.js';
import { INVENTORY_RESERVATION_ENTITIES } from '../src/modules/inventory/reservations/inventory-reservation.entity.js';
import { InventoryReservationReader } from '../src/modules/inventory/reservations/inventory-reservation.reader.js';
import { initializeCartTestDatabase } from './cart-test-data-source.js';

describe('Checkout M5 inventory reservations', () => {
  let dataSource: DataSource;
  const schema = 'm5_' + randomUUID().replaceAll('-', '');
  const migration = new CreateInventoryReservations1796290000000();
  const reader = new InventoryReservationReader();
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
      for (const table of ['users','seller_profiles','products','product_variants','warehouses','warehouse_inventories']) {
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
  async function seed(runner: QueryRunner) {
    const [buyer, parent, claim, quote, consent] = Array.from({ length: 5 }, () => randomUUID());
    await runner.query('INSERT INTO users (id,phone,"isActive") VALUES ($1,$2,true)',
      [buyer, `+99890${randomInt(1_000_000, 9_999_999)}`]);
    const children: Array<{ seller: string; product: string; variant: string; child: string; item: string; warehouse: string }> = [];
    const evidence: Array<{ quoteItem: string; shipment: string; warehouse: string }> = [];
    for (let index = 0; index < 2; index++) {
      const [user, seller, product, variant, warehouse, quoteItem, shipment, child, item] =
        Array.from({ length: 9 }, () => randomUUID());
      await runner.query('INSERT INTO users (id,phone,"isActive") VALUES ($1,$2,true)',
        [user, `+99890${randomInt(1_000_000, 9_999_999)}`]);
      await runner.query(`INSERT INTO seller_profiles (id,user_id,business_name,approval_status,seller_status)
        VALUES ($1,$2,'Seller','approved','active')`, [seller, user]);
      await runner.query(`INSERT INTO products (id,seller_id,category_id,name,status)
        VALUES ($1,$2,$3,'Product','approved')`, [product, seller, randomUUID()]);
      await runner.query(`INSERT INTO product_variants (id,product_id,name,sku,price_uzs,stock)
        VALUES ($1,$2,'Variant',$3,100,5)`, [variant, product, variant]);
      await runner.query(`INSERT INTO warehouses (id,seller_id,name,address,latitude,longitude)
        VALUES ($1,$2,'W','Address',41,69)`, [warehouse, seller]);
      children.push({ seller, product, variant, child, item, warehouse });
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
       delivery_address_snapshot,created_at,payment_expires_at) VALUES ($1,$2,$3,$4,'UZS',370,30,10,380,$5,$6,'quote-hash','consent-hash','{}',now()-interval '20 minutes',now()-interval '5 minutes')`,
    [parent, parent, buyer, claim, quote, consent]);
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

  async function rejected(runner: QueryRunner, sql: string, params: unknown[], error: object) {
    await runner.query('SAVEPOINT invalid_m4');
    try { await expect(runner.query(sql, params)).rejects.toMatchObject(error); }
    finally { await runner.query('ROLLBACK TO SAVEPOINT invalid_m4'); await runner.query('RELEASE SAVEPOINT invalid_m4'); }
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

  it('enforces scope, balance existence, unique allocation and quantity invariants', async () => {
    const runner = await transaction();
    try {
      const { parent, children: [a, b] } = await seed(runner);
      const { reservation, allocation } = await allocate(runner, parent, a);
      await rejected(runner, 'INSERT INTO inventory_reservations (parent_order_id,seller_order_id,seller_profile_id) VALUES ($1,$2,$3)',
        [parent, b.child, a.seller], { code: '23503' });
      const insert = 'INSERT INTO inventory_reservation_items ' +
        '(reservation_id,seller_order_id,order_item_id,seller_profile_id,warehouse_id,product_id,variant_id,operation_key,reserved_quantity,remaining_quantity) ' +
        'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,2,2)';
      await rejected(runner, insert, [reservation,a.child,b.item,a.seller,a.warehouse,a.product,a.variant,randomUUID()], { code: '23503' });
      await rejected(runner, insert, [reservation,a.child,a.item,a.seller,b.warehouse,a.product,a.variant,randomUUID()], { code: '23503' });
      await rejected(runner, insert, [reservation,a.child,a.item,a.seller,a.warehouse,a.product,a.variant,randomUUID()], { code: '23505' });
      await rejected(runner, 'UPDATE inventory_reservation_items SET remaining_quantity=1 WHERE id=$1',
        [allocation], { code: '23514', constraint: 'chk_reservation_item_counters' });
      await rejected(runner, "UPDATE inventory_reservation_items SET status='expired' WHERE id=$1",
        [allocation], { code: '23514', constraint: 'chk_reservation_item_status' });
      await rejected(runner, 'UPDATE inventory_reservation_items SET operation_key=$2 WHERE id=$1',
        [allocation,randomUUID()], { code: '55000' });
      await rejected(runner, 'DELETE FROM inventory_reservations WHERE id=$1', [reservation], { code: '55000' });
      await expect(migration.down(runner)).rejects.toThrow('M5 rollback refused');
    } finally { await close(runner); }
  });

  it('tracks active remaining quantities without changing physical stock', async () => {
    const runner = await transaction();
    try {
      const { parent, children: [a] } = await seed(runner);
      const { allocation } = await allocate(runner, parent, a);
      expect(await reader.balanceAvailability(runner.manager,a.warehouse,a.variant))
        .toEqual({ onHand: 10n, reserved: 2n, available: 8n });
      await runner.query("UPDATE inventory_reservation_items SET remaining_quantity=1,consumed_quantity=1,status='partially_settled' WHERE id=$1", [allocation]);
      expect(await reader.balanceAvailability(runner.manager,a.warehouse,a.variant))
        .toEqual({ onHand: 10n, reserved: 1n, available: 9n });
      await runner.query("UPDATE inventory_reservation_items SET remaining_quantity=0,released_quantity=1,status='released' WHERE id=$1", [allocation]);
      expect(await reader.balanceAvailability(runner.manager,a.warehouse,a.variant))
        .toEqual({ onHand: 10n, reserved: 0n, available: 10n });
      await rejected(runner, "UPDATE inventory_reservation_items SET remaining_quantity=1,released_quantity=0,status='partially_settled' WHERE id=$1",
        [allocation], { code: '55000' });
      expect(await reader.balanceAvailability(runner.manager,randomUUID(),a.variant)).toBeNull();
    } finally { await close(runner); }
  });

  it('keeps reservation events append-only and rejects duplicate operations', async () => {
    const runner = await transaction();
    try {
      const { parent, children: [a] } = await seed(runner);
      const { reservation, allocation } = await allocate(runner, parent, a);
      const event = randomUUID();
      const insert = 'INSERT INTO inventory_reservation_events ' +
        '(id,reservation_id,reservation_item_id,operation_key,event_type,new_status,new_remaining_quantity,new_consumed_quantity,new_released_quantity,correlation_id) ' +
        "VALUES ($1,$2,$3,'hold','held','payment_pending',2,0,0,$4)";
      await runner.query(insert,[event,reservation,allocation,randomUUID()]);
      await rejected(runner, insert, [randomUUID(),reservation,allocation,randomUUID()],
        { code: '23505', constraint: 'uq_reservation_event_operation' });
      await rejected(runner, 'UPDATE inventory_reservation_events SET reason=$2 WHERE id=$1', [event,'change'], { code: '55000' });
      await rejected(runner, 'DELETE FROM inventory_reservation_events WHERE id=$1', [event], { code: '55000' });
      await rejected(runner, 'TRUNCATE inventory_reservation_events', [], { code: '55000' });
    } finally { await close(runner); }
  });

  it('discovers only unpaid expired parents with pending reservations', async () => {
    const runner = await transaction();
    try {
      const { parent, children: [a] } = await seed(runner);
      expect(await reader.expiredPaymentCandidates(runner.manager,100)).not.toContain(parent);
      const { reservation } = await allocate(runner,parent,a);
      expect(await reader.expiredPaymentCandidates(runner.manager,100)).toContain(parent);
      await runner.query("UPDATE inventory_reservations SET status='confirmed' WHERE id=$1", [reservation]);
      expect(await reader.expiredPaymentCandidates(runner.manager,100)).not.toContain(parent);
      await runner.query("UPDATE inventory_reservations SET status='payment_pending' WHERE id=$1", [reservation]);
      await runner.query("UPDATE parent_orders SET payment_status='paid',paid_at=now() WHERE id=$1", [parent]);
      expect(await reader.expiredPaymentCandidates(runner.manager,100)).not.toContain(parent);
      await expect(reader.expiredPaymentCandidates(runner.manager,0)).rejects.toThrow(RangeError);
    } finally { await close(runner); }
  });

  it('maps all reservation entity columns to the migration', async () => {
    const runner = await transaction();
    try {
      for (const entity of INVENTORY_RESERVATION_ENTITIES) {
        const metadata = dataSource.getMetadata(entity);
        const columns = await runner.query('SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',
          [schema,metadata.tableName]) as Array<{ column_name: string }>;
        expect(metadata.columns.map((c) => c.databaseName).sort()).toEqual(columns.map((c) => c.column_name).sort());
      }
    } finally { await close(runner); }
  });
});
