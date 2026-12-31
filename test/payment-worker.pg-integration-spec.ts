import { randomInt, randomUUID } from 'node:crypto';
import type { DataSource, EntityManager, QueryRunner } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AddCheckoutScopedTargets1796250000000 } from '../src/database/migrations/1796250000000-AddCheckoutScopedTargets.js';
import { CreateCheckoutQuoteEvidence1796260000000 } from '../src/database/migrations/1796260000000-CreateCheckoutQuoteEvidence.js';
import { CreateCheckoutClaimsAndParentOrders1796270000000 } from '../src/database/migrations/1796270000000-CreateCheckoutClaimsAndParentOrders.js';
import { CreateSellerOrdersAndOrderItems1796280000000 } from '../src/database/migrations/1796280000000-CreateSellerOrdersAndOrderItems.js';
import { CreateInventoryReservations1796290000000 } from '../src/database/migrations/1796290000000-CreateInventoryReservations.js';
import { CreatePaymentAndOutboxFoundation1796300000000 } from '../src/database/migrations/1796300000000-CreatePaymentAndOutboxFoundation.js';
import { AddCheckoutQuotePolicySnapshot1796310000000 } from '../src/database/migrations/1796310000000-AddCheckoutQuotePolicySnapshot.js';
import { CreateLatePaymentRefunds1796320000000 } from '../src/database/migrations/1796320000000-CreateLatePaymentRefunds.js';
import { CheckoutOrchestrationService } from '../src/modules/checkout/checkout-orchestration.service.js';
import { CheckoutValidationService } from '../src/modules/checkout/checkout-validation.service.js';
import { CheckoutPolicy } from '../src/modules/checkout/checkout-policy.js';
import type { CheckoutPolicyInput, CheckoutPolicyResult } from '../src/modules/checkout/checkout-policy.js';
import { InventoryReservationService } from '../src/modules/inventory/reservations/inventory-reservation.service.js';
import { InventoryReservationReader } from '../src/modules/inventory/reservations/inventory-reservation.reader.js';
import { OrderProjectionService } from '../src/modules/orders/order-projection.service.js';
import { PaymentExpiryService } from '../src/modules/orders/payment-expiry.service.js';
import { OutboxService } from '../src/modules/outbox/outbox.service.js';
import { PaymentWorkerService } from '../src/modules/payments/payment-worker.service.js';
import { PaymentWorkerStateService } from '../src/modules/payments/payment-worker-state.service.js';
import { LateRefundService, RefundProviderRegistry } from '../src/modules/payments/late-refund.service.js';
import type { RefundProviderAdapter, RefundRequest, RefundResult } from '../src/modules/payments/late-refund.service.js';
import { PaymentProviderRegistry, PaymentWorkerOptions } from '../src/modules/payments/payment-provider.js';
import type { PaymentProviderAdapter, PaymentProviderRequest, PaymentProviderResult } from '../src/modules/payments/payment-provider.js';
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

describe('Payment worker', () => {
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
        new AddCheckoutQuotePolicySnapshot1796310000000(), new CreateLatePaymentRefunds1796320000000()]) await migration.up(runner);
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
  async function makeOrder() {
    const { fixture, body } = await command();
    const consent = await consentService().create(fixture.buyer,body);
    const checkout = new CheckoutOrchestrationService(scoped,new CheckoutValidationService(),new FixtureCheckoutPolicy(),
      new InventoryReservationService(),new OrderProjectionService(),new OutboxService(scoped));
    const order = await checkout.checkout({ buyerUserId: fixture.buyer, quoteId: body.quoteId, consentId: consent.id,
      idempotencyKey: 'worker', selectedCartItemIds: body.selectedCartItemIds });
    const [attempt] = await scoped.query('SELECT id FROM payment_attempts WHERE parent_order_id=$1', [order.parentOrderId]);
    return { parent: order.parentOrderId, attempt: attempt.id as string };
  }
  class FixtureProvider implements PaymentProviderAdapter {
    initCalls = 0;
    lookupCalls = 0;
    initKind: 'pending' | 'succeeded' | 'failed' | 'unknown' | 'throw' = 'pending';
    lookupKinds: Array<'pending' | 'succeeded' | 'failed' | 'unknown' | 'mismatch'> = ['succeeded'];
    private result(request: PaymentProviderRequest, kind: 'pending' | 'succeeded' | 'failed' | 'unknown' | 'mismatch'): PaymentProviderResult {
      if (kind === 'unknown') return { kind: 'unknown' };
      return { kind: kind === 'mismatch' ? 'succeeded' : kind, attemptId: request.attemptId,
        amount: kind === 'mismatch' ? '1' : request.amount, currency: request.currency, transactionId: 'tx-' + request.attemptId };
    }
    async initiate(request: PaymentProviderRequest, _signal: AbortSignal): Promise<PaymentProviderResult> {
      this.initCalls++;
      if (this.initKind === 'throw') throw new Error('provider timeout');
      return this.result(request,this.initKind);
    }
    async lookup(request: PaymentProviderRequest, _signal: AbortSignal): Promise<PaymentProviderResult> {
      this.lookupCalls++;
      return this.result(request,this.lookupKinds.shift() ?? 'unknown');
    }
  }
  class Registry extends PaymentProviderRegistry {
    constructor(private readonly adapter: FixtureProvider, private readonly enabled = true) { super(); }
    get configured() { return this.enabled; }
    get(provider: string) { return provider === 'test' ? this.adapter : undefined; }
  }
  function worker(provider: FixtureProvider, enabled = true) {
    const outbox = new OutboxService(scoped);
    const options = new PaymentWorkerOptions();
    const state = new PaymentWorkerStateService(scoped,outbox,new InventoryReservationService(),new OrderProjectionService(),options);
    return { worker: new PaymentWorkerService(scoped,outbox,state,new Registry(provider,enabled),options), state, outbox };
  }
  async function status(parent: string) {
    const [row] = await scoped.query('SELECT p.order_status,p.payment_status,a.status AS attempt_status,c.state AS claim_state,' +
      '(SELECT status FROM inventory_reservations WHERE parent_order_id=p.id LIMIT 1) AS reservation_status,' +
      '(SELECT fulfillment_status FROM seller_orders WHERE parent_order_id=p.id LIMIT 1) AS seller_status ' +
      'FROM parent_orders p JOIN payment_attempts a ON a.parent_order_id=p.id JOIN checkout_claims c ON c.id=p.checkout_claim_id WHERE p.id=$1', [parent]);
    return row;
  }
  async function expire(parent: string) {
    await committed(async (m) => {
      // Only the isolated test schema is modified to simulate the passage of 15 minutes.
      await m.query('ALTER TABLE parent_orders DISABLE TRIGGER protect_history');
      await m.query("UPDATE parent_orders SET created_at=statement_timestamp()-interval '16 minutes',payment_expires_at=statement_timestamp()-interval '1 minute' WHERE id=$1", [parent]);
      await m.query('ALTER TABLE parent_orders ENABLE TRIGGER protect_history');
    });
  }
  async function readyReconcile() {
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE event_type='payment.reconcile' AND status='ready'"));
  }
  afterEach(async () => {
    // Keep unresolved fixture jobs from competing with the next test.
    await committed((m) => m.query("UPDATE outbox_events SET status='dead_letter',dead_letter_at=clock_timestamp()," +
      "lease_token=NULL,lease_owner=NULL,lease_until=NULL,next_retry_at=NULL,error_category='test_cleanup' " +
      "WHERE status IN ('ready','leased')"));
  });
  it('initiates once and confirms the order and reservation after lookup', async () => {
    const order = await makeOrder();
    const provider = new FixtureProvider();
    const service = worker(provider).worker;
    expect(await service.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    expect(await status(order.parent)).toMatchObject({ payment_status: 'processing', attempt_status: 'pending', claim_state: 'completed' });
    expect(await service.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    expect(await status(order.parent)).toMatchObject({ order_status: 'in_progress', payment_status: 'paid',
      attempt_status: 'succeeded', reservation_status: 'confirmed', seller_status: 'awaiting_seller_confirmation' });
    expect([provider.initCalls,provider.lookupCalls]).toEqual([1,1]);
    expect(await service.runBatch('test',1)).toEqual({ claimed: 0, errors: 0 });
  });
  it('serializes parallel workers and accepts a verified immediate success', async () => {
    const order = await makeOrder();
    const provider = new FixtureProvider();
    provider.initKind = 'succeeded';
    const first = worker(provider).worker, second = worker(provider).worker;
    const results = await Promise.all([first.runBatch('first',1),second.runBatch('second',1)]);
    expect(results.reduce((n,r) => n+r.claimed,0)).toBe(1);
    expect(results.reduce((n,r) => n+r.errors,0)).toBe(0);
    expect([provider.initCalls,provider.lookupCalls]).toEqual([1,0]);
    expect(await status(order.parent)).toMatchObject({ payment_status: 'paid', reservation_status: 'confirmed' });
  });
  it('records a definitive failure without confirming inventory', async () => {
    const order = await makeOrder();
    const provider = new FixtureProvider();
    provider.initKind = 'failed';
    await worker(provider).worker.runBatch('test',1);
    expect(await status(order.parent)).toMatchObject({ payment_status: 'failed', attempt_status: 'failed',
      claim_state: 'completed', reservation_status: 'payment_pending' });
    await expire(order.parent);
    expect(await committed((m) => new InventoryReservationReader().expiredPaymentCandidates(m, 1000))).toContain(order.parent);
  });
  it('dead-letters exhausted reconciliation without marking the payment failed', async () => {
    const order = await makeOrder();
    const provider = new FixtureProvider();
    provider.initKind = 'unknown';
    provider.lookupKinds = ['unknown'];
    const service = worker(provider).worker;
    await service.runBatch('test',1);
    await committed((m) => m.query("UPDATE outbox_events SET attempts=19 WHERE aggregate_id=$1 AND event_type='payment.reconcile'", [order.parent]));
    await service.runBatch('test',1);
    expect(await status(order.parent)).toMatchObject({ payment_status: 'reconciliation_required',
      attempt_status: 'unknown_reconciliation', claim_state: 'processing' });
    const [event] = await scoped.query("SELECT status,error_category FROM outbox_events WHERE aggregate_id=$1 AND event_type='payment.reconcile'", [order.parent]);
    expect(event).toMatchObject({ status: 'dead_letter', error_category: 'reconcile_exhausted' });
    expect(provider.initCalls).toBe(1);
    await expire(order.parent);
    expect(await committed((m) => new InventoryReservationReader().expiredPaymentCandidates(m, 1000))).toContain(order.parent);
  });
  it('reconciles a timeout without issuing a second charge', async () => {
    const order = await makeOrder();
    const provider = new FixtureProvider();
    provider.initKind = 'throw';
    provider.lookupKinds = ['unknown','succeeded'];
    const service = worker(provider).worker;
    await service.runBatch('test',1);
    expect(await status(order.parent)).toMatchObject({ payment_status: 'reconciliation_required',
      attempt_status: 'unknown_reconciliation', claim_state: 'processing' });
    await service.runBatch('test',1);
    await readyReconcile();
    await service.runBatch('test',1);
    expect(await status(order.parent)).toMatchObject({ payment_status: 'paid', attempt_status: 'succeeded' });
    expect([provider.initCalls,provider.lookupCalls]).toEqual([1,2]);
  });
  it('rejects mismatched success and keeps the reservation pending', async () => {
    const order = await makeOrder();
    const provider = new FixtureProvider();
    provider.initKind = 'unknown';
    provider.lookupKinds = ['mismatch'];
    const service = worker(provider).worker;
    await service.runBatch('test',1);
    await service.runBatch('test',1);
    expect(await status(order.parent)).toMatchObject({ payment_status: 'reconciliation_required',
      attempt_status: 'unknown_reconciliation', reservation_status: 'payment_pending' });
  });
  it('uses lookup after a crash following the durable start marker', async () => {
    const order = await makeOrder();
    const provider = new FixtureProvider();
    provider.lookupKinds = ['unknown'];
    const services = worker(provider);
    const [lease] = await services.outbox.claim('crashed',1,60,['payment.init']);
    expect((await services.state.begin(lease,order.attempt)).action).toBe('initiate');
    await committed((m) => m.query("UPDATE outbox_events SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1", [lease.id]));
    await services.worker.runBatch('recovery',1);
    expect([provider.initCalls,provider.lookupCalls]).toEqual([0,1]);
    expect(await status(order.parent)).toMatchObject({ attempt_status: 'unknown_reconciliation' });
  });
  it('does not reopen an expired order on late success', async () => {
    const order = await makeOrder();
    const provider = new FixtureProvider();
    const service = worker(provider).worker;
    await service.runBatch('test',1);
    await expire(order.parent);
    await service.runBatch('test',1);
    expect(await status(order.parent)).toMatchObject({ order_status: 'awaiting_payment', payment_status: 'reconciliation_required',
      attempt_status: 'succeeded', reservation_status: 'payment_pending', seller_status: 'awaiting_payment' });
    const events = await scoped.query('SELECT event_type FROM outbox_events WHERE aggregate_id=$1 ORDER BY event_type', [order.parent]);
    expect(events.map((e: { event_type: string }) => e.event_type)).toContain('payment.refund_required');
    expect(events.map((e: { event_type: string }) => e.event_type)).toContain('order.payment_expiry');
  });
  it('does not initiate after the deadline or claim unrelated events', async () => {
    const order = await makeOrder();
    await expire(order.parent);
    const provider = new FixtureProvider();
    const disabled = worker(provider,false).worker;
    expect(await disabled.runBatch('disabled',1)).toEqual({ claimed: 0, errors: 0 });
    const outbox = new OutboxService(scoped);
    await committed((m) => outbox.enqueue(m,{ eventType: 'other.event', aggregateType: 'parent_order',
      aggregateId: order.parent, aggregateVersion: 1, idempotencyKey: 'other:' + order.parent }));
    await worker(provider).worker.runBatch('test',1);
    expect(provider.initCalls).toBe(0);
    expect(await status(order.parent)).toMatchObject({ attempt_status: 'cancelled' });
    const [other] = await scoped.query("SELECT status FROM outbox_events WHERE idempotency_key=$1", ['other:' + order.parent]);
    expect(other.status).toBe('ready');
  });
  function expiry() {
    return new PaymentExpiryService(scoped,new InventoryReservationReader(),new InventoryReservationService(),
      new OrderProjectionService(),new OutboxService(scoped));
  }
  it('expires once under parallel workers and releases only reserved stock', async () => {
    const order = await makeOrder();
    await expire(order.parent);
    const results = await Promise.all([expiry().expire(order.parent),expiry().expire(order.parent)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await status(order.parent)).toMatchObject({ order_status: 'cancelled', payment_status: 'expired',
      attempt_status: 'cancelled', reservation_status: 'expired', seller_status: 'cancelled', claim_state: 'completed' });
    const [item] = await scoped.query('SELECT remaining_quantity,released_quantity,reserved_quantity FROM inventory_reservation_items i ' +
      'JOIN inventory_reservations r ON r.id=i.reservation_id WHERE r.parent_order_id=$1', [order.parent]);
    expect(item.remaining_quantity).toBe(0);
    expect(item.released_quantity).toBe(item.reserved_quantity);
  });
  it('never expires a paid order', async () => {
    const order = await makeOrder();
    const provider = new FixtureProvider();
    provider.initKind = 'succeeded';
    await worker(provider).worker.runBatch('test',1);
    expect(await expiry().expire(order.parent)).toBe(false);
    expect(await status(order.parent)).toMatchObject({ payment_status: 'paid', reservation_status: 'confirmed' });
  });
  class FixtureRefundProvider implements RefundProviderAdapter {
    initCalls = 0;
    lookupCalls = 0;
    async initiate(_request: RefundRequest, _signal: AbortSignal): Promise<RefundResult> {
      this.initCalls++;
      throw new Error('ambiguous refund');
    }
    async lookup(request: RefundRequest, _signal: AbortSignal): Promise<RefundResult> {
      this.lookupCalls++;
      return { kind: 'succeeded', refundId: request.refundId, amount: request.amount, currency: request.currency,
        paymentTransactionId: request.paymentTransactionId, providerRefundId: 'refund-' + request.refundId };
    }
  }
  class RefundRegistry extends RefundProviderRegistry {
    constructor(private readonly adapter: FixtureRefundProvider, private readonly enabled = true) { super(); }
    get configured() { return this.enabled; }
    get(provider: string) { return provider === 'test' ? this.adapter : undefined; }
  }
  it('refunds a late capture through lookup after an ambiguous refund without a second initiation', async () => {
    const order = await makeOrder();
    const payment = worker(new FixtureProvider()).worker;
    await payment.runBatch('test',1);
    await expire(order.parent);
    expect(await expiry().expire(order.parent)).toBe(true);
    expect(await status(order.parent)).toMatchObject({ order_status: 'cancelled', payment_status: 'reconciliation_required',
      reservation_status: 'expired' });
    await payment.runBatch('test',1);
    const adapter = new FixtureRefundProvider();
    const outbox = new OutboxService(scoped);
    const disabled = new LateRefundService(scoped,outbox,new RefundRegistry(adapter,false));
    expect(await disabled.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    expect(await disabled.runBatch('test',1)).toEqual({ claimed: 0, errors: 0 });
    const refunds = new LateRefundService(scoped,outbox,new RefundRegistry(adapter));
    expect(await refunds.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' " +
      "WHERE aggregate_id=$1 AND event_type='refund.execute' AND status='ready'", [order.parent]));
    expect(await refunds.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    expect([adapter.initCalls,adapter.lookupCalls]).toEqual([1,1]);
    expect(await status(order.parent)).toMatchObject({ order_status: 'cancelled', payment_status: 'refunded',
      reservation_status: 'expired', seller_status: 'cancelled' });
    const [refund] = await scoped.query('SELECT r.status,r.amount,a.status AS attempt_status,count(i.order_item_id) AS items ' +
      'FROM refunds r JOIN refund_attempts a ON a.refund_id=r.id JOIN refund_items i ON i.refund_id=r.id ' +
      'WHERE r.parent_order_id=$1 GROUP BY r.id,a.id', [order.parent]);
    expect(refund).toMatchObject({ status: 'succeeded', attempt_status: 'succeeded', items: '1' });
  });
  it('waits for expiry when the late refund event arrives first', async () => {
    const order = await makeOrder();
    const payment = worker(new FixtureProvider()).worker;
    await payment.runBatch('test',1);
    await expire(order.parent);
    await payment.runBatch('test',1);
    const refunds = new LateRefundService(scoped,new OutboxService(scoped),new RefundRegistry(new FixtureRefundProvider(),false));
    expect(await refunds.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    const [before] = await scoped.query('SELECT count(*) AS n FROM refunds WHERE parent_order_id=$1', [order.parent]);
    expect(before.n).toBe('0');
    expect(await expiry().expire(order.parent)).toBe(true);
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' " +
      "WHERE aggregate_id=$1 AND event_type='payment.refund_required' AND status='ready'", [order.parent]));
    expect(await refunds.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    const [after] = await scoped.query('SELECT count(*) AS n FROM refunds WHERE parent_order_id=$1', [order.parent]);
    expect(after.n).toBe('1');
  });
});
