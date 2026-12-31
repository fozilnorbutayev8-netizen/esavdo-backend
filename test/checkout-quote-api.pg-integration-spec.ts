import { randomInt, randomUUID } from 'node:crypto';
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { DataSource, EntityManager, QueryRunner } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AddCheckoutScopedTargets1796250000000 } from '../src/database/migrations/1796250000000-AddCheckoutScopedTargets.js';
import { CreateCheckoutQuoteEvidence1796260000000 } from '../src/database/migrations/1796260000000-CreateCheckoutQuoteEvidence.js';
import { CreateCheckoutClaimsAndParentOrders1796270000000 } from '../src/database/migrations/1796270000000-CreateCheckoutClaimsAndParentOrders.js';
import { CreateSellerOrdersAndOrderItems1796280000000 } from '../src/database/migrations/1796280000000-CreateSellerOrdersAndOrderItems.js';
import { CreateInventoryReservations1796290000000 } from '../src/database/migrations/1796290000000-CreateInventoryReservations.js';
import { CreatePaymentAndOutboxFoundation1796300000000 } from '../src/database/migrations/1796300000000-CreatePaymentAndOutboxFoundation.js';
import { AddCheckoutQuotePolicySnapshot1796310000000 } from '../src/database/migrations/1796310000000-AddCheckoutQuotePolicySnapshot.js';
import { CheckoutQuoteService } from '../src/modules/checkout/checkout-quote.service.js';
import { QuoteSnapshotReader } from '../src/modules/checkout/quote-snapshot.reader.js';
import { QuoteCalculationPolicy, UnconfiguredQuoteCalculationPolicy } from '../src/modules/checkout/quote-policy.js';
import type { QuoteCalculation, QuoteCalculationInput } from '../src/modules/checkout/quote-policy.js';
import { initializeCartTestDatabase } from './cart-test-data-source.js';

class FixtureQuotePolicy extends QuoteCalculationPolicy {
  async calculate(input: QuoteCalculationInput): Promise<QuoteCalculation> {
    const line = input.lines[0];
    const balance = input.balances.find((b) => b.variant_id === line.variant_id)!;
    const selected = input.lines.filter((l) => input.selectedCartItemIds.includes(l.cart_item_id));
    return {
      calculationVersion: 'test-v1', expiresAt: new Date(Date.now() + 600_000),
      addressSnapshot: { addressId: input.addressId, buyerUserId: input.buyerUserId, revision: 'test' },
      policySnapshot: { version: 'test', sellerPolicies: {
        [line.seller_profile_id]: { commissionRateBps: 500, commissionPolicyVersion: 'test' },
      } }, taxAmount: null,
      lines: new Map(input.lines.map((l) => [l.cart_item_id, { available: true, unavailableReason: null, oldUnitPrice: null,
        unitPrice: '100', marketplaceDiscount: '10', sellerDiscount: '5', discountInputs: {} }])),
      shipments: selected.length ? [{ sellerId: line.seller_profile_id, warehouseId: balance.warehouse_id, deliveryMode: 'seller_delivery',
        roadDistanceM: 1000, etaValue: '15', etaUnit: 'minutes', routeProvider: 'test', routeReference: null,
        routeVersion: 'test', routeCalculatedAt: new Date(), tariffId: 'test', tariffVersion: 'test',
        tariffInputs: {}, deliveryFee: '5', destinationSnapshot: {},
        allocations: selected.map((l) => ({ cartItemId: l.cart_item_id, quantity: l.quantity })) }] : [],
    };
  }
}

describe('Checkout quote API persistence', () => {
  let dataSource: DataSource;
  let scoped: DataSource;
  const schema = 'quote_' + randomUUID().replaceAll('-', '');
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
  function service(policy: QuoteCalculationPolicy = new FixtureQuotePolicy()) {
    return new CheckoutQuoteService(scoped, new QuoteSnapshotReader(scoped), policy);
  }
  beforeAll(async () => {
    dataSource = await initializeCartTestDatabase();
    await dataSource.query('CREATE SCHEMA "' + schema + '"');
    const runner = await transaction();
    try {
      for (const table of ['users','seller_profiles','products','product_variants','product_attribute_values',
        'warehouses','warehouse_inventories','categories','carts','cart_items']) {
        await runner.query('CREATE TABLE "' + schema + '".' + table + ' (LIKE public.' + table + ' INCLUDING ALL)');
      }
      for (const migration of [new AddCheckoutScopedTargets1796250000000(), new CreateCheckoutQuoteEvidence1796260000000(),
        new CreateCheckoutClaimsAndParentOrders1796270000000(), new CreateSellerOrdersAndOrderItems1796280000000(),
        new CreateInventoryReservations1796290000000(), new CreatePaymentAndOutboxFoundation1796300000000(),
        new AddCheckoutQuotePolicySnapshot1796310000000()]) await migration.up(runner);
      await runner.commitTransaction();
    } finally { await close(runner); }
    scoped = {
      transaction: (_isolation: string, fn: (m: EntityManager) => Promise<unknown>) => committed(fn),
      query: (sql: string, params: unknown[]) => committed((m) => m.query(sql, params)),
    } as unknown as DataSource;
  }, 60_000);
  afterAll(async () => {
    if (dataSource?.isInitialized) {
      try { await dataSource.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE'); }
      finally { await dataSource.destroy(); }
    }
  });
  async function seed() {
    return committed(async (m) => {
      const buyer = randomUUID(), sellerUser = randomUUID(), seller = randomUUID(), category = randomUUID();
      const product = randomUUID(), variant = randomUUID(), warehouse = randomUUID(), cart = randomUUID(), line = randomUUID();
      for (const id of [buyer,sellerUser]) await m.query('INSERT INTO users (id,phone,"isActive") VALUES ($1,$2,true)',
        [id, '+99890' + randomInt(1_000_000, 9_999_999)]);
      await m.query("INSERT INTO seller_profiles (id,user_id,business_name,approval_status,seller_status) VALUES ($1,$2,'Seller','approved','active')", [seller,sellerUser]);
      await m.query('INSERT INTO categories (id,is_active) VALUES ($1,true)', [category]);
      await m.query("INSERT INTO products (id,seller_id,category_id,name,status) VALUES ($1,$2,$3,'Product','approved')", [product,seller,category]);
      await m.query("INSERT INTO product_variants (id,product_id,name,sku,price_uzs,stock,inventory_source) VALUES ($1,$2,'Variant',$3,100,10,'warehouse')", [variant,product,variant]);
      await m.query("INSERT INTO warehouses (id,seller_id,name,address,latitude,longitude) VALUES ($1,$2,'W','Address',41,69)", [warehouse,seller]);
      await m.query('INSERT INTO warehouse_inventories (warehouse_id,variant_id,on_hand_quantity) VALUES ($1,$2,10)', [warehouse,variant]);
      await m.query('INSERT INTO carts (id,user_id) VALUES ($1,$2)', [cart,buyer]);
      await m.query('INSERT INTO cart_items (id,cart_id,variant_id,quantity) VALUES ($1,$2,$3,2)', [line,cart,variant]);
      return { buyer, address: randomUUID(), line, variant };
    });
  }
  it('stores owned immutable evidence without reserving stock', async () => {
    const fixture = await seed();
    const quote = await service().create(fixture.buyer, fixture.address);
    expect(quote.grand_total_amount).toBe('190');
    expect(quote.items).toHaveLength(1);
    expect(quote.items[0].cart_item_id).toBe(fixture.line);
    expect(quote.shipments[0].allocations).toHaveLength(1);
    await expect(service().getOwned(randomUUID(), quote.id as string)).rejects.toBeInstanceOf(NotFoundException);
    const [counts] = await scoped.query('SELECT count(*)::int AS n FROM inventory_reservation_items WHERE variant_id=$1', [fixture.variant]);
    expect(counts.n).toBe(0);
    await expect(committed((m) => new AddCheckoutQuotePolicySnapshot1796310000000().down(m.queryRunner!)))
      .rejects.toThrow('Cannot remove recorded quote policy evidence');
  });
  it('prices only the requested selection while retaining every cart line', async () => {
    const fixture = await seed();
    const second = randomUUID(), variant = randomUUID();
    await committed(async (m) => {
      const [base] = await m.query('SELECT v.product_id,c.id AS cart_id,b.warehouse_id FROM product_variants v ' +
        'JOIN cart_items i ON i.variant_id=v.id JOIN carts c ON c.id=i.cart_id ' +
        'JOIN warehouse_inventories b ON b.variant_id=v.id WHERE v.id=$1', [fixture.variant]);
      await m.query("INSERT INTO product_variants (id,product_id,name,sku,price_uzs,stock,inventory_source) VALUES ($1,$2,'Second',$1::uuid::text,100,10,'warehouse')", [variant,base.product_id]);
      await m.query('INSERT INTO warehouse_inventories (warehouse_id,variant_id,on_hand_quantity) VALUES ($1,$2,10)', [base.warehouse_id,variant]);
      await m.query('INSERT INTO cart_items (id,cart_id,variant_id,quantity) VALUES ($1,$2,$3,2)', [second,base.cart_id,variant]);
    });
    const quote = await service().create(fixture.buyer, fixture.address, [], [fixture.line]);
    expect(quote.items).toHaveLength(2);
    expect(quote.selected_cart_item_ids).toEqual([fixture.line]);
    expect(quote.grand_total_amount).toBe('190');
    expect(quote.shipments[0].allocations).toHaveLength(1);
    await expect(service().create(fixture.buyer, fixture.address, [], [randomUUID()])).rejects.toThrow();
  });
  it('rejects unconfigured policies and overallocated plans without writing a quote', async () => {
    const fixture = await seed();
    await expect(service(new UnconfiguredQuoteCalculationPolicy()).create(fixture.buyer, fixture.address))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
    class Overallocated extends FixtureQuotePolicy {
      async calculate(input: QuoteCalculationInput) {
        const result = await super.calculate(input);
        result.shipments[0].allocations[0].quantity = 11;
        return result;
      }
    }
    await expect(service(new Overallocated()).create(fixture.buyer, fixture.address)).rejects.toBeInstanceOf(ServiceUnavailableException);
    const [count] = await scoped.query('SELECT count(*)::int AS n FROM checkout_quotes WHERE buyer_user_id=$1', [fixture.buyer]);
    expect(count.n).toBe(0);
  });
});
