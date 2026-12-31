import { randomInt, randomUUID } from 'node:crypto';
import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import type { DataSource, EntityManager, QueryRunner } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AddCheckoutScopedTargets1796250000000 } from '../src/database/migrations/1796250000000-AddCheckoutScopedTargets.js';
import { CreateCheckoutQuoteEvidence1796260000000 } from '../src/database/migrations/1796260000000-CreateCheckoutQuoteEvidence.js';
import { CreateCheckoutClaimsAndParentOrders1796270000000 } from '../src/database/migrations/1796270000000-CreateCheckoutClaimsAndParentOrders.js';
import { CreateSellerOrdersAndOrderItems1796280000000 } from '../src/database/migrations/1796280000000-CreateSellerOrdersAndOrderItems.js';
import { CreateInventoryReservations1796290000000 } from '../src/database/migrations/1796290000000-CreateInventoryReservations.js';
import { AddCheckoutQuotePolicySnapshot1796310000000 } from '../src/database/migrations/1796310000000-AddCheckoutQuotePolicySnapshot.js';
import { CreatePaymentAndOutboxFoundation1796300000000 } from '../src/database/migrations/1796300000000-CreatePaymentAndOutboxFoundation.js';
import { CheckoutOrchestrationService } from '../src/modules/checkout/checkout-orchestration.service.js';
import { CheckoutValidationService } from '../src/modules/checkout/checkout-validation.service.js';
import { checkoutCartFingerprint } from '../src/modules/checkout/checkout-cart-fingerprint.js';
import { CheckoutPolicy, UnconfiguredCheckoutPolicy } from '../src/modules/checkout/checkout-policy.js';
import type { CheckoutPolicyInput, CheckoutPolicyResult } from '../src/modules/checkout/checkout-policy.js';
import { InventoryReservationService } from '../src/modules/inventory/reservations/inventory-reservation.service.js';
import { OrderProjectionService } from '../src/modules/orders/order-projection.service.js';
import { OutboxService } from '../src/modules/outbox/outbox.service.js';
import { initializeCartTestDatabase } from './cart-test-data-source.js';

// Test-only policy. Production remains unconfigured until marketplace rules are approved.
class FixturePolicy extends CheckoutPolicy {
  async revalidate(_manager: EntityManager, input: CheckoutPolicyInput): Promise<CheckoutPolicyResult> {
    return {
      publicOrderNumber: 'P-' + input.parentOrderId, paymentProvider: 'test',
      addressSnapshot: input.quote.delivery_address_snapshot,
      items: new Map(input.items.map((i) => [i.id, {
        unitPrice: String(input.variants.find((v) => v.id === i.variant_id)!.price_uzs),
        marketplaceDiscount: '10', sellerDiscount: '5', discountInputs: {},
        attributesSnapshot: {}, discountAllocation: { marketplace: '10', seller: '5' }, returnPolicy: { version: 'test' }, pricingVersion: 'test',
      }])),
      shipments: new Map(input.shipments.map((s) => [s.id, {
        deliveryFee: s.delivery_fee, tariffVersion: s.tariff_version, routeVersion: s.route_version,
      }])),
      sellers: new Map([...input.sellerOrderIds].map(([seller, id]) => [seller, {
        orderNumber: 'S-' + id, commissionRateBps: 500, commissionPolicyVersion: 'test', taxAmount: null,
      }])),
    };
  }
}

describe('Checkout orchestration', () => {
  let dataSource: DataSource;
  let scoped: DataSource;
  let outbox: OutboxService;
  let service: CheckoutOrchestrationService;
  const schema = 'checkout_' + randomUUID().replaceAll('-', '');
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
  function makeService(policy: CheckoutPolicy) {
    return new CheckoutOrchestrationService(scoped, new CheckoutValidationService(), policy,
      new InventoryReservationService(), new OrderProjectionService(), outbox);
  }
  beforeAll(async () => {
    dataSource = await initializeCartTestDatabase();
    await dataSource.query('CREATE SCHEMA "' + schema + '"');
    const runner = await transaction();
    try {
      for (const table of ['users','seller_profiles','products','product_variants','warehouses',
        'warehouse_inventories','categories','carts','cart_items']) {
        await runner.query('CREATE TABLE "' + schema + '".' + table + ' (LIKE public.' + table + ' INCLUDING ALL)');
      }
      for (const migration of [
        new AddCheckoutScopedTargets1796250000000(), new CreateCheckoutQuoteEvidence1796260000000(),
        new CreateCheckoutClaimsAndParentOrders1796270000000(), new CreateSellerOrdersAndOrderItems1796280000000(),
        new CreateInventoryReservations1796290000000(), new CreatePaymentAndOutboxFoundation1796300000000(), new AddCheckoutQuotePolicySnapshot1796310000000(),
      ]) await migration.up(runner);
      await runner.commitTransaction();
    } finally { await close(runner); }
    scoped = { transaction: (_isolation: string, fn: (m: EntityManager) => Promise<unknown>) => committed(fn) } as unknown as DataSource;
    outbox = new OutboxService(scoped);
    service = makeService(new FixturePolicy());
  }, 60_000);
  afterAll(async () => {
    if (dataSource?.isInitialized) {
      try { await dataSource.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE'); }
      finally { await dataSource.destroy(); }
    }
  });
  async function seed() {
    return committed(async (m) => {
      const buyer = randomUUID(), cart = randomUUID(), quote = randomUUID(), consent = randomUUID();
      const lines = Array.from({ length: 3 }, () => ({
        id: randomUUID(), variant_id: randomUUID(), quantity: 2, product: randomUUID(), seller: randomUUID(),
        warehouse: randomUUID(), quoteItem: randomUUID(), shipment: randomUUID(),
      }));
      const user = async (id: string) => m.query('INSERT INTO users (id,phone,"isActive") VALUES ($1,$2,true)',
        [id, '+99890' + randomInt(1_000_000, 9_999_999)]);
      await user(buyer);
      await m.query('INSERT INTO carts (id,user_id) VALUES ($1,$2)', [cart, buyer]);
      for (const l of lines) {
        const sellerUser = randomUUID(), category = randomUUID();
        await user(sellerUser);
        await m.query("INSERT INTO seller_profiles (id,user_id,business_name,approval_status,seller_status) VALUES ($1,$2,'Seller','approved','active')", [l.seller,sellerUser]);
        await m.query('INSERT INTO categories (id,is_active) VALUES ($1,true)', [category]);
        await m.query("INSERT INTO products (id,seller_id,category_id,name,status) VALUES ($1,$2,$3,'Product','approved')", [l.product,l.seller,category]);
        await m.query("INSERT INTO product_variants (id,product_id,name,sku,price_uzs,stock,inventory_source) VALUES ($1,$2,'Variant',$3,100,10,'warehouse')", [l.variant_id,l.product,l.variant_id]);
        await m.query("INSERT INTO warehouses (id,seller_id,name,address,latitude,longitude) VALUES ($1,$2,'W','Address',41,69)", [l.warehouse,l.seller]);
        await m.query('INSERT INTO warehouse_inventories (warehouse_id,variant_id,on_hand_quantity) VALUES ($1,$2,10)', [l.warehouse,l.variant_id]);
        await m.query('INSERT INTO cart_items (id,cart_id,variant_id,quantity) VALUES ($1,$2,$3,2)', [l.id,cart,l.variant_id]);
      }
      await m.query('INSERT INTO checkout_quotes (id,buyer_user_id,cart_fingerprint,currency,calculation_version,payload_hash,' +
        'delivery_address_snapshot,policy_snapshot,items_subtotal_amount,discount_amount,delivery_amount,grand_total_amount,expires_at) ' +
        "VALUES ($1,$2,$3,'UZS','test','quote-hash','{}',$4::jsonb,370,30,10,380,now()+interval '10 minutes')",
      [quote,buyer,checkoutCartFingerprint(lines),JSON.stringify({ version: 'test', sellerPolicies:
        Object.fromEntries(lines.map((l) => [l.seller, { commissionRateBps: 500, commissionPolicyVersion: 'test' }])),
        selectedCartItemIds: lines.slice(0,2).map((l) => l.id).sort() })]);
      for (const l of lines) {
        await m.query('INSERT INTO checkout_quote_items (id,quote_id,buyer_user_id,cart_item_id,product_id,variant_id,seller_profile_id,' +
          'requested_quantity,is_available,product_name_snapshot,variant_name_snapshot,sku_snapshot,attributes_snapshot,current_unit_price,' +
          'marketplace_discount_amount,seller_discount_amount,discount_inputs_snapshot,gross_line_amount,net_line_amount) ' +
          "VALUES ($1,$2,$3,$4,$5,$6,$7,2,true,'Product','Variant',$6::uuid::text,'{}',100,10,5,'{}',200,185)",
        [l.quoteItem,quote,buyer,l.id,l.product,l.variant_id,l.seller]);
        await m.query('INSERT INTO checkout_quote_shipments (id,quote_id,buyer_user_id,seller_profile_id,warehouse_id,delivery_mode,' +
          'road_distance_m,eta_value,eta_unit,route_provider,route_calculated_at,tariff_id,tariff_version,tariff_inputs_snapshot,delivery_fee,destination_snapshot) ' +
          "VALUES ($1,$2,$3,$4,$5,'seller_delivery',100,10,'minutes','test',now(),'tariff','v1','{}',5,'{}')",
        [l.shipment,quote,buyer,l.seller,l.warehouse]);
        await m.query('INSERT INTO checkout_quote_shipment_items (quote_shipment_id,quote_item_id,quote_id,seller_profile_id,quantity) VALUES ($1,$2,$3,$4,2)',
          [l.shipment,l.quoteItem,quote,l.seller]);
      }
      await m.query('INSERT INTO checkout_consents (id,quote_id,buyer_user_id,quote_hash,consent_hash,accepted_shipment_plan) ' +
        "VALUES ($1,$2,$3,'quote-hash','consent-hash',$4)",
      [consent,quote,buyer,JSON.stringify(lines.slice(0,2).map((l) => ({ quoteShipmentId: l.shipment, deliveryFee: '5' })))]);
      for (const [index,l] of lines.entries()) {
        await m.query('INSERT INTO checkout_consent_items (consent_id,quote_id,buyer_user_id,quote_item_id,selected,accepted_unit_price) VALUES ($1,$2,$3,$4,$5,$6)',
          [consent,quote,buyer,l.quoteItem,index < 2,index < 2 ? 100 : null]);
      }
      return { buyer, cart, quote, consent, lines, command: {
        buyerUserId: buyer, quoteId: quote, consentId: consent, idempotencyKey: 'key',
        selectedCartItemIds: lines.slice(0,2).map((l) => l.id),
      } };
    });
  }
  async function counts(buyer: string) {
    return committed(async (m) => (await m.query(
      'SELECT (SELECT count(*)::int FROM checkout_claims WHERE buyer_user_id=$1) AS claims,' +
      '(SELECT count(*)::int FROM parent_orders WHERE buyer_user_id=$1) AS orders,' +
      '(SELECT count(*)::int FROM payment_attempts a JOIN parent_orders p ON p.id=a.parent_order_id WHERE p.buyer_user_id=$1) AS attempts,' +
      '(SELECT count(*)::int FROM inventory_reservations r JOIN parent_orders p ON p.id=r.parent_order_id WHERE p.buyer_user_id=$1) AS reservations,' +
      '(SELECT count(*)::int FROM outbox_events e JOIN parent_orders p ON p.id=e.aggregate_id WHERE p.buyer_user_id=$1) AS events,' +
      '(SELECT count(*)::int FROM cart_items i JOIN carts c ON c.id=i.cart_id WHERE c.user_id=$1) AS cart',
      [buyer]))[0] as { claims: number; orders: number; attempts: number; reservations: number; events: number; cart: number });
  }
  it('commits once on concurrent retries and removes only selected lines', async () => {
    const fixture = await seed();
    const [a,b] = await Promise.all([service.checkout(fixture.command), service.checkout(fixture.command)]);
    expect(a.parentOrderId).toBe(b.parentOrderId);
    expect([a.replayed,b.replayed].sort((x,y) => Number(x) - Number(y))).toEqual([false,true]);
    expect(await counts(fixture.buyer)).toEqual({ claims: 1, orders: 1, attempts: 1, reservations: 2, events: 1, cart: 1 });
    await expect(service.checkout({ ...fixture.command, selectedCartItemIds: [fixture.lines[0].id] })).rejects.toBeInstanceOf(ConflictException);
    const [parent] = await committed((m) => m.query('SELECT grand_total_amount FROM parent_orders WHERE id=$1', [a.parentOrderId]));
    expect(parent.grand_total_amount).toBe('380');
  });
  it('rolls back all writes if outbox persistence fails, then permits a retry', async () => {
    const fixture = await seed();
    const spy = vi.spyOn(outbox, 'enqueue').mockRejectedValueOnce(new Error('outbox unavailable'));
    try { await expect(service.checkout(fixture.command)).rejects.toThrow('outbox unavailable'); }
    finally { spy.mockRestore(); }
    expect(await counts(fixture.buyer)).toEqual({ claims: 0, orders: 0, attempts: 0, reservations: 0, events: 0, cart: 3 });
    expect((await service.checkout(fixture.command)).replayed).toBe(false);
  });
  it('rejects stale cart and current price without leaving a claim', async () => {
    const cart = await seed();
    await committed((m) => m.query('UPDATE cart_items SET quantity=3 WHERE id=$1', [cart.lines[2].id]));
    await expect(service.checkout(cart.command)).rejects.toBeInstanceOf(ConflictException);
    expect((await counts(cart.buyer)).claims).toBe(0);
    const price = await seed();
    await committed((m) => m.query('UPDATE product_variants SET price_uzs=101 WHERE id=$1', [price.lines[0].variant_id]));
    await expect(service.checkout(price.command)).rejects.toBeInstanceOf(ConflictException);
    expect((await counts(price.buyer)).orders).toBe(0);
  });
  it('fails closed when policies are unconfigured or ownership differs', async () => {
    const fixture = await seed();
    await expect(makeService(new UnconfiguredCheckoutPolicy()).checkout(fixture.command)).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(service.checkout({ ...fixture.command, buyerUserId: randomUUID() })).rejects.toThrow();
    expect(await counts(fixture.buyer)).toEqual({ claims: 0, orders: 0, attempts: 0, reservations: 0, events: 0, cart: 3 });
  });
  it('rejects a changed commission or a selection that differs from the quote', async () => {
    class ChangedCommission extends FixturePolicy {
      async revalidate(m: EntityManager, input: CheckoutPolicyInput) {
        const current = await super.revalidate(m, input);
        current.sellers.get(input.items[0].seller_profile_id)!.commissionRateBps = 600;
        return current;
      }
    }
    const fixture = await seed();
    await expect(makeService(new ChangedCommission()).checkout(fixture.command)).rejects.toBeInstanceOf(ConflictException);
    await expect(service.checkout({ ...fixture.command, selectedCartItemIds: [fixture.lines[0].id] }))
      .rejects.toBeInstanceOf(ConflictException);
    expect(await counts(fixture.buyer)).toEqual({ claims: 0, orders: 0, attempts: 0, reservations: 0, events: 0, cart: 3 });
  });
  it('rolls back when a selected warehouse has insufficient stock', async () => {
    const fixture = await seed();
    await committed((m) => m.query('UPDATE warehouse_inventories SET on_hand_quantity=1 WHERE variant_id=$1', [fixture.lines[0].variant_id]));
    await expect(service.checkout(fixture.command)).rejects.toBeInstanceOf(ConflictException);
    expect(await counts(fixture.buyer)).toEqual({ claims: 0, orders: 0, attempts: 0, reservations: 0, events: 0, cart: 3 });
  });
  it('rejects changed address or delivery policy evidence', async () => {
    class ChangedPolicy extends FixturePolicy {
      async revalidate(m: EntityManager, input: CheckoutPolicyInput) {
        const current = await super.revalidate(m, input);
        current.addressSnapshot = { revision: 'changed' };
        return current;
      }
    }
    const fixture = await seed();
    await expect(makeService(new ChangedPolicy()).checkout(fixture.command)).rejects.toBeInstanceOf(ConflictException);
    expect((await counts(fixture.buyer)).claims).toBe(0);
    class ChangedDelivery extends FixturePolicy {
      async revalidate(m: EntityManager, input: CheckoutPolicyInput) {
        const current = await super.revalidate(m, input);
        current.shipments.get(input.shipments[0].id)!.deliveryFee = '6';
        return current;
      }
    }
    await expect(makeService(new ChangedDelivery()).checkout(fixture.command)).rejects.toBeInstanceOf(ConflictException);
    expect((await counts(fixture.buyer)).orders).toBe(0);
  });
  it('allows only one checkout when different keys race for the same cart', async () => {
    const fixture = await seed();
    const results = await Promise.allSettled([
      service.checkout(fixture.command), service.checkout({ ...fixture.command, idempotencyKey: 'other' }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect((await counts(fixture.buyer)).orders).toBe(1);
  });
});
