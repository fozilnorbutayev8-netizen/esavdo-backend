import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { InventoryReservationService } from '../inventory/reservations/inventory-reservation.service.js';
import { OrderProjectionService } from '../orders/order-projection.service.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { CheckoutPolicy } from './checkout-policy.js';
import type { QuoteItemRow, QuoteRow, ShipmentItemRow, ShipmentRow } from './checkout-policy.js';
import { CheckoutValidationService } from './checkout-validation.service.js';

export type CheckoutCommand = {
  buyerUserId: string; quoteId: string; consentId: string; idempotencyKey: string; selectedCartItemIds: string[];
};
export type CheckoutResult = { parentOrderId: string; replayed: boolean; state: 'processing' | 'completed' };
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stale = (): never => { throw new ConflictException('Checkout ma’lumotlari o‘zgardi. Yangi quote oling.'); };
const sum = (values: string[]) => values.reduce((a, b) => a + BigInt(b), 0n).toString();

/**
 * Internal entry point. The caller supplies buyerUserId from authenticated buyer
 * context. No provider calls or independent transactions are allowed in the policy.
 */
@Injectable()
export class CheckoutOrchestrationService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly validation: CheckoutValidationService,
    private readonly policy: CheckoutPolicy,
    private readonly reservations: InventoryReservationService,
    private readonly projection: OrderProjectionService,
    private readonly outbox: OutboxService,
  ) {}

  async checkout(input: CheckoutCommand): Promise<CheckoutResult> {
    if (!input || !isUUID(input.buyerUserId) || !isUUID(input.quoteId) || !isUUID(input.consentId) ||
      typeof input.idempotencyKey !== 'string' || !/^[a-zA-Z0-9:._/-]{1,255}$/.test(input.idempotencyKey.trim()) ||
      !Array.isArray(input.selectedCartItemIds) || !input.selectedCartItemIds.length ||
      input.selectedCartItemIds.some((id) => typeof id !== 'string' || !isUUID(id))) {
      throw new BadRequestException('Checkout so‘rovi yaroqsiz');
    }
    const buyer = input.buyerUserId.toLowerCase();
    const quoteId = input.quoteId.toLowerCase();
    const consentId = input.consentId.toLowerCase();
    const selectedIds = input.selectedCartItemIds.map((id) => id.toLowerCase()).sort();
    if (new Set(selectedIds).size !== selectedIds.length) throw new BadRequestException('Takrorlangan savat qatori');
    const key = input.idempotencyKey.trim();
    const result = await this.dataSource.transaction('READ COMMITTED', async (manager) => {
      const [quote] = await manager.query(
        'SELECT * FROM checkout_quotes WHERE id=$1 AND buyer_user_id=$2', [quoteId, buyer],
      ) as QuoteRow[];
      const [consent] = await manager.query(
        'SELECT id,quote_hash,consent_hash FROM checkout_consents WHERE id=$1 AND quote_id=$2 AND buyer_user_id=$3',
        [consentId, quoteId, buyer],
      ) as Array<{ id: string; quote_hash: string; consent_hash: string }>;
      if (!quote || !consent) throw new NotFoundException('Quote yoki rozilik topilmadi');
      if (consent.quote_hash !== quote.payload_hash) return stale();
      const requestHash = digest(['checkout-v1', quoteId, quote.payload_hash, consentId, consent.consent_hash, selectedIds]);
      const parentId = randomUUID();
      const [claim] = await manager.query(
        'INSERT INTO checkout_claims (buyer_user_id,idempotency_key,request_hash,parent_order_id) ' +
        'VALUES ($1,$2,$3,$4) ON CONFLICT (buyer_user_id,idempotency_key) DO NOTHING RETURNING id',
        [buyer, key, requestHash, parentId],
      ) as Array<{ id: string }>;
      if (!claim) return { conflictHash: requestHash } as const;
      const quotePolicy = quote.policy_snapshot as { selectedCartItemIds?: string[] } | null;
      if (!Array.isArray(quotePolicy?.selectedCartItemIds) ||
        !isDeepStrictEqual([...quotePolicy.selectedCartItemIds].sort(), selectedIds)) return stale();
      await this.requireLiveQuote(manager, quoteId);
      const items = await manager.query(
        'SELECT q.*,c.selected FROM checkout_quote_items q JOIN checkout_consent_items c ON c.quote_item_id=q.id ' +
        'WHERE q.quote_id=$1 AND c.consent_id=$2 ORDER BY q.id', [quoteId, consentId],
      ) as QuoteItemRow[];
      const selected = items.filter((i) => i.selected);
      const acceptedIds = selected.map((i) => i.cart_item_id).sort();
      if (!isDeepStrictEqual(acceptedIds, selectedIds) || selected.some((i) => !i.is_available)) return stale();
      const shipments = await manager.query(
        'SELECT s.* FROM checkout_quote_shipments s WHERE s.quote_id=$1 AND EXISTS (' +
        'SELECT 1 FROM checkout_quote_shipment_items a JOIN checkout_consent_items c ON c.quote_item_id=a.quote_item_id ' +
        'WHERE a.quote_shipment_id=s.id AND c.consent_id=$2 AND c.selected) ORDER BY s.id', [quoteId, consentId],
      ) as ShipmentRow[];
      const allocations = await manager.query(
        'SELECT a.quote_shipment_id,a.quote_item_id,a.quantity FROM checkout_quote_shipment_items a ' +
        'JOIN checkout_consent_items c ON c.quote_item_id=a.quote_item_id ' +
        'WHERE a.quote_id=$1 AND c.consent_id=$2 AND c.selected ORDER BY a.quote_shipment_id,a.quote_item_id',
        [quoteId, consentId],
      ) as ShipmentItemRow[];
      const itemIds = new Map(selected.map((i) => [i.id, randomUUID()]));
      const sellerIds = [...new Set(selected.map((i) => i.seller_profile_id))].sort();
      const sellerOrderIds = new Map(sellerIds.map((id) => [id, randomUUID()]));
      const correlationId = randomUUID();
      const shipmentMap = new Map(shipments.map((s) => [s.id, s]));
      const prepared = await this.reservations.prepare(manager, {
        type: 'hold', parentOrderId: parentId, operationKey: 'checkout-hold:' + parentId, correlationId,
        actorUserId: buyer, allocations: allocations.map((a) => ({
          orderItemId: itemIds.get(a.quote_item_id)!, warehouseId: shipmentMap.get(a.quote_shipment_id)!.warehouse_id,
          quantity: a.quantity,
        })),
      });
      const locked = await this.validation.lockAndValidate(manager, buyer, quote, items, shipments, allocations);
      const policy = await this.policy.revalidate(manager, {
        parentOrderId: parentId, buyerUserId: buyer, quote, items: selected, shipments, allocations,
        variants: locked.variants, sellerOrderIds,
      });
      if (!isDeepStrictEqual(policy.addressSnapshot, quote.delivery_address_snapshot)) return stale();
      for (const item of selected) {
        const current = policy.items.get(item.id);
        if (!current || current.unitPrice !== item.current_unit_price ||
          current.marketplaceDiscount !== item.marketplace_discount_amount ||
          current.sellerDiscount !== item.seller_discount_amount ||
          !isDeepStrictEqual(current.discountInputs, item.discount_inputs_snapshot) ||
          !isDeepStrictEqual(current.attributesSnapshot, item.attributes_snapshot) ||
          current.discountAllocation == null || current.returnPolicy == null || !current.pricingVersion?.trim()) return stale();
      }
      for (const shipment of shipments) {
        const current = policy.shipments.get(shipment.id);
        if (!current || current.deliveryFee !== shipment.delivery_fee ||
          current.tariffVersion !== shipment.tariff_version || current.routeVersion !== shipment.route_version) return stale();
      }
      const groups = sellerIds.map((sellerId) => {
        const lines = selected.filter((i) => i.seller_profile_id === sellerId);
        const delivery = sum(shipments.filter((s) => s.seller_profile_id === sellerId).map((s) => s.delivery_fee));
        const seller = policy.sellers.get(sellerId);
        const evidence = quote.policy_snapshot as { sellerPolicies?: Record<string, { commissionRateBps: number; commissionPolicyVersion: string }> };
        const commission = evidence.sellerPolicies?.[sellerId];
        if (!commission || !seller || commission.commissionRateBps !== seller.commissionRateBps ||
          commission.commissionPolicyVersion !== seller.commissionPolicyVersion) return stale();
        if (!seller || !seller.orderNumber?.trim() || !seller.commissionPolicyVersion?.trim() ||
          !Number.isInteger(seller.commissionRateBps) || seller.commissionRateBps < 0 || seller.commissionRateBps > 10000 ||
          (seller.taxAmount !== null && !/^\d+$/.test(seller.taxAmount))) return stale();
        const itemsAmount = sum(lines.map((i) => i.net_line_amount));
        const discount = sum(lines.map((i) => sum([i.marketplace_discount_amount, i.seller_discount_amount])));
        return { sellerId, id: sellerOrderIds.get(sellerId)!, lines, delivery, seller, itemsAmount, discount };
      });
      if (!policy.publicOrderNumber?.trim() || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(policy.paymentProvider)) return stale();
      const itemsAmount = sum(groups.map((g) => g.itemsAmount));
      const discount = sum(groups.map((g) => g.discount));
      const delivery = sum(groups.map((g) => g.delivery));
      const taxes = groups.map((g) => g.seller.taxAmount);
      if (taxes.some((t) => t === null) && taxes.some((t) => t !== null)) return stale();
      const tax = taxes.every((t) => t === null) ? null : sum(taxes as string[]);
      if (tax !== quote.tax_amount) return stale();
      await this.requireLiveQuote(manager, quoteId);
      const total = sum([itemsAmount, delivery, tax ?? '0']);
      if (itemsAmount !== quote.items_subtotal_amount || discount !== quote.discount_amount ||
        delivery !== quote.delivery_amount || total !== quote.grand_total_amount) return stale();
      await manager.query(
        'INSERT INTO parent_orders (id,public_order_number,buyer_user_id,checkout_claim_id,currency,items_subtotal_amount,' +
        'discount_amount,delivery_amount,tax_amount,grand_total_amount,accepted_quote_id,accepted_consent_id,' +
        'accepted_quote_hash,accepted_consent_hash,delivery_address_snapshot) ' +
        'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb)',
        [parentId, policy.publicOrderNumber, buyer, claim.id, quote.currency, itemsAmount, discount, delivery, tax, total,
          quoteId, consentId, quote.payload_hash, consent.consent_hash, JSON.stringify(quote.delivery_address_snapshot)],
      );
      const attemptId = randomUUID();
      for (const g of groups) {
        await manager.query(
          'INSERT INTO seller_orders (id,parent_order_id,seller_profile_id,seller_order_number,items_subtotal_amount,' +
          'discount_amount,delivery_amount,commission_rate_snapshot,commission_policy_version) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          [g.id, parentId, g.sellerId, g.seller.orderNumber, g.itemsAmount, g.discount, g.delivery,
            g.seller.commissionRateBps, g.seller.commissionPolicyVersion],
        );
        for (const i of g.lines) {
          const p = policy.items.get(i.id)!;
          await manager.query(
            'INSERT INTO order_items (id,seller_order_id,seller_profile_id,product_id,variant_id,quantity,' +
            'product_name_snapshot,variant_name_snapshot,sku_snapshot,attributes_snapshot,unit_price_snapshot,' +
            'gross_line_amount,marketplace_discount_amount,seller_discount_amount,discount_amount,net_line_amount,' +
            'discount_allocation_snapshot,return_policy_snapshot,pricing_version,remaining_unshipped_quantity) ' +
            'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16,$17::jsonb,$18::jsonb,$19,$6)',
            [itemIds.get(i.id), g.id, g.sellerId, i.product_id, i.variant_id, i.requested_quantity, i.product_name_snapshot,
              i.variant_name_snapshot, i.sku_snapshot, JSON.stringify(i.attributes_snapshot), i.current_unit_price,
              i.gross_line_amount, i.marketplace_discount_amount, i.seller_discount_amount,
              sum([i.marketplace_discount_amount, i.seller_discount_amount]), i.net_line_amount,
              JSON.stringify(p.discountAllocation), JSON.stringify(p.returnPolicy), p.pricingVersion],
          );
        }
      }
      await this.reservations.applyPrepared(manager, prepared);
      await manager.query(
        'INSERT INTO payment_attempts (id,parent_order_id,attempt_number,provider,provider_idempotency_key,amount,currency) ' +
        'VALUES ($1,$2,1,$3,$4,$5,$6)', [attemptId, parentId, policy.paymentProvider, 'payment:' + attemptId, total, quote.currency],
      );
      for (const g of groups) {
        await manager.query(
          'INSERT INTO payment_allocations (payment_attempt_id,parent_order_id,seller_order_id,seller_profile_id,currency,' +
          'items_amount,delivery_amount,tax_amount,total_amount) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          [attemptId, parentId, g.id, g.sellerId, quote.currency, g.itemsAmount, g.delivery, g.seller.taxAmount,
            sum([g.itemsAmount, g.delivery, g.seller.taxAmount ?? '0'])],
        );
      }
      await this.outbox.enqueue(manager, {
        eventType: 'payment.init', aggregateType: 'parent_order', aggregateId: parentId, aggregateVersion: 1,
        idempotencyKey: 'payment:init:' + attemptId, payload: { referenceId: attemptId, correlationId },
      });
      await this.projection.verifyOrderAmounts(manager, parentId);
      const removed = await manager.query(
        'WITH removed AS (DELETE FROM cart_items WHERE cart_id=$1 AND id=ANY($2::uuid[]) RETURNING id) SELECT id FROM removed', [locked.cartId, selectedIds],
      ) as Array<{ id: string }>;
      if (removed.length !== selectedIds.length) return stale();
      await this.requireLiveQuote(manager, quoteId);
      return { parentOrderId: parentId, replayed: false, state: 'processing' as const };
    });
    if ('conflictHash' in result) {
      // Read the winner in a new transaction after the conflicting insert has committed.
      return this.dataSource.transaction('READ COMMITTED', async (manager) => {
        const [prior] = await manager.query(
          'SELECT request_hash,parent_order_id,state FROM checkout_claims WHERE buyer_user_id=$1 AND idempotency_key=$2',
          [buyer, key],
        ) as Array<{ request_hash: string; parent_order_id: string; state: 'processing' | 'completed' }>;
        if (!prior || prior.request_hash !== result.conflictHash) {
          throw new ConflictException('Idempotency kaliti boshqa so‘rovga tegishli');
        }
        return { parentOrderId: prior.parent_order_id, replayed: true, state: prior.state };
      });
    }
    return result;
  }

  private async requireLiveQuote(manager: EntityManager, quoteId: string) {
    const [row] = await manager.query(
      'SELECT expires_at > clock_timestamp() AS live FROM checkout_quotes WHERE id=$1', [quoteId],
    ) as Array<{ live: boolean }>;
    if (!row?.live) return stale();
  }
}
