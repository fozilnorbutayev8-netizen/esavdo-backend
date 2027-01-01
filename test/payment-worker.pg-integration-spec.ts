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
import { AllowSellerCancellationRefunds1796330000000 } from '../src/database/migrations/1796330000000-AllowSellerCancellationRefunds.js';
import { CreateSellerDecisionAudit1796340000000 } from '../src/database/migrations/1796340000000-CreateSellerDecisionAudit.js';
import { CreateSellerPreparation1796350000000 } from '../src/database/migrations/1796350000000-CreateSellerPreparation.js';
import { CreateShipmentAllocation1796360000000 } from '../src/database/migrations/1796360000000-CreateShipmentAllocation.js';
import { AddShipmentDelivery1796370000000 } from '../src/database/migrations/1796370000000-AddShipmentDelivery.js';
import { CreateReturnRequests1796380000000 } from '../src/database/migrations/1796380000000-CreateReturnRequests.js';
import { AddReturnHandling1796390000000 } from '../src/database/migrations/1796390000000-AddReturnHandling.js';
import { AddReturnRefunds1796400000000 } from '../src/database/migrations/1796400000000-AddReturnRefunds.js';
import { CreateReturnDisputes1796410000000 } from '../src/database/migrations/1796410000000-CreateReturnDisputes.js';
import { CreateSellerLedger1796420000000 } from '../src/database/migrations/1796420000000-CreateSellerLedger.js';
import { AddSellerPayouts1796430000000 } from '../src/database/migrations/1796430000000-AddSellerPayouts.js';
import { CreateFiscalDocuments1796440000000 } from '../src/database/migrations/1796440000000-CreateFiscalDocuments.js';
import { CreateNotifications1796450000000 } from '../src/database/migrations/1796450000000-CreateNotifications.js';
import { CheckoutOrchestrationService } from '../src/modules/checkout/checkout-orchestration.service.js';
import { CheckoutValidationService } from '../src/modules/checkout/checkout-validation.service.js';
import { CheckoutPolicy } from '../src/modules/checkout/checkout-policy.js';
import type { CheckoutPolicyInput, CheckoutPolicyResult } from '../src/modules/checkout/checkout-policy.js';
import { InventoryReservationService } from '../src/modules/inventory/reservations/inventory-reservation.service.js';
import { InventoryReservationReader } from '../src/modules/inventory/reservations/inventory-reservation.reader.js';
import { OrderProjectionService } from '../src/modules/orders/order-projection.service.js';
import { PaymentExpiryService } from '../src/modules/orders/payment-expiry.service.js';
import { SellerOrderDecisionService } from '../src/modules/orders/seller-order-decision.service.js';
import { SellerPreparationService } from '../src/modules/orders/seller-preparation.service.js';
import { ShipmentAllocationService } from '../src/modules/orders/shipment-allocation.service.js';
import { CompletionClearance, DeliveryEvidenceReader, ShipmentDeliveryService, LedgerCompletionClearance, UnconfiguredCompletionClearance,
  UnconfiguredDeliveryEvidenceReader } from '../src/modules/orders/shipment-delivery.service.js';
import type { DeliveryEvidence } from '../src/modules/orders/shipment-delivery.service.js';
import { ReturnEligibilityPolicy, ReturnRequestService, UnconfiguredReturnEligibilityPolicy } from '../src/modules/orders/return-request.service.js';
import type { ReturnPolicyDecision } from '../src/modules/orders/return-request.service.js';
import { ReturnHandlingService } from '../src/modules/orders/return-handling.service.js';
import { DisputeResolutionReader, ReturnDisputeService, UnconfiguredDisputeResolutionReader } from '../src/modules/orders/return-dispute.service.js';
import type { DisputeResolution } from '../src/modules/orders/return-dispute.service.js';
import { ReturnRestockService } from '../src/modules/inventory/return-restock.service.js';
import { SellerPreparationPolicy, SellerPreparationSettingsService } from '../src/modules/orders/seller-preparation.policy.js';
import { OutboxService } from '../src/modules/outbox/outbox.service.js';
import { PaymentWorkerService } from '../src/modules/payments/payment-worker.service.js';
import { PaymentWorkerStateService } from '../src/modules/payments/payment-worker-state.service.js';
import { LateRefundService, RefundProviderRegistry } from '../src/modules/payments/late-refund.service.js';
import { ReturnRefundPolicy, ReturnRefundService, UnconfiguredReturnRefundPolicy } from '../src/modules/payments/return-refund.service.js';
import type { ReturnRefundInput, ReturnRefundQuote } from '../src/modules/payments/return-refund.service.js';
import { SellerLedgerPolicy, SellerLedgerService, UnconfiguredSellerLedgerPolicy } from '../src/modules/payments/seller-ledger.service.js';
import type { LedgerPolicyInput, LedgerQuote } from '../src/modules/payments/seller-ledger.service.js';
import { SellerPayoutPolicy, SellerPayoutProviders, SellerPayoutService, UnconfiguredSellerPayoutPolicy,
  UnconfiguredSellerPayoutProviders } from '../src/modules/payments/seller-payout.service.js';
import type { PayoutProvider, PayoutResult, PayoutTransfer } from '../src/modules/payments/seller-payout.service.js';
import { FiscalDocumentService, FiscalPolicy, FiscalProviders, UnconfiguredFiscalPolicy,
  UnconfiguredFiscalProviders } from '../src/modules/fiscal/fiscal-document.service.js';
import type { FiscalDecision, FiscalSource, FiscalProvider, FiscalRequest, FiscalResult } from '../src/modules/fiscal/fiscal-document.service.js';
import { CenterOnlyNotificationPreferences, NotificationCenterService, NotificationPreferences, NotificationProviders,
  UnconfiguredNotificationProviders } from '../src/modules/notifications/notification-center.service.js';
import type { NotificationProvider, NotificationMessage, NotificationResult, NotificationRoute } from '../src/modules/notifications/notification-center.service.js';
import { FinancialReportService } from '../src/modules/reporting/financial-report.service.js';
import { enqueueNotification } from '../src/modules/notifications/notification-events.js';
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
  constructor(private readonly freeSeller?: string, private readonly marketplace = false, private readonly split = false) { super(); }
  async calculate(input: QuoteCalculationInput): Promise<QuoteCalculation> {
    const selected = input.lines.filter((l) => input.selectedCartItemIds.includes(l.cart_item_id));
    const sellers = [...new Set(input.lines.map((l) => l.seller_profile_id))];
    return {
      calculationVersion: 'test-v1', expiresAt: new Date(Date.now() + 600_000),
      addressSnapshot: { addressId: input.addressId, buyerUserId: input.buyerUserId, revision: 'test' },
      policySnapshot: { version: 'test', sellerPolicies: Object.fromEntries(sellers.map((id) =>
        [id,{ commissionRateBps: 500, commissionPolicyVersion: 'test' }])) }, taxAmount: null,
      lines: new Map(input.lines.map((l) => [l.cart_item_id, { available: true, unavailableReason: null, oldUnitPrice: null,
        unitPrice: l.seller_profile_id === this.freeSeller ? '0' : '100',
        marketplaceDiscount: l.seller_profile_id === this.freeSeller ? '0' : '10',
        sellerDiscount: l.seller_profile_id === this.freeSeller ? '0' : '5', discountInputs: {} }])),
      shipments: sellers.filter((id) => selected.some((l) => l.seller_profile_id === id)).flatMap((id) => {
        const balances = input.balances.filter((b) => b.variant_id === selected.find((l) => l.seller_profile_id === id)!.variant_id);
        return (this.split ? balances : balances.slice(0,1)).map((balance) => ({
        sellerId: id, warehouseId: balance.warehouse_id,
        deliveryMode: this.marketplace ? 'marketplace_courier' as const : 'seller_delivery' as const,
        roadDistanceM: 1000, etaValue: '15', etaUnit: 'minutes', routeProvider: 'test', routeReference: null,
        routeVersion: 'test', routeCalculatedAt: new Date(), tariffId: 'test', tariffVersion: 'test',
        tariffInputs: {}, deliveryFee: id === this.freeSeller ? '0' : '5', destinationSnapshot: {},
        allocations: selected.filter((l) => l.seller_profile_id === id).map((l) => ({ cartItemId: l.cart_item_id, quantity: this.split ? 1 : l.quantity })) }));
      }),
    };
  }
}

class FixtureDeliveryEvidence extends DeliveryEvidenceReader {
  readonly proofs = new Map<string, DeliveryEvidence>();
  async confirmed(_shipmentId: string, reference: string): Promise<DeliveryEvidence | null> {
    return this.proofs.get(reference) ?? null;
  }
}

class FixtureCompletionClearance extends CompletionClearance {
  clear = false;
  async isClear(): Promise<boolean> { return this.clear; }
}

class FixtureReturnPolicy extends ReturnEligibilityPolicy {
  decision: ReturnPolicyDecision['decision'] = 'eligible';
  evaluate(): ReturnPolicyDecision { return { decision: this.decision, version: 'fixture-v1' }; }
}

class FixtureReturnRefundPolicy extends ReturnRefundPolicy {
  get configured() { return true; }
  calculate(input: ReturnRefundInput): ReturnRefundQuote {
    return { version: 'fixture-floor-final-v1', deliveryAmount: '0', taxAmount: '0', items: input.lines.map((l) => ({
      orderItemId: l.orderItemId, amount: (l.quantity+l.priorQuantity===l.orderedQuantity
        ? BigInt(l.netAmount)-BigInt(l.priorAmount) : BigInt(l.netAmount)*BigInt(l.quantity)/BigInt(l.orderedQuantity)).toString(),
    })) };
  }
}

class FixtureDisputeResolutions extends DisputeResolutionReader {
  readonly records = new Map<string, DisputeResolution>();
  async confirmed(_id: string, reference: string): Promise<DisputeResolution | null> { return this.records.get(reference) ?? null; }
}

class FixtureSellerLedgerPolicy extends SellerLedgerPolicy {
  get configured() { return true; }
  calculate(input: LedgerPolicyInput): LedgerQuote {
    const component = (kind: 'item' | 'delivery' | 'tax', orderItemId: string | null, amount: string) => {
      const source = BigInt(amount);
      const original = input.original?.components.find((c) => c.kind===kind && c.orderItemId===orderItemId);
      const prior = input.priorComponents.filter((c) => c.kind===kind && c.orderItemId===orderItemId);
      const priorSource = prior.reduce((sum,c) => sum+BigInt(c.sourceAmount),0n);
      const priorCommission = prior.reduce((sum,c) => sum+BigInt(c.commissionAmount),0n);
      const commission = kind!=='item' ? 0n : original && source+priorSource===BigInt(original.sourceAmount)
        ? BigInt(original.commissionAmount)-priorCommission : source*BigInt(input.rateBps)/10000n;
      const excluded = kind==='tax' ? source : 0n;
      return { kind, orderItemId, sourceAmount: amount, sellerAmount: (source-commission-excluded).toString(),
        commissionAmount: commission.toString(), excludedAmount: excluded.toString() };
    };
    return { version: 'fixture-item-only-v1', components: [
      ...input.items.map((i) => component('item',i.orderItemId,i.amount)),
      component('delivery',null,input.deliveryAmount), component('tax',null,input.taxAmount ?? '0'),
    ] };
  }
}

class FixturePayoutPolicy extends SellerPayoutPolicy {
  get configured() { return true; }
  async terms() { return { version: 'fixture-v1', fee: '1', provider: 'test', destinationReference: 'fixture-bank' }; }
}
class FixturePayoutProvider implements PayoutProvider {
  result: 'pending' | 'succeeded' | 'failed' | 'unknown' | 'not_found' = 'succeeded';
  initiations=0;
  lookups=0;
  private response(r: PayoutTransfer): PayoutResult {
    if (this.result==='unknown' || this.result==='not_found') return { kind: this.result };
    return { kind: this.result, payoutId: r.payoutId, amount: r.amount, currency: r.currency, providerPayoutId: 'test-' + r.payoutId };
  }
  async initiate(r: PayoutTransfer) { this.initiations++; return this.response(r); }
  async lookup(r: PayoutTransfer) { this.lookups++; return this.response(r); }
}
class FixturePayoutProviders extends SellerPayoutProviders {
  constructor(readonly adapter: FixturePayoutProvider) { super(); }
  get configured() { return true; }
  get(provider: string) { return provider==='test' ? this.adapter : undefined; }
}

class FixtureFiscalPolicy extends FiscalPolicy {
  invalid=false;
  get configured() { return true; }
  evaluate(source: FiscalSource): FiscalDecision {
    if (source.paymentCategory==='late_success') return { kind: 'skip', version: 'fixture-v1' };
    return { kind: 'issue', version: 'fixture-v1', provider: 'test', data: { fixture: true },
      allocations: source.allocations.map((a) => ({ sellerOrderId: a.sellerOrderId,
        amount: this.invalid ? (BigInt(a.amount)+1n).toString() : a.amount, taxAmount: a.taxAmount ?? '0', details: {} })) };
  }
}
class FixtureFiscalProvider implements FiscalProvider {
  result: 'pending' | 'issued' | 'mismatch' = 'issued';
  issues=0;
  lookups=0;
  private response(r: FiscalRequest): FiscalResult {
    return { kind: this.result==='mismatch' ? 'issued' : this.result, documentId: r.documentId,
      amount: this.result==='mismatch' ? '1' : r.amount, currency: r.currency,
      providerDocumentId: 'doc-' + r.documentId, receiptNumber: this.result==='pending' ? null : 'receipt-' + r.documentId,
      verificationReference: null };
  }
  async issue(r: FiscalRequest) { this.issues++; return this.response(r); }
  async lookup(r: FiscalRequest) { this.lookups++; return this.response(r); }
}
class FixtureFiscalProviders extends FiscalProviders {
  constructor(readonly adapter: FixtureFiscalProvider) { super(); }
  get configured() { return true; }
  get(name: string) { return name==='test' ? this.adapter : undefined; }
}

class FixtureNotificationPreferences extends NotificationPreferences {
  constructor(private readonly user: string) { super(); }
  async routes(_m: EntityManager, user: string): Promise<NotificationRoute[]> {
    return user===this.user ? [{ channel: 'sms', locale: 'uz', provider: 'test' }] : [];
  }
}
class FixtureNotificationProvider implements NotificationProvider {
  sends=0;
  lookups=0;
  result: 'pending' | 'sent' | 'mismatch' | 'unknown' | 'not_found' = 'pending';
  private response(m: NotificationMessage): NotificationResult {
    if (this.result==='unknown' || this.result==='not_found') return { kind: this.result };
    return { kind: this.result==='mismatch' ? 'sent' : this.result, deliveryId: this.result==='mismatch' ? randomUUID() : m.deliveryId,
      providerReference: 'ref-' + m.deliveryId };
  }
  async send(m: NotificationMessage) { this.sends++; return this.response(m); }
  async lookup(m: NotificationMessage) { this.lookups++; return this.response(m); }
}
class FixtureNotificationProviders extends NotificationProviders {
  constructor(readonly adapter: FixtureNotificationProvider) { super(); }
  get configured() { return true; }
  get(name: string, channel: string) { return name==='test' && channel==='sms' ? this.adapter : undefined; }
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
        'warehouses','warehouse_inventories','inventory_movements','categories','carts','cart_items']) {
        await runner.query('CREATE TABLE "' + schema + '".' + table + ' (LIKE public.' + table + ' INCLUDING ALL)');
      }
      await runner.query('ALTER TABLE inventory_movements ADD FOREIGN KEY (warehouse_id) REFERENCES warehouses(id), ' +
        'ADD FOREIGN KEY (variant_id) REFERENCES product_variants(id), ADD FOREIGN KEY (actor_user_id) REFERENCES users(id)');
      for (const migration of [new AddCheckoutScopedTargets1796250000000(), new CreateCheckoutQuoteEvidence1796260000000(),
        new CreateCheckoutClaimsAndParentOrders1796270000000(), new CreateSellerOrdersAndOrderItems1796280000000(),
        new CreateInventoryReservations1796290000000(), new CreatePaymentAndOutboxFoundation1796300000000(),
        new AddCheckoutQuotePolicySnapshot1796310000000(), new CreateLatePaymentRefunds1796320000000(),
        new AllowSellerCancellationRefunds1796330000000(), new CreateSellerDecisionAudit1796340000000(),
        new CreateSellerPreparation1796350000000(), new CreateShipmentAllocation1796360000000(),
        new AddShipmentDelivery1796370000000(), new CreateReturnRequests1796380000000()]) await migration.up(runner);
      await new CreateReturnRequests1796380000000().down(runner);
      await new CreateReturnRequests1796380000000().up(runner);
      await new AddShipmentDelivery1796370000000().down(runner);
      await new AddShipmentDelivery1796370000000().up(runner);
      await new AddReturnHandling1796390000000().up(runner);
      await new AddReturnHandling1796390000000().down(runner);
      await new AddReturnHandling1796390000000().up(runner);
      await new AddReturnRefunds1796400000000().up(runner);
      await new AddReturnRefunds1796400000000().down(runner);
      await new AddReturnRefunds1796400000000().up(runner);
      await new CreateReturnDisputes1796410000000().up(runner);
      await new CreateReturnDisputes1796410000000().down(runner);
      await new CreateReturnDisputes1796410000000().up(runner);
      await new CreateSellerLedger1796420000000().up(runner);
      await new CreateSellerLedger1796420000000().down(runner);
      await new CreateSellerLedger1796420000000().up(runner);
      await new AddSellerPayouts1796430000000().up(runner);
      await new AddSellerPayouts1796430000000().down(runner);
      await new AddSellerPayouts1796430000000().up(runner);
      await new CreateFiscalDocuments1796440000000().up(runner);
      await new CreateFiscalDocuments1796440000000().down(runner);
      await new CreateFiscalDocuments1796440000000().up(runner);
      await new CreateNotifications1796450000000().up(runner);
      await new CreateNotifications1796450000000().down(runner);
      await new CreateNotifications1796450000000().up(runner);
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
      return { buyer, address: randomUUID(), line, variant, sellerUser, seller, cart, category };
    });
  }
  function consentService() { return new CheckoutConsentService(scoped); }
  async function command(multi = false, free = false, marketplace = false, split = false) {
    const fixture = await seed();
    const lines = [fixture.line];
    let freeSeller: string | undefined;
    if (split) await committed(async (m) => {
      const warehouse = randomUUID();
      await m.query("INSERT INTO warehouses (id,seller_id,name,address,latitude,longitude) VALUES ($1,$2,'W2','Address',41,69)",
        [warehouse,fixture.seller]);
      await m.query('INSERT INTO warehouse_inventories (warehouse_id,variant_id,on_hand_quantity) VALUES ($1,$2,10)', [warehouse,fixture.variant]);
    });
    if (multi) {
      const line = randomUUID();
      await committed(async (m) => {
        const user = randomUUID(), seller = randomUUID(), product = randomUUID(), variant = randomUUID(), warehouse = randomUUID();
        if (free) freeSeller = seller;
        await m.query('INSERT INTO users (id,phone,"isActive") VALUES ($1,$2,true)', [user, '+99890' + randomInt(1_000_000,9_999_999)]);
        await m.query("INSERT INTO seller_profiles (id,user_id,business_name,approval_status,seller_status) VALUES ($1,$2,'Seller 2','approved','active')", [seller,user]);
        await m.query("INSERT INTO products (id,seller_id,category_id,name,status) VALUES ($1,$2,$3,'Product 2','approved')", [product,seller,fixture.category]);
        await m.query("INSERT INTO product_variants (id,product_id,name,sku,price_uzs,stock,inventory_source) VALUES ($1,$2,'Variant',$3,100,10,'warehouse')", [variant,product,variant]);
        await m.query("INSERT INTO warehouses (id,seller_id,name,address,latitude,longitude) VALUES ($1,$2,'W','Address',41,69)", [warehouse,seller]);
        await m.query('INSERT INTO warehouse_inventories (warehouse_id,variant_id,on_hand_quantity) VALUES ($1,$2,10)', [warehouse,variant]);
        await m.query('INSERT INTO cart_items (id,cart_id,variant_id,quantity) VALUES ($1,$2,$3,2)', [line,fixture.cart,variant]);
      });
      lines.push(line);
    }
    const quote = await service(new FixtureQuotePolicy(freeSeller,marketplace,split)).create(fixture.buyer, fixture.address);
    return { fixture, quote, body: {
      quoteId: quote.id as string, quoteHash: quote.payload_hash as string, accept: true as const,
      selectedCartItemIds: lines, acceptedShipmentPlan: quote.shipments.map((s) => ({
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
          unitPrice: i.current_unit_price!, marketplaceDiscount: i.marketplace_discount_amount,
          sellerDiscount: i.seller_discount_amount, discountInputs: {},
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
  async function makeOrder(multi = false, free = false, marketplace = false, split = false) {
    const { fixture, body } = await command(multi,free,marketplace,split);
    const consent = await consentService().create(fixture.buyer,body);
    const checkout = new CheckoutOrchestrationService(scoped,new CheckoutValidationService(),new FixtureCheckoutPolicy(),
      new InventoryReservationService(),new OrderProjectionService(),new OutboxService(scoped));
    const order = await checkout.checkout({ buyerUserId: fixture.buyer, quoteId: body.quoteId, consentId: consent.id,
      idempotencyKey: 'worker', selectedCartItemIds: body.selectedCartItemIds });
    const [attempt] = await scoped.query('SELECT id FROM payment_attempts WHERE parent_order_id=$1', [order.parentOrderId]);
    const [seller] = await scoped.query('SELECT s.id FROM seller_orders s JOIN seller_profiles p ON p.id=s.seller_profile_id ' +
      'WHERE s.parent_order_id=$1 AND p.user_id=$2', [order.parentOrderId,fixture.sellerUser]);
    return { parent: order.parentOrderId, attempt: attempt.id as string, sellerOrder: seller.id as string, sellerUser: fixture.sellerUser, buyer: fixture.buyer };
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
  function decisions() {
    return new SellerOrderDecisionService(scoped,new InventoryReservationService(),new OrderProjectionService(),new OutboxService(scoped));
  }
  function shipments() {
    return new ShipmentAllocationService(scoped,new InventoryReservationService(),new OrderProjectionService(),new OutboxService(scoped));
  }
  async function pay() {
    const provider = new FixtureProvider();
    provider.initKind = 'succeeded';
    expect(await worker(provider).worker.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
  }
  async function sellerDue(id: string) {
    await committed(async (m) => {
      await m.query('ALTER TABLE seller_orders DISABLE TRIGGER protect_snapshot');
      await m.query("UPDATE seller_orders SET seller_response_deadline_at=clock_timestamp()-interval '1 second' WHERE id=$1", [id]);
      await m.query('ALTER TABLE seller_orders ENABLE TRIGGER protect_snapshot');
    });
  }
  it('accepts only the owner and replays the same decision', async () => {
    const order = await makeOrder();
    await pay();
    const service = decisions();
    await expect(service.accept(order.sellerOrder,randomUUID(),'key')).rejects.toThrow();
    const result = await service.accept(order.sellerOrder,order.sellerUser,'key');
    expect(result.outcome).toBe('accepted');
    expect(await service.accept(order.sellerOrder,order.sellerUser,'key')).toEqual(result);
    const audit = await scoped.query('SELECT action,actor_user_id FROM seller_order_decisions WHERE seller_order_id=$1', [order.sellerOrder]);
    expect(audit).toEqual([expect.objectContaining({ action: 'accept', actor_user_id: order.sellerUser })]);
    expect(await status(order.parent)).toMatchObject({ seller_status: 'confirmed', reservation_status: 'confirmed' });
    await expect(service.reject(order.sellerOrder,order.sellerUser,'other','reason')).rejects.toThrow();
  });
  it('rejects one seller only and refunds its allocation while the other continues', async () => {
    const order = await makeOrder(true);
    await pay();
    const [other] = await scoped.query('SELECT id FROM seller_orders WHERE parent_order_id=$1 AND id<>$2', [order.parent,order.sellerOrder]);
    const service = decisions();
    await expect(service.reject(order.sellerOrder,order.sellerUser,'reject','  ')).rejects.toThrow();
    const result = await service.reject(order.sellerOrder,order.sellerUser,'reject','No stock');
    expect(await service.reject(order.sellerOrder,order.sellerUser,'reject','No stock')).toEqual(result);
    await expect(service.reject(order.sellerOrder,order.sellerUser,'reject','Different')).rejects.toThrow();
    const rows = await scoped.query('SELECT s.id,s.fulfillment_status,r.status FROM seller_orders s ' +
      'JOIN inventory_reservations r ON r.seller_order_id=s.id WHERE s.parent_order_id=$1', [order.parent]);
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: order.sellerOrder, fulfillment_status: 'cancelled', status: 'released' }),
      expect.objectContaining({ id: other.id, fulfillment_status: 'awaiting_seller_confirmation', status: 'confirmed' }),
    ]));
    const adapter = new FixtureRefundProvider();
    const refunds = new LateRefundService(scoped,new OutboxService(scoped),new RefundRegistry(adapter));
    expect(await refunds.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    const [refund] = await scoped.query('SELECT seller_order_id,reason FROM refunds WHERE parent_order_id=$1', [order.parent]);
    expect(refund).toMatchObject({ seller_order_id: order.sellerOrder, reason: 'seller_rejected' });
    await refunds.runBatch('test',1);
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' " +
      "WHERE aggregate_id=$1 AND event_type='refund.execute' AND status='ready'", [order.parent]));
    expect(await refunds.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    expect(await status(order.parent)).toMatchObject({ payment_status: 'partially_refunded' });
    const [otherRow] = await scoped.query('SELECT s.user_id FROM seller_profiles s JOIN seller_orders o ON o.seller_profile_id=s.id WHERE o.id=$1', [other.id]);
    expect((await service.accept(other.id,otherRow.user_id,'accept')).outcome).toBe('accepted');
  });
  it('serializes timeout against a late seller action and releases its reservation', async () => {
    const order = await makeOrder();
    await pay();
    await sellerDue(order.sellerOrder);
    const service = decisions();
    const results = await Promise.allSettled([
      service.accept(order.sellerOrder,order.sellerUser,'late'), service.timeout(order.sellerOrder), service.timeout(order.sellerOrder),
    ]);
    expect(results[0].status).toBe('rejected');
    expect(results[1].status).toBe('fulfilled');
    expect(results[2].status).toBe('fulfilled');
    expect(await status(order.parent)).toMatchObject({ order_status: 'cancelled', seller_status: 'cancelled', reservation_status: 'released' });
    const refunds = new LateRefundService(scoped,new OutboxService(scoped),new RefundRegistry(new FixtureRefundProvider(),false));
    expect(await refunds.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    const [refund] = await scoped.query('SELECT reason FROM refunds WHERE parent_order_id=$1', [order.parent]);
    expect(refund.reason).toBe('seller_timeout');
  });
  it('allows a zero-value seller order after the paid allocation was refunded', async () => {
    const order = await makeOrder(true,true);
    await pay();
    const service = decisions();
    await service.reject(order.sellerOrder,order.sellerUser,'reject','Unavailable');
    const refunds = new LateRefundService(scoped,new OutboxService(scoped),new RefundRegistry(new FixtureRefundProvider()));
    await refunds.runBatch('test',1);
    await refunds.runBatch('test',1);
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' " +
      "WHERE aggregate_id=$1 AND event_type='refund.execute' AND status='ready'", [order.parent]));
    await refunds.runBatch('test',1);
    const [parent] = await scoped.query('SELECT payment_status FROM parent_orders WHERE id=$1', [order.parent]);
    expect(parent.payment_status).toBe('refunded');
    const [other] = await scoped.query('SELECT s.id,p.user_id FROM seller_orders s JOIN seller_profiles p ON p.id=s.seller_profile_id ' +
      'WHERE s.parent_order_id=$1 AND s.id<>$2', [order.parent,order.sellerOrder]);
    expect((await service.reject(other.id,other.user_id,'reject-free','Unavailable')).outcome).toBe('cancelled');
    const [reservation] = await scoped.query('SELECT status FROM inventory_reservations WHERE seller_order_id=$1', [other.id]);
    expect(reservation.status).toBe('released');
  });
  it('snapshots preparation at acceptance and audits extension, start and readiness', async () => {
    const order = await makeOrder();
    await pay();
    await decisions().accept(order.sellerOrder,order.sellerUser,'accept');
    const [snapshot] = await scoped.query(`SELECT preparation_policy_version,
      preparation_deadline_at=accepted_at+interval '24 hours' AS default_deadline FROM seller_orders WHERE id=$1`, [order.sellerOrder]);
    expect(snapshot).toMatchObject({ preparation_policy_version: 'default-24h-v1', default_deadline: true });
    const prep = new SellerPreparationService(scoped,new OrderProjectionService(),new OutboxService(scoped),shipments());
    await expect(prep.start(order.sellerOrder,randomUUID(),'start')).rejects.toThrow();
    await expect(prep.ready(order.sellerOrder,order.sellerUser,'early')).rejects.toThrow();
    const started = await prep.start(order.sellerOrder,order.sellerUser,'start');
    expect(started.fulfillmentStatus).toBe('preparing');
    expect(await prep.start(order.sellerOrder,order.sellerUser,'start')).toEqual(started);
    await expect(prep.extend(order.sellerOrder,order.sellerUser,'bad','invalid','reason')).rejects.toThrow();
    const later = new Date(started.preparationDeadlineAt.getTime()+7200000).toISOString();
    const extended = await prep.extend(order.sellerOrder,order.sellerUser,'extend',later,'Supplier delay');
    expect(extended.preparationDeadlineAt.toISOString()).toBe(later);
    await expect(prep.extend(order.sellerOrder,order.sellerUser,'extend',later,'Different')).rejects.toThrow();
    expect((await prep.ready(order.sellerOrder,order.sellerUser,'ready')).fulfillmentStatus).toBe('ready_to_ship');
    const audit = await scoped.query('SELECT action,reason FROM seller_preparation_events WHERE seller_order_id=$1 ORDER BY occurred_at,id',
      [order.sellerOrder]);
    expect(audit).toEqual([{ action: 'start', reason: null },{ action: 'extend', reason: 'Supplier delay' },{ action: 'ready', reason: null }]);
    await expect(prep.extend(order.sellerOrder,order.sellerUser,'late',new Date(Date.parse(later)+3600000).toISOString(),'reason')).rejects.toThrow();
  });
  it('applies new admin preparation policy only to subsequent acceptances', async () => {
    const first = await makeOrder();
    await pay();
    await decisions().accept(first.sellerOrder,first.sellerUser,'first');
    const settings = new SellerPreparationSettingsService(scoped,new SellerPreparationPolicy());
    await expect(settings.update(first.sellerUser,0)).rejects.toThrow();
    const policy = await settings.update(first.sellerUser,48,'New standard');
    expect(await settings.current()).toEqual(policy);
    const second = await makeOrder();
    await pay();
    await decisions().accept(second.sellerOrder,second.sellerUser,'second');
    const rows = await scoped.query(`SELECT id,preparation_policy_version,
      extract(epoch FROM (preparation_deadline_at-accepted_at))/3600 AS hours FROM seller_orders
      WHERE id=ANY($1::uuid[]) ORDER BY id`, [[first.sellerOrder,second.sellerOrder]]);
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: first.sellerOrder, preparation_policy_version: 'default-24h-v1', hours: '24.0000000000000000' }),
      expect.objectContaining({ id: second.sellerOrder, preparation_policy_version: policy.version, hours: '48.0000000000000000' }),
    ]));
  });
  it('plans and picks up a marketplace shipment once, consuming its warehouse reservation', async () => {
    const order = await makeOrder(false,false,true);
    await pay();
    await decisions().accept(order.sellerOrder,order.sellerUser,'accept');
    const plans = shipments();
    const prep = new SellerPreparationService(scoped,new OrderProjectionService(),new OutboxService(scoped),plans);
    await prep.start(order.sellerOrder,order.sellerUser,'start');
    await prep.ready(order.sellerOrder,order.sellerUser,'ready');
    const [shipment] = await scoped.query('SELECT id,status,delivery_mode,quote_snapshot FROM shipments WHERE seller_order_id=$1', [order.sellerOrder]);
    expect(shipment).toMatchObject({ status: 'pending', delivery_mode: 'marketplace_courier' });
    expect(shipment.quote_snapshot.tariff_version).toBe('test');
    await expect(plans.pickup(shipment.id)).rejects.toThrow();
    await plans.assign(shipment.id,'courier-1');
    await plans.assign(shipment.id,'courier-1');
    await expect(plans.assign(shipment.id,'courier-2')).rejects.toThrow();
    await expect(plans.pickup(shipment.id)).rejects.toThrow();
    await plans.courierDecision(shipment.id,'courier-1',true);
    await Promise.all([plans.pickup(shipment.id),plans.pickup(shipment.id)]);
    expect(await status(order.parent)).toMatchObject({ seller_status: 'shipped', reservation_status: 'consumed' });
    const [item] = await scoped.query('SELECT remaining_unshipped_quantity,shipped_not_delivered_quantity FROM order_items WHERE seller_order_id=$1',
      [order.sellerOrder]);
    expect(item).toMatchObject({ remaining_unshipped_quantity: 0, shipped_not_delivered_quantity: 2 });
    const [events] = await scoped.query("SELECT count(*) AS n FROM shipment_events WHERE shipment_id=$1 AND action='picked_up'", [shipment.id]);
    expect(events.n).toBe('1');
  });
  it('picks up seller delivery shipments without marketplace courier assignment', async () => {
    const order = await makeOrder();
    await pay();
    await decisions().accept(order.sellerOrder,order.sellerUser,'accept');
    const plans = shipments();
    const prep = new SellerPreparationService(scoped,new OrderProjectionService(),new OutboxService(scoped),plans);
    await prep.start(order.sellerOrder,order.sellerUser,'start');
    await prep.ready(order.sellerOrder,order.sellerUser,'ready');
    const [shipment] = await scoped.query('SELECT id FROM shipments WHERE seller_order_id=$1', [order.sellerOrder]);
    await expect(plans.assign(shipment.id,'courier')).rejects.toThrow();
    await plans.pickup(shipment.id);
    expect(await status(order.parent)).toMatchObject({ seller_status: 'shipped', reservation_status: 'consumed' });
  });
  it('ships split warehouse allocations independently', async () => {
    const order = await makeOrder(false,false,false,true);
    await pay();
    await decisions().accept(order.sellerOrder,order.sellerUser,'accept');
    const plans = shipments();
    const prep = new SellerPreparationService(scoped,new OrderProjectionService(),new OutboxService(scoped),plans);
    await prep.start(order.sellerOrder,order.sellerUser,'start');
    await prep.ready(order.sellerOrder,order.sellerUser,'ready');
    const rows = await scoped.query('SELECT id,warehouse_id FROM shipments WHERE seller_order_id=$1 ORDER BY id', [order.sellerOrder]);
    expect(rows).toHaveLength(2);
    expect(rows[0].warehouse_id).not.toBe(rows[1].warehouse_id);
    await plans.pickup(rows[0].id);
    expect(await status(order.parent)).toMatchObject({ seller_status: 'partially_shipped', reservation_status: 'partially_settled' });
    await plans.pickup(rows[1].id);
    expect(await status(order.parent)).toMatchObject({ seller_status: 'shipped', reservation_status: 'consumed' });
    const movements = await scoped.query("SELECT warehouse_id,quantity_delta FROM inventory_movements WHERE source_reference IN " +
      "(SELECT 'reservation:' || id::text FROM inventory_reservation_items WHERE seller_order_id=$1)", [order.sellerOrder]);
    expect(movements).toHaveLength(2);
    expect(movements.every((m: { quantity_delta: number }) => m.quantity_delta === -1)).toBe(true);
  });
  it('returns rejected and expired courier assignments to the pool', async () => {
    const order = await makeOrder(false,false,true);
    await pay();
    await decisions().accept(order.sellerOrder,order.sellerUser,'accept');
    const plans = shipments();
    const prep = new SellerPreparationService(scoped,new OrderProjectionService(),new OutboxService(scoped),plans);
    await prep.start(order.sellerOrder,order.sellerUser,'start');
    await prep.ready(order.sellerOrder,order.sellerUser,'ready');
    const [shipment] = await scoped.query('SELECT id FROM shipments WHERE seller_order_id=$1', [order.sellerOrder]);
    await plans.assign(shipment.id,'first');
    await plans.courierDecision(shipment.id,'first',false);
    await plans.assign(shipment.id,'second');
    await plans.courierDecision(shipment.id,'second',true);
    await committed(async (m) => {
      await m.query('ALTER TABLE shipments DISABLE TRIGGER protect_shipment');
      await m.query("UPDATE shipments SET pickup_deadline_at=clock_timestamp()-interval '1 second' WHERE id=$1", [shipment.id]);
      await m.query('ALTER TABLE shipments ENABLE TRIGGER protect_shipment');
    });
    await expect(plans.pickup(shipment.id)).rejects.toThrow();
    expect(await plans.expireAssignments()).toEqual({ expired: 1, errors: 0 });
    await plans.assign(shipment.id,'third');
    const history = await scoped.query('SELECT courier_reference,status FROM courier_assignments WHERE shipment_id=$1 ORDER BY created_at,id', [shipment.id]);
    expect(history).toEqual([{ courier_reference: 'first', status: 'rejected' },
      { courier_reference: 'second', status: 'expired' },{ courier_reference: 'third', status: 'assigned' }]);
  });
  it('confirms split deliveries and completes only after the waiting period and clearance', async () => {
    const order = await makeOrder(false,false,false,true);
    await pay();
    await decisions().accept(order.sellerOrder,order.sellerUser,'accept');
    const plans = shipments();
    const prep = new SellerPreparationService(scoped,new OrderProjectionService(),new OutboxService(scoped),plans);
    await prep.start(order.sellerOrder,order.sellerUser,'start');
    await prep.ready(order.sellerOrder,order.sellerUser,'ready');
    const rows = await scoped.query('SELECT id FROM shipments WHERE seller_order_id=$1 ORDER BY id', [order.sellerOrder]);
    const evidence = new FixtureDeliveryEvidence();
    const clearance = new FixtureCompletionClearance();
    const delivery = new ShipmentDeliveryService(scoped,new OrderProjectionService(),new OutboxService(scoped),evidence,clearance);
    const unavailable = new ShipmentDeliveryService(scoped,new OrderProjectionService(),new OutboxService(scoped),
      new UnconfiguredDeliveryEvidenceReader(),new UnconfiguredCompletionClearance());
    const refs = rows.map((r: { id: string }) => 'proof-' + r.id);
    for (let i=0; i<rows.length; i++) evidence.proofs.set(refs[i],{ shipmentId: rows[i].id, reference: refs[i], kind: 'buyer_confirmation' });
    await expect(delivery.markInTransit(rows[0].id)).rejects.toThrow();
    await expect(delivery.confirm(rows[0].id,refs[0])).rejects.toThrow();
    await plans.pickup(rows[0].id);
    await expect(unavailable.confirm(rows[0].id,refs[0])).rejects.toThrow();
    await expect(delivery.confirm(rows[0].id,refs[1])).rejects.toThrow();
    await delivery.markInTransit(rows[0].id);
    await delivery.markInTransit(rows[0].id);
    await Promise.all([delivery.confirm(rows[0].id,refs[0]),delivery.confirm(rows[0].id,refs[0])]);
    await plans.pickup(rows[1].id);
    expect(await status(order.parent)).toMatchObject({ seller_status: 'partially_delivered' });
    evidence.proofs.set(refs[1],{ shipmentId: rows[1].id, reference: refs[1], kind: 'admin_alternative' });
    await delivery.confirm(rows[1].id,refs[1]);
    await plans.pickup(rows[0].id);
    await expect(committed((m) => new AddShipmentDelivery1796370000000().down(m.queryRunner!))).rejects.toThrow('Delivery history exists');
    expect(await status(order.parent)).toMatchObject({ seller_status: 'delivered' });
    const [item] = await scoped.query('SELECT shipped_not_delivered_quantity,delivered_pending_completion_quantity,completed_quantity FROM order_items WHERE seller_order_id=$1', [order.sellerOrder]);
    expect(item).toMatchObject({ shipped_not_delivered_quantity: 0, delivered_pending_completion_quantity: 2, completed_quantity: 0 });
    expect(await delivery.completeDue()).toEqual({ completed: 0, blocked: 0, errors: 0 });
    await committed(async (m) => {
      await m.query('ALTER TABLE shipments DISABLE TRIGGER protect_shipment');
      await m.query("UPDATE shipments SET delivered_at=clock_timestamp()-interval '4 days' WHERE seller_order_id=$1", [order.sellerOrder]);
      await m.query('ALTER TABLE shipments ENABLE TRIGGER protect_shipment');
    });
    expect(await unavailable.completeDue()).toEqual({ completed: 0, blocked: 1, errors: 0 });
    expect(await delivery.completeDue()).toEqual({ completed: 0, blocked: 1, errors: 0 });
    clearance.clear = true;
    expect(await delivery.completeDue()).toEqual({ completed: 1, blocked: 0, errors: 0 });
    expect(await delivery.completeDue()).toEqual({ completed: 0, blocked: 0, errors: 0 });
    expect(await status(order.parent)).toMatchObject({ seller_status: 'completed', order_status: 'completed' });
    const [done] = await scoped.query('SELECT delivered_pending_completion_quantity,completed_quantity FROM order_items WHERE seller_order_id=$1', [order.sellerOrder]);
    expect(done).toMatchObject({ delivered_pending_completion_quantity: 0, completed_quantity: 2 });
    const [audit] = await scoped.query('SELECT count(*) AS n FROM shipment_delivery_evidence WHERE shipment_id=ANY($1::uuid[])', [rows.map((r: { id: string }) => r.id)]);
    expect(audit.n).toBe('2');
  });
  it('reserves return quantities, replays commands and blocks completion until withdrawal', async () => {
    const order = await makeOrder();
    await pay();
    await decisions().accept(order.sellerOrder,order.sellerUser,'accept');
    const plans = shipments();
    const prep = new SellerPreparationService(scoped,new OrderProjectionService(),new OutboxService(scoped),plans);
    await prep.start(order.sellerOrder,order.sellerUser,'start');
    await prep.ready(order.sellerOrder,order.sellerUser,'ready');
    const [shipment] = await scoped.query('SELECT id FROM shipments WHERE seller_order_id=$1', [order.sellerOrder]);
    const [item] = await scoped.query('SELECT id FROM order_items WHERE seller_order_id=$1', [order.sellerOrder]);
    await plans.pickup(shipment.id);
    const evidence = new FixtureDeliveryEvidence();
    evidence.proofs.set('return-proof',{ shipmentId: shipment.id, reference: 'return-proof', kind: 'buyer_confirmation' });
    const clearance = new FixtureCompletionClearance();
    clearance.clear = true;
    const delivery = new ShipmentDeliveryService(scoped,new OrderProjectionService(),new OutboxService(scoped),evidence,clearance);
    await delivery.confirm(shipment.id,'return-proof');
    const policy = new FixtureReturnPolicy();
    const returns = new ReturnRequestService(scoped,new OutboxService(scoped),policy);
    const input = { buyerId: order.buyer, parentId: order.parent, shipmentId: shipment.id, key: 'first', reason: 'Changed mind',
      items: [{ orderItemId: item.id, quantity: 2 }] };
    await expect(returns.open({ ...input, buyerId: randomUUID() })).rejects.toThrow();
    await expect(returns.open({ ...input, items: [{ orderItemId: randomUUID(), quantity: 1 }] })).rejects.toThrow();
    const results = await Promise.allSettled([returns.open(input),returns.open({ ...input, key: 'second' })]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const winner = results.findIndex((r) => r.status === 'fulfilled');
    const result = results[winner];
    if (result.status !== 'fulfilled') throw new Error('Return was not created');
    const winningInput = { ...input, key: winner === 0 ? 'first' : 'second' };
    expect(result.value.status).toBe('approved');
    expect(await returns.open(winningInput)).toEqual(result.value);
    await expect(returns.open({ ...winningInput, reason: 'Different' })).rejects.toThrow();
    await expect(returns.withdraw(randomUUID(),result.value.returnId,'withdraw')).rejects.toThrow();
    await committed(async (m) => {
      await m.query('ALTER TABLE shipments DISABLE TRIGGER protect_shipment');
      await m.query("UPDATE shipments SET delivered_at=clock_timestamp()-interval '4 days' WHERE id=$1", [shipment.id]);
      await m.query('ALTER TABLE shipments ENABLE TRIGGER protect_shipment');
    });
    expect(await delivery.completeDue()).toEqual({ completed: 0, blocked: 1, errors: 0 });
    const withdrawn = await returns.withdraw(order.buyer,result.value.returnId,'withdraw');
    expect(await returns.withdraw(order.buyer,result.value.returnId,'withdraw')).toEqual(withdrawn);
    expect(await returns.open(winningInput)).toEqual(result.value);
    const review = new ReturnRequestService(scoped,new OutboxService(scoped),new UnconfiguredReturnEligibilityPolicy());
    const reviewed = await review.open({ ...input, key: 'review' });
    expect(reviewed.status).toBe('review_required');
    await review.withdraw(order.buyer,reviewed.returnId,'withdraw-review');
    policy.decision = 'ineligible';
    await expect(returns.open({ ...input, key: 'ineligible' })).rejects.toThrow();
    expect(await delivery.completeDue()).toEqual({ completed: 1, blocked: 0, errors: 0 });
    await expect(committed((m) => new CreateReturnRequests1796380000000().down(m.queryRunner!))).rejects.toThrow('Return history exists');
  });
  it.each([
    { label: 'rejected', unsellable: 0, rejected: 1, status: 'inspection_review', returned: 1 },
    { label: 'unsellable', unsellable: 1, rejected: 0, status: 'inspection_complete', returned: 2 },
  ])('records $label inspection and restocks only sellable quantities once', async (scenario) => {
    const order = await makeOrder();
    await pay();
    await decisions().accept(order.sellerOrder,order.sellerUser,'accept');
    const plans = shipments();
    const prep = new SellerPreparationService(scoped,new OrderProjectionService(),new OutboxService(scoped),plans);
    await prep.start(order.sellerOrder,order.sellerUser,'start');
    await prep.ready(order.sellerOrder,order.sellerUser,'ready');
    const [shipment] = await scoped.query('SELECT id,warehouse_id FROM shipments WHERE seller_order_id=$1', [order.sellerOrder]);
    const [item] = await scoped.query('SELECT id,variant_id FROM order_items WHERE seller_order_id=$1', [order.sellerOrder]);
    await plans.pickup(shipment.id);
    const evidence = new FixtureDeliveryEvidence();
    const proof = 'handling-proof-' + shipment.id;
    evidence.proofs.set(proof,{ shipmentId: shipment.id, reference: proof, kind: 'buyer_confirmation' });
    const delivery = new ShipmentDeliveryService(scoped,new OrderProjectionService(),new OutboxService(scoped),evidence,new FixtureCompletionClearance());
    await delivery.confirm(shipment.id,proof);
    const returns = new ReturnRequestService(scoped,new OutboxService(scoped),new UnconfiguredReturnEligibilityPolicy());
    const input = { buyerId: order.buyer, parentId: order.parent, shipmentId: shipment.id, key: 'open', reason: 'Return',
      items: [{ orderItemId: item.id, quantity: 2 }] };
    const request = await returns.open(input);
    const handling = new ReturnHandlingService(scoped,new OutboxService(scoped),new ReturnRestockService());
    await expect(handling.decide(request.returnId,order.buyer,'decide',true,'Accept')).rejects.toThrow();
    const decision = await handling.decide(request.returnId,order.sellerUser,'decide',true,'Review approved');
    expect(await handling.decide(request.returnId,order.sellerUser,'decide',true,'Review approved')).toEqual(decision);
    await expect(handling.receive(request.returnId,order.sellerUser,'receive',randomUUID())).rejects.toThrow();
    await handling.receive(request.returnId,order.sellerUser,'receive',shipment.warehouse_id);
    await expect(returns.withdraw(order.buyer,request.returnId,'withdraw')).rejects.toThrow();
    const line = { orderItemId: item.id, sellable: 1, unsellable: scenario.unsellable, rejected: scenario.rejected, condition: 'One damaged' };
    await expect(handling.inspect(request.returnId,order.sellerUser,'inspect',[{ ...line, rejected: 2 }])).rejects.toThrow();
    const inspected = await handling.inspect(request.returnId,order.sellerUser,'inspect',[line],['photo-1']);
    expect(inspected.status).toBe(scenario.status);
    expect(await handling.inspect(request.returnId,order.sellerUser,'inspect',[line],['photo-1'])).toEqual(inspected);
    await expect(handling.inspect(request.returnId,order.sellerUser,'inspect',[{ ...line, sellable: 2, unsellable: 0, rejected: 0 }])).rejects.toThrow();
    const [balance] = await scoped.query('SELECT on_hand_quantity FROM warehouse_inventories WHERE warehouse_id=$1 AND variant_id=$2', [shipment.warehouse_id,item.variant_id]);
    expect(balance.on_hand_quantity).toBe(9);
    const [quantity] = await scoped.query('SELECT returned_quantity FROM order_items WHERE id=$1', [item.id]);
    expect(quantity.returned_quantity).toBe(scenario.returned);
    const [movement] = await scoped.query("SELECT count(*) AS n,sum(quantity_delta) AS qty FROM inventory_movements WHERE movement_type='return_restock' AND source_reference=$1", ['return:' + request.returnId]);
    expect(movement).toMatchObject({ n: '1', qty: '1' });
    const [event] = await scoped.query("SELECT count(*) AS n FROM outbox_events WHERE idempotency_key=$1 AND event_type='return.refund_required'", ['return:refund-required:' + request.returnId]);
    expect(event.n).toBe('1');
    await expect(returns.open({ ...input, key: 'again', items: [{ orderItemId: item.id, quantity: 1 }] })).rejects.toThrow();
  });
  it('reserves multiple partial return refunds and resolves them after provider confirmation', async () => {
    const order = await makeOrder();
    await pay();
    await decisions().accept(order.sellerOrder,order.sellerUser,'accept');
    const plans = shipments();
    const prep = new SellerPreparationService(scoped,new OrderProjectionService(),new OutboxService(scoped),plans);
    await prep.start(order.sellerOrder,order.sellerUser,'start');
    await prep.ready(order.sellerOrder,order.sellerUser,'ready');
    const [shipment] = await scoped.query('SELECT id,warehouse_id FROM shipments WHERE seller_order_id=$1', [order.sellerOrder]);
    const [item] = await scoped.query('SELECT id,net_line_amount FROM order_items WHERE seller_order_id=$1', [order.sellerOrder]);
    await plans.pickup(shipment.id);
    const evidence = new FixtureDeliveryEvidence();
    evidence.proofs.set('partial-proof',{ shipmentId: shipment.id, reference: 'partial-proof', kind: 'buyer_confirmation' });
    const outbox = new OutboxService(scoped);
    await new ShipmentDeliveryService(scoped,new OrderProjectionService(),outbox,evidence,new FixtureCompletionClearance()).confirm(shipment.id,'partial-proof');
    const returns = new ReturnRequestService(scoped,outbox,new FixtureReturnPolicy());
    const handling = new ReturnHandlingService(scoped,outbox,new ReturnRestockService());
    const input = { buyerId: order.buyer, parentId: order.parent, shipmentId: shipment.id, reason: 'Changed mind',
      items: [{ orderItemId: item.id, quantity: 1 }] };
    const first = await returns.open({ ...input, key: 'one' });
    const second = await returns.open({ ...input, key: 'two' });
    for (const [n,r] of [first,second].entries()) {
      await handling.receive(r.returnId,order.sellerUser,'receive-' + n,shipment.warehouse_id);
      await handling.inspect(r.returnId,order.sellerUser,'inspect-' + n,[{ orderItemId: item.id, sellable: 0, unsellable: 1, rejected: 0, condition: 'Accepted' }]);
    }
    expect(await new ReturnRefundService(scoped,outbox,new UnconfiguredReturnRefundPolicy()).runBatch('test')).toEqual({ claimed: 0, errors: 0 });
    class ExcessRefundPolicy extends FixtureReturnRefundPolicy {
      calculate(input: ReturnRefundInput): ReturnRefundQuote {
        const quote = super.calculate(input);
        quote.items[0].amount = '999999';
        return quote;
      }
    }
    expect(await new ReturnRefundService(scoped,outbox,new ExcessRefundPolicy()).runBatch('test',1)).toEqual({ claimed: 1, errors: 1 });
    const [none] = await scoped.query('SELECT count(*) AS n FROM refunds WHERE seller_order_id=$1', [order.sellerOrder]);
    expect(none.n).toBe('0');
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND event_type='return.refund_required' AND status='ready'", [order.parent]));
    const jobs = await scoped.query("SELECT status,coalesce(next_retry_at,available_at)<=clock_timestamp() AS due FROM outbox_events WHERE aggregate_id=$1 AND event_type='return.refund_required' ORDER BY id", [order.parent]);
    expect(jobs).toEqual([{ status: 'ready', due: true },{ status: 'ready', due: true }]);
    const calculate = new ReturnRefundService(scoped,outbox,new FixtureReturnRefundPolicy());
    expect(await calculate.runBatch('test')).toEqual({ claimed: 2, errors: 0 });
    const [totals] = await scoped.query('SELECT count(*) AS n,sum(amount) AS amount FROM refunds WHERE seller_order_id=$1', [order.sellerOrder]);
    expect(totals).toMatchObject({ n: '2', amount: item.net_line_amount });
    const adapter = new FixtureRefundProvider();
    const refunds = new LateRefundService(scoped,outbox,new RefundRegistry(adapter));
    expect(await refunds.runBatch('test',2)).toEqual({ claimed: 2, errors: 0 });
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND event_type='refund.execute' AND status='ready'", [order.parent]));
    expect(await refunds.runBatch('test',2)).toEqual({ claimed: 2, errors: 0 });
    const rows = await scoped.query('SELECT status FROM return_requests WHERE id=ANY($1::uuid[])', [[first.returnId,second.returnId]]);
    expect(rows).toEqual([{ status: 'resolved' },{ status: 'resolved' }]);
    expect(await status(order.parent)).toMatchObject({ payment_status: 'partially_refunded' });
    await expect(committed((m) => new AddReturnRefunds1796400000000().down(m.queryRunner!))).rejects.toThrow('Return refund history exists');
  });
  it('escalates seller and inspection disputes and keeps the hold until the refund succeeds', async () => {
    const order = await makeOrder();
    await pay();
    await decisions().accept(order.sellerOrder,order.sellerUser,'accept');
    const plans = shipments();
    const outbox = new OutboxService(scoped);
    const prep = new SellerPreparationService(scoped,new OrderProjectionService(),outbox,plans);
    await prep.start(order.sellerOrder,order.sellerUser,'start');
    await prep.ready(order.sellerOrder,order.sellerUser,'ready');
    const [shipment] = await scoped.query('SELECT id,warehouse_id FROM shipments WHERE seller_order_id=$1', [order.sellerOrder]);
    const [item] = await scoped.query('SELECT id FROM order_items WHERE seller_order_id=$1', [order.sellerOrder]);
    await plans.pickup(shipment.id);
    const evidence = new FixtureDeliveryEvidence();
    evidence.proofs.set('dispute-proof',{ shipmentId: shipment.id, reference: 'dispute-proof', kind: 'buyer_confirmation' });
    await new ShipmentDeliveryService(scoped,new OrderProjectionService(),outbox,evidence,new FixtureCompletionClearance()).confirm(shipment.id,'dispute-proof');
    const returns = new ReturnRequestService(scoped,outbox,new UnconfiguredReturnEligibilityPolicy());
    const handling = new ReturnHandlingService(scoped,outbox,new ReturnRestockService());
    const request = await returns.open({ buyerId: order.buyer, parentId: order.parent, shipmentId: shipment.id, key: 'open', reason: 'Return',
      items: [{ orderItemId: item.id, quantity: 2 }] });
    await handling.decide(request.returnId,order.sellerUser,'reject',false,'Inspection needed');
    const admin = randomUUID();
    await committed((m) => m.query('INSERT INTO users (id,phone,"isActive") VALUES ($1,$2,true)', [admin,'+99890' + randomInt(1_000_000,9_999_999)]));
    const proofs = new FixtureDisputeResolutions();
    const disputes = new ReturnDisputeService(scoped,outbox,proofs);
    const first = await disputes.open(request.returnId,order.buyer,'open','Please review',['photo']);
    await disputes.message(first.disputeId,order.sellerUser,'reply','Seller explanation');
    await expect(disputes.escalate(first.disputeId,order.sellerUser,'wrong')).rejects.toThrow();
    await disputes.escalate(first.disputeId,order.buyer,'escalate');
    await expect(new ReturnDisputeService(scoped,outbox,new UnconfiguredDisputeResolutionReader()).resolve(first.disputeId,'decision-1','resolve')).rejects.toThrow();
    proofs.records.set('decision-1',{ disputeId: first.disputeId, actorId: admin, reference: 'decision-1', outcome: 'reconsider', note: 'Receive for inspection' });
    await disputes.resolve(first.disputeId,'decision-1','resolve');
    await handling.receive(request.returnId,order.sellerUser,'receive',shipment.warehouse_id);
    await handling.inspect(request.returnId,order.sellerUser,'inspect',[{ orderItemId: item.id, sellable: 0, unsellable: 1, rejected: 1, condition: 'Mixed' }]);
    const second = await disputes.open(request.returnId,order.buyer,'open-2','Review inspection');
    await disputes.escalate(second.disputeId,order.buyer,'escalate-2');
    proofs.records.set('decision-2',{ disputeId: second.disputeId, actorId: admin, reference: 'decision-2', outcome: 'uphold', note: 'Inspection upheld' });
    const result = await disputes.resolve(second.disputeId,'decision-2','resolve-2');
    expect(await disputes.resolve(second.disputeId,'decision-2','resolve-2')).toEqual(result);
    const [pending] = await scoped.query('SELECT status FROM return_requests WHERE id=$1', [request.returnId]);
    expect(pending.status).toBe('inspection_review');
    expect(await new ReturnRefundService(scoped,outbox,new FixtureReturnRefundPolicy()).runBatch('test')).toEqual({ claimed: 1, errors: 0 });
    const refunds = new LateRefundService(scoped,outbox,new RefundRegistry(new FixtureRefundProvider()));
    await refunds.runBatch('test',1);
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND event_type='refund.execute' AND status='ready'", [order.parent]));
    expect(await refunds.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    const [done] = await scoped.query('SELECT status FROM return_requests WHERE id=$1', [request.returnId]);
    expect(done.status).toBe('resolved');
    await expect(committed((m) => new CreateReturnDisputes1796410000000().down(m.queryRunner!))).rejects.toThrow('Dispute history exists');
  });
  it('posts a pending earning once and reverses it after a seller cancellation refund', async () => {
    const order = await makeOrder();
    await pay();
    const outbox = new OutboxService(scoped);
    const [seller] = await scoped.query('SELECT seller_profile_id FROM seller_orders WHERE id=$1', [order.sellerOrder]);
    const disabled = new SellerLedgerService(scoped,outbox,new UnconfiguredSellerLedgerPolicy());
    expect(await disabled.runBatch('test')).toEqual({ claimed: 0, errors: 0 });
    const ledger = new SellerLedgerService(scoped,outbox,new FixtureSellerLedgerPolicy());
    expect(await ledger.runBatch('test')).toEqual({ claimed: 1, errors: 0 });
    const [earning] = await scoped.query("SELECT source_amount,seller_amount,commission_amount FROM seller_ledger_calculations WHERE seller_order_id=$1 AND kind='earning'", [order.sellerOrder]);
    expect(BigInt(earning.source_amount)).toBe(BigInt(earning.seller_amount)+BigInt(earning.commission_amount));
    expect(await ledger.pendingBalance(seller.seller_profile_id)).toBe(earning.seller_amount);
    expect(await ledger.runBatch('test')).toEqual({ claimed: 0, errors: 0 });
    await decisions().reject(order.sellerOrder,order.sellerUser,'reject','Unavailable');
    const refunds = new LateRefundService(scoped,outbox,new RefundRegistry(new FixtureRefundProvider()));
    expect(await refunds.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    expect(await refunds.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND event_type='refund.execute' AND status='ready'", [order.parent]));
    expect(await refunds.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    expect(await ledger.runBatch('test')).toEqual({ claimed: 1, errors: 0 });
    expect(await ledger.pendingBalance(seller.seller_profile_id)).toBe('0');
    const [entries] = await scoped.query('SELECT count(*) AS n FROM seller_ledger_entries WHERE seller_profile_id=$1', [seller.seller_profile_id]);
    expect(entries.n).toBe('2');
    await expect(committed((m) => m.query('DELETE FROM seller_ledger_entries WHERE seller_profile_id=$1', [seller.seller_profile_id]))).rejects.toThrow();
    await expect(committed((m) => new CreateSellerLedger1796420000000().down(m.queryRunner!))).rejects.toThrow('Seller ledger history exists');
  });
  it('reverses only the accepted return amount using the original commission snapshot', async () => {
    const order = await makeOrder();
    await pay();
    const outbox = new OutboxService(scoped);
    const ledger = new SellerLedgerService(scoped,outbox,new FixtureSellerLedgerPolicy());
    expect(await ledger.runBatch('test')).toEqual({ claimed: 1, errors: 0 });
    await decisions().accept(order.sellerOrder,order.sellerUser,'accept');
    const plans = shipments();
    const prep = new SellerPreparationService(scoped,new OrderProjectionService(),outbox,plans);
    await prep.start(order.sellerOrder,order.sellerUser,'start');
    await prep.ready(order.sellerOrder,order.sellerUser,'ready');
    const [shipment] = await scoped.query('SELECT id,warehouse_id FROM shipments WHERE seller_order_id=$1', [order.sellerOrder]);
    const [item] = await scoped.query('SELECT id FROM order_items WHERE seller_order_id=$1', [order.sellerOrder]);
    await plans.pickup(shipment.id);
    const evidence = new FixtureDeliveryEvidence();
    evidence.proofs.set('ledger-proof',{ shipmentId: shipment.id, reference: 'ledger-proof', kind: 'buyer_confirmation' });
    await new ShipmentDeliveryService(scoped,new OrderProjectionService(),outbox,evidence,new FixtureCompletionClearance()).confirm(shipment.id,'ledger-proof');
    const request = await new ReturnRequestService(scoped,outbox,new FixtureReturnPolicy()).open({ buyerId: order.buyer,
      parentId: order.parent, shipmentId: shipment.id, key: 'open', reason: 'Return', items: [{ orderItemId: item.id, quantity: 1 }] });
    const handling = new ReturnHandlingService(scoped,outbox,new ReturnRestockService());
    await handling.receive(request.returnId,order.sellerUser,'receive',shipment.warehouse_id);
    await handling.inspect(request.returnId,order.sellerUser,'inspect',[{ orderItemId: item.id, sellable: 0, unsellable: 1, rejected: 0, condition: 'Accepted' }]);
    await new ReturnRefundService(scoped,outbox,new FixtureReturnRefundPolicy()).runBatch('test');
    const refunds = new LateRefundService(scoped,outbox,new RefundRegistry(new FixtureRefundProvider()));
    await refunds.runBatch('test',1);
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND event_type='refund.execute' AND status='ready'", [order.parent]));
    await refunds.runBatch('test',1);
    class ExcessCommission extends FixtureSellerLedgerPolicy {
      calculate(input: LedgerPolicyInput): LedgerQuote {
        const quote = super.calculate(input);
        const item = quote.components.find((c) => c.kind==='item')!;
        item.commissionAmount = (BigInt(item.commissionAmount)+1n).toString();
        item.sellerAmount = (BigInt(item.sellerAmount)-1n).toString();
        return quote;
      }
    }
    expect(await ledger.runBatch('test')).toEqual({ claimed: 1, errors: 0 });
    const rows = await scoped.query('SELECT kind,source_amount,seller_amount,commission_amount,policy_version FROM seller_ledger_calculations WHERE seller_order_id=$1 ORDER BY created_at', [order.sellerOrder]);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ kind: 'refund_reversal', policy_version: rows[0].policy_version });
    expect(BigInt(rows[1].source_amount)).toBeLessThan(BigInt(rows[0].source_amount));
    const [seller] = await scoped.query('SELECT seller_profile_id FROM seller_orders WHERE id=$1', [order.sellerOrder]);
    expect(await ledger.pendingBalance(seller.seller_profile_id)).toBe((BigInt(rows[0].seller_amount)-BigInt(rows[1].seller_amount)).toString());
    const second = await new ReturnRequestService(scoped,outbox,new FixtureReturnPolicy()).open({ buyerId: order.buyer,
      parentId: order.parent, shipmentId: shipment.id, key: 'open-second', reason: 'Return', items: [{ orderItemId: item.id, quantity: 1 }] });
    await handling.receive(second.returnId,order.sellerUser,'receive-second',shipment.warehouse_id);
    await handling.inspect(second.returnId,order.sellerUser,'inspect-second',[{ orderItemId: item.id, sellable: 0, unsellable: 1, rejected: 0, condition: 'Accepted' }]);
    await new ReturnRefundService(scoped,outbox,new FixtureReturnRefundPolicy()).runBatch('test');
    await refunds.runBatch('test',1);
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND event_type='refund.execute' AND status='ready'", [order.parent]));
    await refunds.runBatch('test',1);
    expect(await new SellerLedgerService(scoped,outbox,new ExcessCommission()).runBatch('test')).toEqual({ claimed: 1, errors: 1 });
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND event_type='seller.ledger_refund_required' AND status='ready'", [order.parent]));
    expect(await ledger.runBatch('test')).toEqual({ claimed: 1, errors: 0 });
    const [commission] = await scoped.query(`SELECT sum(commission_amount) FILTER (WHERE kind='earning') AS earned,
      sum(commission_amount) FILTER (WHERE kind='refund_reversal') AS reversed FROM seller_ledger_calculations WHERE seller_order_id=$1`, [order.sellerOrder]);
    expect(commission.reversed).toBe(commission.earned);
  });

  async function payoutOrder() {
    const order=await makeOrder();
    await pay();
    const outbox=new OutboxService(scoped);
    const ledger=new SellerLedgerService(scoped,outbox,new FixtureSellerLedgerPolicy());
    expect(await ledger.runBatch('test')).toEqual({ claimed: 1, errors: 0 });
    await decisions().accept(order.sellerOrder,order.sellerUser,'accept');
    const plans=shipments();
    const prep=new SellerPreparationService(scoped,new OrderProjectionService(),outbox,plans);
    await prep.start(order.sellerOrder,order.sellerUser,'start');
    await prep.ready(order.sellerOrder,order.sellerUser,'ready');
    const [shipment]=await scoped.query('SELECT id,warehouse_id FROM shipments WHERE seller_order_id=$1', [order.sellerOrder]);
    const [item]=await scoped.query('SELECT id FROM order_items WHERE seller_order_id=$1', [order.sellerOrder]);
    await plans.pickup(shipment.id);
    const evidence=new FixtureDeliveryEvidence();
    const proof='payout-proof-' + shipment.id;
    evidence.proofs.set(proof,{ shipmentId: shipment.id, reference: proof, kind: 'buyer_confirmation' });
    const delivery=new ShipmentDeliveryService(scoped,new OrderProjectionService(),outbox,evidence,new LedgerCompletionClearance());
    await delivery.confirm(shipment.id,proof);
    await committed(async (m) => {
      await m.query('ALTER TABLE shipments DISABLE TRIGGER protect_shipment');
      await m.query("UPDATE shipments SET delivered_at=clock_timestamp()-interval '4 days' WHERE id=$1", [shipment.id]);
      await m.query('ALTER TABLE shipments ENABLE TRIGGER protect_shipment');
    });
    expect(await delivery.completeDue()).toEqual({ completed: 1, blocked: 0, errors: 0 });
    const [seller]=await scoped.query("SELECT seller_profile_id,seller_amount FROM seller_ledger_calculations WHERE seller_order_id=$1 AND kind='earning'", [order.sellerOrder]);
    const adapter=new FixturePayoutProvider();
    const providers=new FixturePayoutProviders(adapter);
    const payouts=new SellerPayoutService(scoped,outbox,new FixturePayoutPolicy(),providers);
    const returns=new ReturnRequestService(scoped,outbox,new FixtureReturnPolicy());
    const open= (key: string, quantity: number) => returns.open({ buyerId: order.buyer, parentId: order.parent,
      shipmentId: shipment.id, key, reason: 'Return', items: [{ orderItemId: item.id, quantity }] });
    return { order, outbox, ledger, seller: seller.seller_profile_id as string, earned: seller.seller_amount as string,
      adapter, providers, payouts, returns, open, shipment, item };
  }

  it('holds disputed funds, serializes payout requests and restores a failed reservation once', async () => {
    const f=await payoutOrder();
    const hold=await f.open('hold',1);
    expect(await committed((m) => new LedgerCompletionClearance().isClear(m,f.order.parent,f.order.sellerOrder))).toBe(false);
    expect(await f.payouts.releaseDue()).toEqual({ released: 0, blocked: 1, errors: 0 });
    expect(await f.payouts.balance(f.seller)).toMatchObject({ pending: '0', blocked: f.earned, available: '0' });
    await f.returns.withdraw(f.order.buyer,hold.returnId,'withdraw');
    expect(await f.payouts.releaseDue()).toEqual({ released: 1, blocked: 0, errors: 0 });
    const disabled=new SellerPayoutService(scoped,f.outbox,new UnconfiguredSellerPayoutPolicy(),new UnconfiguredSellerPayoutProviders());
    await expect(disabled.request(f.seller,'disabled','10')).rejects.toThrow();
    const requests=await Promise.all([f.payouts.request(f.seller,'same','50'),f.payouts.request(f.seller,'same','50')]);
    expect(requests[0]).toEqual(requests[1]);
    await expect(f.payouts.request(f.seller,'same','51')).rejects.toThrow();
    await expect(f.payouts.request(f.seller,'too-much',f.earned)).rejects.toThrow();
    expect(await f.payouts.balance(f.seller)).toMatchObject({ pending: '0', blocked: '50',
      available: (BigInt(f.earned)-50n).toString() });
    const lateHold=await f.open('late-hold',1);
    expect(await f.payouts.balance(f.seller)).toMatchObject({ available: '0', blocked: f.earned });
    expect(await f.payouts.runBatch('test')).toEqual({ claimed: 1, errors: 0 });
    expect(f.adapter.initiations).toBe(0);
    await f.returns.withdraw(f.order.buyer,lateHold.returnId,'withdraw-late');
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND status='ready'", [requests[0].id]));
    f.adapter.result='pending';
    expect(await f.payouts.runBatch('test')).toEqual({ claimed: 1, errors: 0 });
    expect(f.adapter.initiations).toBe(1);
    f.adapter.result='failed';
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND status='ready'", [requests[0].id]));
    expect(await f.payouts.runBatch('test')).toEqual({ claimed: 1, errors: 0 });
    expect(await f.payouts.balance(f.seller)).toMatchObject({ blocked: '0', available: f.earned, paidOut: '0' });
    expect(await f.payouts.runBatch('test')).toEqual({ claimed: 0, errors: 0 });
    await expect(committed((m) => new AddSellerPayouts1796430000000().down(m.queryRunner!))).rejects.toThrow('Seller payout history exists');
  },60_000);

  it('records a post-payout refund as debt and keeps paid history unchanged', async () => {
    const f=await payoutOrder();
    expect(await f.payouts.releaseDue()).toEqual({ released: 1, blocked: 0, errors: 0 });
    const payout=await f.payouts.request(f.seller,'full',f.earned);
    expect(await f.payouts.runBatch('test')).toEqual({ claimed: 1, errors: 0 });
    expect(await f.payouts.balance(f.seller)).toMatchObject({ paidOut: (BigInt(f.earned)-1n).toString(), payoutFees: '1', available: '0', blocked: '0' });
    const request=await f.open('return-full',2);
    const handling=new ReturnHandlingService(scoped,f.outbox,new ReturnRestockService());
    await handling.receive(request.returnId,f.order.sellerUser,'receive',f.shipment.warehouse_id);
    await handling.inspect(request.returnId,f.order.sellerUser,'inspect',[{ orderItemId: f.item.id, sellable: 0, unsellable: 2, rejected: 0, condition: 'Accepted' }]);
    await new ReturnRefundService(scoped,f.outbox,new FixtureReturnRefundPolicy()).runBatch('test');
    const refunds=new LateRefundService(scoped,f.outbox,new RefundRegistry(new FixtureRefundProvider()));
    await refunds.runBatch('test',1);
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND event_type='refund.execute' AND status='ready'", [f.order.parent]));
    await refunds.runBatch('test',1);
    expect(await f.ledger.runBatch('test')).toEqual({ claimed: 1, errors: 0 });
    const [reversal]=await scoped.query("SELECT seller_amount FROM seller_ledger_calculations WHERE seller_order_id=$1 AND kind='refund_reversal'", [f.order.sellerOrder]);
    expect(await f.payouts.balance(f.seller)).toMatchObject({ paidOut: (BigInt(f.earned)-1n).toString(), payoutFees: '1', debt: reversal.seller_amount, available: '0' });
    expect(await f.payouts.request(f.seller,'full',f.earned)).toEqual({ id: payout.id, status: 'succeeded' });
  },60_000);

  it('nets refund debt against returned reservations before the next payout', async () => {
    const f=await payoutOrder();
    await f.payouts.releaseDue();
    const first=await f.payouts.request(f.seller,'first','50');
    f.adapter.result='pending';
    await f.payouts.runBatch('test');
    const request=await f.open('return-all',2);
    const handling=new ReturnHandlingService(scoped,f.outbox,new ReturnRestockService());
    await handling.receive(request.returnId,f.order.sellerUser,'receive',f.shipment.warehouse_id);
    await handling.inspect(request.returnId,f.order.sellerUser,'inspect',[{ orderItemId: f.item.id, sellable: 0, unsellable: 2, rejected: 0, condition: 'Accepted' }]);
    await new ReturnRefundService(scoped,f.outbox,new FixtureReturnRefundPolicy()).runBatch('test');
    const refunds=new LateRefundService(scoped,f.outbox,new RefundRegistry(new FixtureRefundProvider()));
    await refunds.runBatch('test',1);
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND event_type='refund.execute' AND status='ready'", [f.order.parent]));
    await refunds.runBatch('test',1);
    expect(await f.ledger.runBatch('test')).toEqual({ claimed: 1, errors: 0 });
    f.adapter.result='failed';
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND status='ready'", [first.id]));
    await f.payouts.runBatch('test');
    expect(await f.payouts.balance(f.seller)).toMatchObject({ available: '5', debt: '45', blocked: '0' });
    await f.payouts.request(f.seller,'netted','5');
    expect(await f.payouts.balance(f.seller)).toMatchObject({ available: '0', debt: '0', blocked: '5' });
    f.adapter.result='succeeded';
    await f.payouts.runBatch('test');
    expect(await f.payouts.balance(f.seller)).toMatchObject({ paidOut: '4', payoutFees: '1', debt: '0', blocked: '0' });
  },60_000);

  it('cancels an uninitiated payout when a refund creates debt', async () => {
    const f=await payoutOrder();
    await f.payouts.releaseDue();
    const payout=await f.payouts.request(f.seller,'full',f.earned);
    const request=await f.open('return-all',2);
    const handling=new ReturnHandlingService(scoped,f.outbox,new ReturnRestockService());
    await handling.receive(request.returnId,f.order.sellerUser,'receive',f.shipment.warehouse_id);
    await handling.inspect(request.returnId,f.order.sellerUser,'inspect',[{ orderItemId: f.item.id, sellable: 0, unsellable: 2, rejected: 0, condition: 'Accepted' }]);
    await new ReturnRefundService(scoped,f.outbox,new FixtureReturnRefundPolicy()).runBatch('test');
    const refunds=new LateRefundService(scoped,f.outbox,new RefundRegistry(new FixtureRefundProvider()));
    await refunds.runBatch('test',1);
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND event_type='refund.execute' AND status='ready'", [f.order.parent]));
    await refunds.runBatch('test',1);
    await f.ledger.runBatch('test');
    expect(await f.payouts.runBatch('test')).toEqual({ claimed: 1, errors: 0 });
    expect(f.adapter.initiations).toBe(0);
    expect(await f.payouts.request(f.seller,'full',f.earned)).toEqual({ id: payout.id, status: 'cancelled' });
    expect(await f.payouts.balance(f.seller)).toMatchObject({ available: '5', blocked: '0', paidOut: '0' });
  },60_000);

  it('issues one parent receipt and waits for it before a seller refund correction', async () => {
    const order=await makeOrder(true);
    await pay();
    const outbox=new OutboxService(scoped);
    const policy=new FixtureFiscalPolicy();
    const adapter=new FixtureFiscalProvider();
    const providers=new FixtureFiscalProviders(adapter);
    const fiscal=new FiscalDocumentService(scoped,outbox,policy,providers);
    expect(await new FiscalDocumentService(scoped,outbox,new UnconfiguredFiscalPolicy(),new UnconfiguredFiscalProviders()).runBatch('test'))
      .toEqual({ claimed: 0, errors: 0 });
    policy.invalid=true;
    expect(await fiscal.runBatch('test',1)).toEqual({ claimed: 1, errors: 1 });
    const [none]=await scoped.query('SELECT count(*) AS n FROM fiscal_documents WHERE parent_order_id=$1', [order.parent]);
    expect(none.n).toBe('0');
    policy.invalid=false;
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND event_type='fiscal.payment_recorded'", [order.parent]));
    expect(await fiscal.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    adapter.result='pending';
    expect(await fiscal.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    const [receipt]=await scoped.query("SELECT id,status,amount FROM fiscal_documents WHERE parent_order_id=$1 AND kind='receipt'", [order.parent]);
    const [alloc]=await scoped.query('SELECT count(*) AS n,sum(amount) AS amount FROM fiscal_allocations WHERE document_id=$1', [receipt.id]);
    expect(alloc).toMatchObject({ n: '2', amount: receipt.amount });
    expect(receipt.status).toBe('processing');
    await decisions().reject(order.sellerOrder,order.sellerUser,'reject-fiscal','Unavailable');
    const refunds=new LateRefundService(scoped,outbox,new RefundRegistry(new FixtureRefundProvider()));
    await refunds.runBatch('test',1);
    await refunds.runBatch('test',1);
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND event_type='refund.execute' AND status='ready'", [order.parent]));
    await refunds.runBatch('test',1);
    expect(await fiscal.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    const [waiting]=await scoped.query("SELECT error_category FROM outbox_events WHERE aggregate_id=$1 AND event_type='fiscal.refund_recorded'", [order.parent]);
    expect(waiting.error_category).toBe('awaiting_fiscal_receipt');
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND event_type='fiscal.issue' AND status='ready'", [receipt.id]));
    adapter.result='mismatch';
    expect(await fiscal.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    const [unresolved]=await scoped.query('SELECT status FROM fiscal_documents WHERE id=$1', [receipt.id]);
    expect(unresolved.status).toBe('processing');
    adapter.result='issued';
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND event_type='fiscal.issue' AND status='ready'", [receipt.id]));
    await fiscal.runBatch('test',1);
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND event_type='fiscal.refund_recorded' AND status='ready'", [order.parent]));
    await fiscal.runBatch('test',1);
    await fiscal.runBatch('test',1);
    const docs=await scoped.query('SELECT id,kind,status,original_document_id FROM fiscal_documents WHERE parent_order_id=$1 ORDER BY kind', [order.parent]);
    expect(docs).toEqual([expect.objectContaining({ kind: 'correction', status: 'issued', original_document_id: receipt.id }),
      expect.objectContaining({ kind: 'receipt', status: 'issued' })]);
    expect(adapter.issues).toBe(2);
    await expect(committed((m) => new CreateFiscalDocuments1796440000000().down(m.queryRunner!))).rejects.toThrow('Fiscal history exists');
  },60_000);

  it('records the approved skip decision for a late capture without issuing a receipt', async () => {
    const order=await makeOrder();
    const payment=worker(new FixtureProvider()).worker;
    await payment.runBatch('test',1);
    await expire(order.parent);
    await expiry().expire(order.parent);
    await payment.runBatch('test',1);
    const outbox=new OutboxService(scoped);
    const fiscal=new FiscalDocumentService(scoped,outbox,new FixtureFiscalPolicy(),
      new FixtureFiscalProviders(new FixtureFiscalProvider()));
    expect(await fiscal.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    const refunds=new LateRefundService(scoped,outbox,new RefundRegistry(new FixtureRefundProvider()));
    await refunds.runBatch('test',1);
    await refunds.runBatch('test',1);
    await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND event_type='refund.execute' AND status='ready'", [order.parent]));
    await refunds.runBatch('test',1);
    expect(await fiscal.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    const decisions=await scoped.query('SELECT outcome FROM fiscal_decisions WHERE parent_order_id=$1', [order.parent]);
    expect(decisions).toEqual([{ outcome: 'skip' },{ outcome: 'skip' }]);
    const [docs]=await scoped.query('SELECT count(*) AS n FROM fiscal_documents WHERE parent_order_id=$1', [order.parent]);
    expect(docs.n).toBe('0');
  });

  it('links separate partial return corrections to the original receipt', async () => {
    const f=await payoutOrder();
    const fiscal=new FiscalDocumentService(scoped,f.outbox,new FixtureFiscalPolicy(),new FixtureFiscalProviders(new FixtureFiscalProvider()));
    await fiscal.runBatch('test',1);
    await fiscal.runBatch('test',1);
    const [receipt]=await scoped.query("SELECT id,amount FROM fiscal_documents WHERE parent_order_id=$1 AND kind='receipt'", [f.order.parent]);
    const handling=new ReturnHandlingService(scoped,f.outbox,new ReturnRestockService());
    const refunds=new LateRefundService(scoped,f.outbox,new RefundRegistry(new FixtureRefundProvider()));
    for (const key of ['first','second']) {
      const request=await f.open(key,1);
      await handling.receive(request.returnId,f.order.sellerUser,'receive-' + key,f.shipment.warehouse_id);
      await handling.inspect(request.returnId,f.order.sellerUser,'inspect-' + key,[{ orderItemId: f.item.id, sellable: 0, unsellable: 1, rejected: 0, condition: 'Accepted' }]);
      await new ReturnRefundService(scoped,f.outbox,new FixtureReturnRefundPolicy()).runBatch('test');
      await refunds.runBatch('test',1);
      await committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND event_type='refund.execute' AND status='ready'", [f.order.parent]));
      await refunds.runBatch('test',1);
      expect(await fiscal.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
      expect(await fiscal.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    }
    const [corrections]=await scoped.query("SELECT count(*) AS n,sum(amount) AS amount FROM fiscal_documents WHERE original_document_id=$1 AND status='issued'", [receipt.id]);
    expect(corrections.n).toBe('2');
    expect(BigInt(corrections.amount)).toBeLessThan(BigInt(receipt.amount));
  },60_000);

  it('projects localized notifications once and reconciles delivery attempts', async () => {
    const order=await makeOrder(true);
    await pay();
    const outbox=new OutboxService(scoped);
    const adapter=new FixtureNotificationProvider();
    const center=new NotificationCenterService(scoped,outbox,new FixtureNotificationPreferences(order.buyer),new FixtureNotificationProviders(adapter));
    expect(await center.runBatch('test',1)).toEqual({ claimed: 1, errors: 0 });
    const [count]=await scoped.query("SELECT count(*) AS n FROM notifications n JOIN outbox_events e ON e.id=n.source_event_id WHERE e.aggregate_id=$1", [order.parent]);
    expect(count.n).toBe('3');
    const buyer=await center.list(order.buyer,'uz');
    expect(buyer.items).toHaveLength(1);
    expect(buyer.items[0].text).toContain('to‘lov qabul qilindi');
    expect((await center.list(order.buyer,'ru')).items[0].text).toContain('Оплата');
    await committed((m) => enqueueNotification(outbox,m,'order_paid',order.parent,order.attempt));
    await expect(center.markRead(order.sellerUser,buyer.items[0].id)).rejects.toThrow();
    await center.markRead(order.buyer,buyer.items[0].id);
    await center.markRead(order.buyer,buyer.items[0].id);
    expect((await center.list(order.buyer,'en')).items[0].readAt).not.toBeNull();
    await center.runBatch('test',1);
    expect(adapter.sends).toBe(1);
    const [delivery]=await scoped.query("SELECT id FROM notification_deliveries WHERE notification_id=$1", [buyer.items[0].id]);
    const due=() => committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND status='ready'", [delivery.id]));
    adapter.result='mismatch';
    await due();
    await center.runBatch('test',1);
    const [pending]=await scoped.query('SELECT status FROM notification_deliveries WHERE id=$1', [delivery.id]);
    expect(pending.status).toBe('processing');
    adapter.result='sent';
    await due();
    await center.runBatch('test',1);
    const attempts=await scoped.query('SELECT outcome FROM notification_delivery_attempts WHERE delivery_id=$1', [delivery.id]);
    expect(attempts.map((a: { outcome: string }) => a.outcome).sort()).toEqual(['started','pending','started','unknown','started','sent'].sort());
    expect([adapter.sends,adapter.lookups]).toEqual([1,2]);
    await decisions().accept(order.sellerOrder,order.sellerUser,'accept-notify');
    await center.runBatch('test',1);
    const page=await center.list(order.buyer,'en',1);
    expect(page.nextCursor).not.toBeNull();
    const next=await center.list(order.buyer,'en',1,page.nextCursor!);
    expect(next.items[0].id).not.toBe(page.items[0].id);
    const defaultCenter=new NotificationCenterService(scoped,outbox,new CenterOnlyNotificationPreferences(),new UnconfiguredNotificationProviders());
    expect(await defaultCenter.runBatch('test',1)).toEqual({ claimed: 0, errors: 0 });
  },60_000);

  it('retries a send only after a conclusive lookup absence', async () => {
    const order=await makeOrder();
    await pay();
    const outbox=new OutboxService(scoped);
    const adapter=new FixtureNotificationProvider();
    const center=new NotificationCenterService(scoped,outbox,new FixtureNotificationPreferences(order.buyer),new FixtureNotificationProviders(adapter));
    await center.runBatch('test',1);
    adapter.result='unknown';
    await center.runBatch('test',1);
    const [delivery]=await scoped.query(`SELECT d.id FROM notification_deliveries d JOIN notifications n ON n.id=d.notification_id
      WHERE n.user_id=$1 AND n.template_key='order_paid_buyer'`, [order.buyer]);
    const due=() => committed((m) => m.query("UPDATE outbox_events SET next_retry_at=clock_timestamp()-interval '1 second' WHERE aggregate_id=$1 AND status='ready'", [delivery.id]));
    adapter.result='not_found';
    await due();
    await center.runBatch('test',1);
    const [pending]=await scoped.query('SELECT status FROM notification_deliveries WHERE id=$1', [delivery.id]);
    expect(pending.status).toBe('pending');
    adapter.result='sent';
    await due();
    await center.runBatch('test',1);
    expect([adapter.sends,adapter.lookups]).toEqual([2,1]);
    const [sent]=await scoped.query('SELECT status FROM notification_deliveries WHERE id=$1', [delivery.id]);
    expect(sent.status).toBe('sent');
  },60_000);

  it('reports captured allocations and seller payout totals without changing balances', async () => {
    const f=await payoutOrder();
    await f.payouts.releaseDue();
    await f.payouts.request(f.seller,'report','50');
    await f.payouts.runBatch('test');
    const reports=new FinancialReportService(scoped);
    const parent=await reports.parent(f.order.parent);
    expect(parent.payments).toHaveLength(1);
    expect(parent.payments[0]).toMatchObject({ captured: parent.orderTotal, allocated: parent.orderTotal, differences: [] });
    const seller=await reports.seller(f.seller);
    expect(seller.payoutTotals).toEqual({ reserved: '0', paid: '50' });
    expect(seller.balances).toMatchObject({ paid_out: '49', payout_fee: '1' });
    expect(seller.settlement).toMatchObject({ pending: '0', blocked: '0', available: (BigInt(f.earned)-50n).toString(), debt: '0' });
    expect(seller.differences).toEqual([]);
  },60_000);
});
