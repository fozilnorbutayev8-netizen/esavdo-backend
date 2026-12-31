import { randomInt, randomUUID } from 'node:crypto';
import type { DataSource, QueryRunner } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AddCheckoutQuotePolicySnapshot1796310000000 } from '../src/database/migrations/1796310000000-AddCheckoutQuotePolicySnapshot.js';
import { AddCheckoutScopedTargets1796250000000 } from '../src/database/migrations/1796250000000-AddCheckoutScopedTargets.js';
import { CreateCheckoutQuoteEvidence1796260000000 } from '../src/database/migrations/1796260000000-CreateCheckoutQuoteEvidence.js';
import { CHECKOUT_EVIDENCE_ENTITIES } from '../src/modules/checkout/quote-evidence.entity.js';
import { initializeCartTestDatabase } from './cart-test-data-source.js';

describe('Checkout M2 quote evidence', () => {
  let dataSource: DataSource;
  const migration = new CreateCheckoutQuoteEvidence1796260000000();
  beforeAll(async () => { dataSource = await initializeCartTestDatabase(); }, 60_000);
  afterAll(async () => { if (dataSource?.isInitialized) await dataSource.destroy(); });

  async function withSchema(work: (runner: QueryRunner) => Promise<void>) {
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const schema = 'm2_' + randomUUID().replaceAll('-', '');
      await runner.query('CREATE SCHEMA "' + schema + '"');
      await runner.query('SET LOCAL search_path TO "' + schema + '", public');
      for (const table of ['users','seller_profiles','products','product_variants','warehouses']) {
        await runner.query('CREATE TABLE "' + schema + '".' + table + ' (LIKE public.' + table + ' INCLUDING ALL)');
      }
      await new AddCheckoutScopedTargets1796250000000().up(runner);
      await migration.up(runner);
      await new AddCheckoutQuotePolicySnapshot1796310000000().up(runner);
      await work(runner);
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
    }
  }

  async function rejected(runner: QueryRunner, sql: string, params: unknown[], error: object) {
    await runner.query('SAVEPOINT invalid_evidence');
    try {
      await expect(runner.query(sql, params)).rejects.toMatchObject(error);
    } finally {
      await runner.query('ROLLBACK TO SAVEPOINT invalid_evidence');
      await runner.query('RELEASE SAVEPOINT invalid_evidence');
    }
  }

  async function seed(runner: QueryRunner) {
    const [buyer, otherBuyer, seller, otherSeller, category, product, variant, warehouse,
      quote, otherQuote, item, unavailable, shipment, consent] = Array.from({ length: 14 }, () => randomUUID());
    for (const user of [buyer, otherBuyer, seller, otherSeller]) {
      await runner.query('INSERT INTO users (id,phone,"isActive") VALUES ($1,$2,true)',
        [user, `+99890${randomInt(1_000_000, 9_999_999)}`]);
    }
    for (const id of [seller, otherSeller]) {
      await runner.query(`INSERT INTO seller_profiles (id,user_id,business_name,approval_status,seller_status)
        VALUES ($1,$1,'Test','approved','active')`, [id]);
    }
    await runner.query('INSERT INTO categories (id,is_active) VALUES ($1,true)', [category]);
    await runner.query(`INSERT INTO products (id,seller_id,category_id,name,status)
      VALUES ($1,$2,$3,'Product','approved')`, [product, seller, category]);
    await runner.query(`INSERT INTO product_variants (id,product_id,name,sku,price_uzs,stock)
      VALUES ($1,$2,'Variant',$3,120,10)`, [variant, product, `S-${variant}`]);
    await runner.query(`INSERT INTO warehouses (id,seller_id,name,address,latitude,longitude)
      VALUES ($1,$2,'A','Address',41,69)`, [warehouse, seller]);
    for (const id of [quote, otherQuote]) {
      await runner.query(`INSERT INTO checkout_quotes
        (id,buyer_user_id,cart_fingerprint,currency,calculation_version,payload_hash,
         delivery_address_snapshot,items_subtotal_amount,discount_amount,delivery_amount,grand_total_amount,expires_at)
        VALUES ($1,$2,'cart','UZS','v1',$3,'{}',100,20,5,105,now()+interval '10 minutes')`,
      [id, buyer, `hash-${id}`]);
    }
    const itemSql = `INSERT INTO checkout_quote_items
      (id,quote_id,buyer_user_id,cart_item_id,product_id,variant_id,seller_profile_id,requested_quantity,
       is_available,unavailable_reason,product_name_snapshot,variant_name_snapshot,sku_snapshot,
       attributes_snapshot,old_unit_price,current_unit_price,marketplace_discount_amount,seller_discount_amount,
       discount_inputs_snapshot,gross_line_amount,net_line_amount)
      VALUES ($1,$2,$3,$4,$5,$6,$7,1,$8,$9,'Product','Variant','SKU','{}',100,$10,10,10,'{}',120,100)`;
    for (const [id, available, reason] of [[item, true, null], [unavailable, false, 'out_of_stock']] as const) {
      await runner.query(itemSql, [id, quote, buyer, randomUUID(), product, variant, seller, available, reason, 120]);
    }
    await runner.query(`INSERT INTO checkout_quote_shipments
      (id,quote_id,buyer_user_id,seller_profile_id,warehouse_id,delivery_mode,road_distance_m,eta_value,eta_unit,
       route_provider,route_calculated_at,tariff_id,tariff_version,tariff_inputs_snapshot,delivery_fee,destination_snapshot)
      VALUES ($1,$2,$3,$4,$5,'seller_delivery',1000,20,'minutes','test',now(),'tariff','v1','{}',5,'{}')`,
    [shipment, quote, buyer, seller, warehouse]);
    await runner.query(`INSERT INTO checkout_quote_shipment_items
      (quote_shipment_id,quote_item_id,quote_id,seller_profile_id,quantity) VALUES ($1,$2,$3,$4,1)`,
    [shipment, item, quote, seller]);
    return { buyer, otherBuyer, seller, otherSeller, product, variant, warehouse, quote, otherQuote, item, unavailable, shipment, consent, itemSql };
  }

  it('enforces buyer, seller, quote and accepted-price scope and retains immutable evidence', async () => {
    await withSchema(async (runner) => {
      const s = await seed(runner);
      await rejected(runner, s.itemSql, [randomUUID(), s.quote, s.otherBuyer, randomUUID(), s.product, s.variant, s.seller, true, null, 120],
        { code: '23503', constraint: 'fk_quote_item_buyer' });
      await rejected(runner, s.itemSql, [randomUUID(), s.quote, s.buyer, randomUUID(), s.product, s.variant, s.otherSeller, true, null, 120],
        { code: '23503', constraint: 'fk_quote_item_product' });
      await rejected(runner, `INSERT INTO checkout_quote_shipment_items
        (quote_shipment_id,quote_item_id,quote_id,seller_profile_id,quantity) VALUES ($1,$2,$3,$4,1)`,
      [s.shipment, s.unavailable, s.otherQuote, s.seller], { code: '23503' });
      await rejected(runner, `INSERT INTO checkout_consents (id,quote_id,buyer_user_id,quote_hash,consent_hash,accepted_shipment_plan)
        VALUES ($1,$2,$3,'wrong','consent','{}')`, [randomUUID(), s.quote, s.buyer], { code: '23503', constraint: 'fk_consent_quote_hash' });
      await runner.query(`INSERT INTO checkout_consents (id,quote_id,buyer_user_id,quote_hash,consent_hash,accepted_shipment_plan)
        VALUES ($1,$2,$3,$4,'consent',$5)`, [s.consent, s.quote, s.buyer, `hash-${s.quote}`,
        JSON.stringify([{ quoteShipmentId: s.shipment, deliveryFee: '5' }])]);
      const choice = `INSERT INTO checkout_consent_items
        (consent_id,quote_id,buyer_user_id,quote_item_id,selected,accepted_unit_price) VALUES ($1,$2,$3,$4,$5,$6)`;
      await rejected(runner, choice, [s.consent, s.quote, s.buyer, s.item, true, 100],
        { code: '23503', constraint: 'fk_consent_item_accepted_price' });
      await rejected(runner, choice, [s.consent, s.quote, s.buyer, s.unavailable, true, 120],
        { code: '23503', constraint: 'fk_consent_item_accepted_price' });
      await runner.query(choice, [s.consent, s.quote, s.buyer, s.item, true, 120]);
      await runner.query(choice, [s.consent, s.quote, s.buyer, s.unavailable, false, null]);
      await runner.query('SET CONSTRAINTS consent_all_quote_items IMMEDIATE');
      await rejected(runner, 'UPDATE checkout_quotes SET payload_hash=payload_hash WHERE id=$1', [s.quote], { code: '55000' });
      await rejected(runner, 'DELETE FROM checkout_consent_items WHERE consent_id=$1', [s.consent], { code: '55000' });
      await rejected(runner, s.itemSql, [randomUUID(), s.quote, s.buyer, randomUUID(), s.product, s.variant, s.seller, true, null, 120],
        { code: '55000' });
      await expect(migration.down(runner)).rejects.toThrow('M2 rollback refused');
    });
  });

  it('requires every quote item to have a consent choice and rolls back empty schema', async () => {
    await withSchema(async (runner) => {
      await migration.down(runner);
      expect(await runner.query("SELECT to_regclass(current_schema() || '.checkout_quotes') AS name")).toEqual([{ name: null }]);
      await migration.up(runner);
      await new AddCheckoutQuotePolicySnapshot1796310000000().up(runner);
      const s = await seed(runner);
      await runner.query(`INSERT INTO checkout_consents (id,quote_id,buyer_user_id,quote_hash,consent_hash,accepted_shipment_plan)
        VALUES ($1,$2,$3,$4,'consent','{}')`, [s.consent, s.quote, s.buyer, `hash-${s.quote}`]);
      await rejected(runner, 'SET CONSTRAINTS consent_all_quote_items IMMEDIATE', [],
        { code: '23514', constraint: 'chk_consent_all_quote_items' });
    });
  });

  it('maps every evidence column in TypeORM', async () => {
    await withSchema(async (runner) => {
      for (const entity of CHECKOUT_EVIDENCE_ENTITIES) {
        const metadata = dataSource.getMetadata(entity);
        const columns = await runner.query(
          'SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=$1',
          [metadata.tableName],
        ) as Array<{ column_name: string }>;
        expect(metadata.columns.map((column) => column.databaseName).sort())
          .toEqual(columns.map((column) => column.column_name).sort());
      }
    });
  });

  it('rejects a changed delivery fee in accepted shipment evidence', async () => {
    await withSchema(async (runner) => {
      const s = await seed(runner);
      await runner.query(`INSERT INTO checkout_consents (id,quote_id,buyer_user_id,quote_hash,consent_hash,accepted_shipment_plan)
        VALUES ($1,$2,$3,$4,'consent',$5)`, [s.consent, s.quote, s.buyer, `hash-${s.quote}`,
        JSON.stringify([{ quoteShipmentId: s.shipment, deliveryFee: '4' }])]);
      await runner.query(`INSERT INTO checkout_consent_items
        (consent_id,quote_id,buyer_user_id,quote_item_id,selected,accepted_unit_price)
        VALUES ($1,$2,$3,$4,true,120),($1,$2,$3,$5,false,NULL)`,
      [s.consent, s.quote, s.buyer, s.item, s.unavailable]);
      await rejected(runner, 'SET CONSTRAINTS consent_all_quote_items IMMEDIATE', [],
        { code: '23514', constraint: 'chk_consent_shipment_plan' });
    });
  });
});
