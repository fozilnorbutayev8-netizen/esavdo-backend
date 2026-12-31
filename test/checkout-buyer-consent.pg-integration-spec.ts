import { randomInt, randomUUID } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { DataSource, EntityManager, QueryRunner } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AddCheckoutScopedTargets1796250000000 } from '../src/database/migrations/1796250000000-AddCheckoutScopedTargets.js';
import { CreateCheckoutQuoteEvidence1796260000000 } from '../src/database/migrations/1796260000000-CreateCheckoutQuoteEvidence.js';
import { CreateCheckoutClaimsAndParentOrders1796270000000 } from '../src/database/migrations/1796270000000-CreateCheckoutClaimsAndParentOrders.js';
import { CreateSellerOrdersAndOrderItems1796280000000 } from '../src/database/migrations/1796280000000-CreateSellerOrdersAndOrderItems.js';
import { CreateInventoryReservations1796290000000 } from '../src/database/migrations/1796290000000-CreateInventoryReservations.js';
import { CreatePaymentAndOutboxFoundation1796300000000 } from '../src/database/migrations/1796300000000-CreatePaymentAndOutboxFoundation.js';
import { AddCheckoutQuotePolicySnapshot1796310000000 } from '../src/database/migrations/1796310000000-AddCheckoutQuotePolicySnapshot.js';
import { CheckoutOrchestrationService } from '../src/modules/checkout/checkout-orchestration.service.js';
import { CheckoutValidationService } from '../src/modules/checkout/checkout-validation.service.js';
import { CheckoutPolicy } from '../src/modules/checkout/checkout-policy.js';
import type { CheckoutPolicyInput, CheckoutPolicyResult } from '../src/modules/checkout/checkout-policy.js';
import { InventoryReservationService } from '../src/modules/inventory/reservations/inventory-reservation.service.js';
import { OrderProjectionService } from '../src/modules/orders/order-projection.service.js';
import { OutboxService } from '../src/modules/outbox/outbox.service.js';
import { CheckoutConsentService } from '../src/modules/checkout/checkout-consent.service.js';
import { CheckoutQuoteService } from '../src/modules/checkout/checkout-quote.service.js';
import { QuoteSnapshotReader } from '../src/modules/checkout/quote-snapshot.reader.js';
import { QuoteCalculationPolicy } from '../src/modules/checkout/quote-policy.js';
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

describe('Checkout buyer consent persistence', () => {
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
  function consentService() { return new CheckoutConsentService(scoped); }
  async function command() {
    const fixture = await seed();
    const quote = await service().create(fixture.buyer, fixture.address);
    return { fixture, quote, body: {
      quoteId: quote.id as string, quoteHash: quote.payload_hash as string, accept: true as const,
      selectedCartItemIds: [fixture.line], acceptedShipmentPlan: quote.shipments.map((s) => ({
        quoteShipmentId: s.id as string, deliveryFee: s.delivery_fee as string,
      })),
    } };
  }
  it('connects a generated quote and consent to the atomic checkout', async () => {
    class FixtureCheckoutPolicy extends CheckoutPolicy {
      async revalidate(_manager: EntityManager, input: CheckoutPolicyInput): Promise<CheckoutPolicyResult> {
        return {
          publicOrderNumber: 'P-' + input.parentOrderId, paymentProvider: 'test',
          addressSnapshot: input.quote.delivery_address_snapshot,
          items: new Map(input.items.map((i) => [i.id, {
            unitPrice: '100', marketplaceDiscount: '10', sellerDiscount: '5', discountInputs: {},
            attributesSnapshot: i.attributes_snapshot, discountAllocation: {}, returnPolicy: {}, pricingVersion: 'test',
          }])),
          shipments: new Map(input.shipments.map((s) => [s.id, {
            deliveryFee: s.delivery_fee, tariffVersion: s.tariff_version, routeVersion: s.route_version,
          }])),
          sellers: new Map([...input.sellerOrderIds].map(([seller,id]) => [seller, {
            orderNumber: 'S-' + id, commissionRateBps: 500, commissionPolicyVersion: 'test', taxAmount: null,
          }])),
        };
      }
    }
    const { fixture, body } = await command();
    const consent = await consentService().create(fixture.buyer,body);
    const checkout = new CheckoutOrchestrationService(scoped,new CheckoutValidationService(),new FixtureCheckoutPolicy(),
      new InventoryReservationService(),new OrderProjectionService(),new OutboxService(scoped));
    const result = await checkout.checkout({ buyerUserId: fixture.buyer, quoteId: body.quoteId, consentId: consent.id,
      idempotencyKey: 'end-to-end', selectedCartItemIds: body.selectedCartItemIds });
    const [order] = await scoped.query('SELECT grand_total_amount FROM parent_orders WHERE id=$1', [result.parentOrderId]);
    expect(order.grand_total_amount).toBe('190');
    const [counts] = await scoped.query('SELECT (SELECT count(*)::int FROM inventory_reservations WHERE parent_order_id=$1) AS holds,' +
      '(SELECT count(*)::int FROM outbox_events WHERE aggregate_id=$1) AS events,' +
      '(SELECT count(*)::int FROM cart_items WHERE id=$2) AS cart', [result.parentOrderId,fixture.line]);
    expect(counts).toEqual({ holds: 1, events: 1, cart: 0 });
  });
  it('records explicit price and delivery evidence once under concurrent retries', async () => {
    const { fixture, body } = await command();
    const consents = consentService();
    const [a,b] = await Promise.all([consents.create(fixture.buyer,body), consents.create(fixture.buyer,body)]);
    expect(a.id).toBe(b.id);
    expect(a.consent_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(a.selected_cart_item_ids).toEqual([fixture.line]);
    expect(a.items[0].accepted_unit_price).toBe('100');
    expect(a.accepted_shipment_plan).toEqual(body.acceptedShipmentPlan);
    await expect(consents.getOwned(randomUUID(),a.id)).rejects.toBeInstanceOf(NotFoundException);
    expect((await consents.getOwned(fixture.buyer,a.id)).id).toBe(a.id);
    const [count] = await scoped.query('SELECT count(*)::int AS n FROM checkout_consents WHERE quote_id=$1', [body.quoteId]);
    expect(count.n).toBe(1);
  });
  it('rejects altered hashes, prices, selections and foreign ownership', async () => {
    const { fixture, body } = await command();
    const consents = consentService();
    await expect(consents.create(randomUUID(),body)).rejects.toBeInstanceOf(NotFoundException);
    await expect(consents.create(fixture.buyer,{ ...body, quoteHash: '0'.repeat(64) })).rejects.toBeInstanceOf(ConflictException);
    await expect(consents.create(fixture.buyer,{ ...body, selectedCartItemIds: [randomUUID()] })).rejects.toBeInstanceOf(ConflictException);
    await expect(consents.create(fixture.buyer,{ ...body, acceptedShipmentPlan: [
      { ...body.acceptedShipmentPlan[0], deliveryFee: '6' },
    ] })).rejects.toBeInstanceOf(ConflictException);
    const [count] = await scoped.query('SELECT count(*)::int AS n FROM checkout_consents WHERE quote_id=$1', [body.quoteId]);
    expect(count.n).toBe(0);
  });
  it('rejects changed carts and expired quotes without recording consent', async () => {
    const { fixture, body } = await command();
    await committed((m) => m.query('UPDATE cart_items SET quantity=3 WHERE id=$1', [fixture.line]));
    await expect(consentService().create(fixture.buyer,body)).rejects.toBeInstanceOf(ConflictException);
    const expiredId = randomUUID();
    await committed((m) => m.query('INSERT INTO checkout_quotes (id,buyer_user_id,cart_fingerprint,currency,calculation_version,payload_hash,' +
      'delivery_address_snapshot,policy_snapshot,items_subtotal_amount,discount_amount,delivery_amount,tax_amount,grand_total_amount,created_at,expires_at) ' +
      "SELECT $1,buyer_user_id,cart_fingerprint,currency,calculation_version,payload_hash,delivery_address_snapshot,policy_snapshot," +
      "items_subtotal_amount,discount_amount,delivery_amount,tax_amount,grand_total_amount,now()-interval '20 minutes',now()-interval '10 minutes' " +
      'FROM checkout_quotes WHERE id=$2', [expiredId,body.quoteId]));
    await expect(consentService().create(fixture.buyer,{ ...body, quoteId: expiredId })).rejects.toBeInstanceOf(ConflictException);
  });
});
