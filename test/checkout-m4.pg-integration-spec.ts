import { randomInt, randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { DataSource, QueryRunner } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AddCheckoutScopedTargets1796250000000 } from '../src/database/migrations/1796250000000-AddCheckoutScopedTargets.js';
import { CreateCheckoutQuoteEvidence1796260000000 } from '../src/database/migrations/1796260000000-CreateCheckoutQuoteEvidence.js';
import { CreateCheckoutClaimsAndParentOrders1796270000000 } from '../src/database/migrations/1796270000000-CreateCheckoutClaimsAndParentOrders.js';
import { CreateSellerOrdersAndOrderItems1796280000000 } from '../src/database/migrations/1796280000000-CreateSellerOrdersAndOrderItems.js';
import { CreateSellerPreparation1796350000000 } from '../src/database/migrations/1796350000000-CreateSellerPreparation.js';
import { OrderItem } from '../src/modules/orders/order-item.entity.js';
import { SellerOrder } from '../src/modules/orders/seller-order.entity.js';
import { OrderProjectionService } from '../src/modules/orders/order-projection.service.js';
import { initializeCartTestDatabase } from './cart-test-data-source.js';

describe('Checkout M4 seller orders and items', () => {
  let dataSource: DataSource;
  const schema = `m4_${randomUUID().replaceAll('-', '')}`;
  const migration = new CreateSellerOrdersAndOrderItems1796280000000();
  const projection = new OrderProjectionService();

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
      for (const table of ['users', 'seller_profiles', 'products', 'product_variants', 'warehouses']) {
        await runner.query(`CREATE TABLE "${schema}".${table} (LIKE public.${table} INCLUDING ALL)`);
      }
      await new AddCheckoutScopedTargets1796250000000().up(runner);
      await new CreateCheckoutQuoteEvidence1796260000000().up(runner);
      await new CreateCheckoutClaimsAndParentOrders1796270000000().up(runner);
      await migration.up(runner);
      await migration.down(runner);
      await migration.up(runner);
      await new CreateSellerPreparation1796350000000().up(runner);
      await runner.commitTransaction();
    } finally { await close(runner); }
  }, 60_000);
  afterAll(async () => {
    if (dataSource?.isInitialized) {
      try { await dataSource.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); }
      finally { await dataSource.destroy(); }
    }
  });

  async function seed(runner: QueryRunner) {
    const [buyer, parent, claim, quote, consent] = Array.from({ length: 5 }, () => randomUUID());
    await runner.query('INSERT INTO users (id,phone,"isActive") VALUES ($1,$2,true)',
      [buyer, `+99890${randomInt(1_000_000, 9_999_999)}`]);
    const children: Array<{ seller: string; product: string; variant: string; child: string; item: string }> = [];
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
      children.push({ seller, product, variant, child, item });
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
       delivery_address_snapshot) VALUES ($1,$2,$3,$4,'UZS',370,30,10,380,$5,$6,'quote-hash','consent-hash','{}')`,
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

  it('enforces seller scope, variant scope, uniqueness, counters and snapshot immutability', async () => {
    const runner = await transaction();
    try {
      const { parent, children: [a, b] } = await seed(runner);
      await expect(projection.verifyOrderAmounts(runner.manager, parent)).resolves.toBeUndefined();
      await rejected(runner, `INSERT INTO seller_orders
        (parent_order_id,seller_profile_id,seller_order_number,items_subtotal_amount,discount_amount,delivery_amount,
         commission_rate_snapshot,commission_policy_version) VALUES ($1,$2,'duplicate',0,0,0,0,'v1')`,
      [parent, a.seller], { code: '23505', constraint: 'uq_seller_order_parent_seller' });
      const clone = `INSERT INTO order_items
        (seller_order_id,seller_profile_id,product_id,variant_id,quantity,product_name_snapshot,variant_name_snapshot,
         sku_snapshot,unit_price_snapshot,gross_line_amount,marketplace_discount_amount,seller_discount_amount,
         discount_amount,net_line_amount,discount_allocation_snapshot,return_policy_snapshot,pricing_version,remaining_unshipped_quantity)
        VALUES ($1,$2,$3,$4,1,'P','V','S',100,100,0,0,0,100,'{}','{}','v1',1)`;
      await rejected(runner, clone, [a.child, b.seller, b.product, b.variant],
        { code: '23503', constraint: 'fk_order_item_seller_order' });
      await rejected(runner, clone, [a.child, a.seller, b.product, b.variant],
        { code: '23503', constraint: 'fk_order_item_product' });
      await rejected(runner, clone, [a.child, a.seller, a.product, b.variant],
        { code: '23503', constraint: 'fk_order_item_variant' });
      await rejected(runner, 'UPDATE order_items SET unit_price_snapshot=99 WHERE id=$1', [a.item], { code: '55000' });
      await rejected(runner, 'UPDATE seller_orders SET commission_rate_snapshot=600 WHERE id=$1', [a.child], { code: '55000' });
      await rejected(runner, 'DELETE FROM order_items WHERE id=$1', [a.item], { code: '55000' });
      await rejected(runner, 'UPDATE order_items SET remaining_unshipped_quantity=1 WHERE id=$1', [a.item],
        { code: '23514', constraint: 'chk_order_item_counters' });
      await rejected(runner, 'UPDATE order_items SET returned_quantity=1 WHERE id=$1', [a.item],
        { code: '23514', constraint: 'chk_order_item_counters' });
      await expect(migration.down(runner)).rejects.toThrow('M4 rollback refused');
    } finally { await close(runner); }
  });

  it('sets the paid deadline once under concurrent activation', async () => {
    const setup = await transaction();
    let parent: string;
    try {
      ({ parent } = await seed(setup));
      await setup.query("UPDATE parent_orders SET payment_status='paid',paid_at=clock_timestamp() WHERE id=$1", [parent]);
      await setup.commitTransaction();
    } finally { await close(setup); }
    const activate = async () => {
      const runner = await transaction();
      try {
        const count = await projection.activateAfterFullPayment(runner.manager, parent);
        await runner.commitTransaction();
        return count;
      } finally { await close(runner); }
    };
    expect((await Promise.all([activate(), activate()])).sort((a, b) => a - b)).toEqual([0, 2]);
    const read = await transaction();
    try {
      const rows = await read.query(`SELECT s.fulfillment_status,
        s.seller_response_deadline_at = p.paid_at + interval '30 minutes' AS exact
        FROM seller_orders s JOIN parent_orders p ON p.id=s.parent_order_id WHERE p.id=$1`, [parent]);
      expect(rows).toEqual([{ fulfillment_status: 'awaiting_seller_confirmation', exact: true },
        { fulfillment_status: 'awaiting_seller_confirmation', exact: true }]);
      await rejected(read, "UPDATE seller_orders SET seller_response_deadline_at=now() WHERE parent_order_id=$1",
        [parent], { code: '55000' });
    } finally { await close(read); }
  });

  it('reconciles parent fulfillment from children while preserving catalog snapshots', async () => {
    const runner = await transaction();
    try {
      const { parent, children: [a, b] } = await seed(runner);
      await runner.query("UPDATE parent_orders SET payment_status='paid',paid_at=clock_timestamp() WHERE id=$1", [parent]);
      await projection.activateAfterFullPayment(runner.manager, parent);
      await runner.query("UPDATE products SET name='Changed catalog name' WHERE id=$1", [a.product]);
      await runner.query('UPDATE product_variants SET price_uzs=999 WHERE id=$1', [a.variant]);
      const [snapshot] = await runner.query(`SELECT product_name_snapshot,unit_price_snapshot::text AS price
        FROM order_items WHERE id=$1`, [a.item]) as Array<{ product_name_snapshot: string; price: string }>;
      expect(snapshot).toEqual({ product_name_snapshot: 'Product', price: '100' });
      await runner.query(`UPDATE order_items SET remaining_unshipped_quantity=0,completed_quantity=quantity WHERE id=$1`, [a.item]);
      await runner.query("UPDATE seller_orders SET fulfillment_status='completed',accepted_at=now() WHERE id=$1", [a.child]);
      await runner.query("UPDATE seller_orders SET fulfillment_status='preparing',accepted_at=now() WHERE id=$1", [b.child]);
      await expect(projection.recomputeParent(runner.manager, parent)).resolves.toBe('partially_completed');
      await runner.query(`UPDATE order_items SET remaining_unshipped_quantity=0,cancelled_quantity=quantity WHERE id=$1`, [b.item]);
      await runner.query(`UPDATE seller_orders SET fulfillment_status='cancelled',cancellation_status='full',
        cancelled_at=now(),action_reason='Seller rejected' WHERE id=$1`, [b.child]);
      await expect(projection.recomputeParent(runner.manager, parent)).resolves.toBe('partially_completed');
      expect(await runner.query('SELECT order_status,payment_status FROM parent_orders WHERE id=$1', [parent]))
        .toEqual([{ order_status: 'partially_completed', payment_status: 'paid' }]);
      await expect(projection.verifyOrderAmounts(runner.manager, parent)).resolves.toBeUndefined();
      await runner.query(`INSERT INTO order_items
        (seller_order_id,seller_profile_id,product_id,variant_id,quantity,product_name_snapshot,variant_name_snapshot,
         sku_snapshot,attributes_snapshot,unit_price_snapshot,gross_line_amount,marketplace_discount_amount,
         seller_discount_amount,discount_amount,net_line_amount,discount_allocation_snapshot,return_policy_snapshot,
         pricing_version,remaining_unshipped_quantity)
        SELECT seller_order_id,seller_profile_id,product_id,variant_id,quantity,product_name_snapshot,variant_name_snapshot,
          sku_snapshot,attributes_snapshot,unit_price_snapshot,gross_line_amount,marketplace_discount_amount,
          seller_discount_amount,discount_amount,net_line_amount,discount_allocation_snapshot,return_policy_snapshot,
          pricing_version,quantity FROM order_items WHERE id=$1`, [a.item]);
      await expect(projection.verifyOrderAmounts(runner.manager, parent)).rejects.toBeInstanceOf(ConflictException);
    } finally { await close(runner); }
  });

  it('maps seller order and item columns in TypeORM', async () => {
    const runner = await transaction();
    try {
      for (const entity of [SellerOrder, OrderItem]) {
        const metadata = dataSource.getMetadata(entity);
        const columns = await runner.query('SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2',
          [schema, metadata.tableName]) as Array<{ column_name: string }>;
        expect(metadata.columns.map((c) => c.databaseName).sort()).toEqual(columns.map((c) => c.column_name).sort());
      }
    } finally { await close(runner); }
  });
});
