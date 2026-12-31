import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { checkoutCartFingerprint } from './checkout-cart-fingerprint.js';
import { QuoteCalculationPolicy } from './quote-policy.js';
import type { QuoteCalculation, QuoteCartLine, QuoteBalance } from './quote-policy.js';
import { QuoteSnapshotReader } from './quote-snapshot.reader.js';

const invalid = (): never => { throw new ServiceUnavailableException('Quote policy returned inconsistent evidence'); };
const money = (value: string): bigint => {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,19})$/.test(value)) return invalid();
  return BigInt(value);
};
const amount = (value: bigint): string => {
  const result = value.toString();
  money(result);
  return result;
};
function canonical(value: unknown): unknown {
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) return invalid();
    return value.toISOString();
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === 'object' && value && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(([k,v]) => [k,canonical(v)]));
  }
  return invalid();
}
const json = (value: unknown) => JSON.stringify(canonical(value));

@Injectable()
export class CheckoutQuoteService {
  constructor(private readonly dataSource: DataSource, private readonly reader: QuoteSnapshotReader,
    private readonly policy: QuoteCalculationPolicy) {}

  async create(buyerUserId: string, addressId: string, promoCodes: string[] = [], selection?: string[]) {
    const snapshot = await this.reader.read(buyerUserId);
    const requested = selection ?? snapshot.lines.map((l) => l.cart_item_id);
    if (!requested.length || new Set(requested).size !== requested.length) throw new BadRequestException('Invalid cart selection');
    if (requested.some((id) => !snapshot.lines.some((l) => l.cart_item_id === id))) {
      throw new ConflictException('Cart selection changed');
    }
    const calculation = await this.policy.calculate({ buyerUserId, addressId, promoCodes, selectedCartItemIds: requested, ...snapshot });
    const quoteId = randomUUID();
    const prepared = this.prepare(buyerUserId, addressId, snapshot.lines, snapshot.balances, calculation, new Set(requested));
    const fingerprint = checkoutCartFingerprint(snapshot.lines.map((l) => ({
      id: l.cart_item_id, variant_id: l.variant_id, quantity: l.quantity,
    })));
    const policySnapshot = { ...calculation.policySnapshot, selectedCartItemIds: prepared.selectedCartItemIds };
    const hash = createHash('sha256').update(json(['quote-v1', quoteId, buyerUserId, fingerprint,
      calculation.calculationVersion, calculation.expiresAt, calculation.addressSnapshot,
      policySnapshot, prepared.items, prepared.shipments, prepared.totals])).digest('hex');
    await this.dataSource.transaction('READ COMMITTED', async (manager) => {
      const inserted = await manager.query(
        'INSERT INTO checkout_quotes (id,buyer_user_id,cart_fingerprint,currency,calculation_version,payload_hash,' +
        'delivery_address_snapshot,policy_snapshot,items_subtotal_amount,discount_amount,delivery_amount,tax_amount,' +
        'grand_total_amount,expires_at) SELECT $1,$2,$3,\'UZS\',$4,$5,$6::jsonb,$7::jsonb,$8,$9,$10,$11,$12,$13 ' +
        'WHERE $13::timestamptz > clock_timestamp() RETURNING id',
        [quoteId,buyerUserId,fingerprint,calculation.calculationVersion,hash,json(calculation.addressSnapshot),
          json(policySnapshot),prepared.totals.items,prepared.totals.discount,prepared.totals.delivery,
          prepared.totals.tax,prepared.totals.total,calculation.expiresAt],
      ) as Array<{ id: string }>;
      if (!inserted.length) return invalid();
      for (const i of prepared.items) {
        await manager.query(
          'INSERT INTO checkout_quote_items (id,quote_id,buyer_user_id,cart_item_id,product_id,variant_id,seller_profile_id,' +
          'requested_quantity,is_available,unavailable_reason,product_name_snapshot,variant_name_snapshot,sku_snapshot,' +
          'attributes_snapshot,old_unit_price,current_unit_price,marketplace_discount_amount,seller_discount_amount,' +
          'discount_inputs_snapshot,gross_line_amount,net_line_amount) VALUES ' +
          '($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18,$19::jsonb,$20,$21)',
          [i.id,quoteId,buyerUserId,i.cartItemId,i.productId,i.variantId,i.sellerId,i.quantity,i.available,i.reason,
            i.productName,i.variantName,i.sku,json(i.attributes),i.oldPrice,i.price,i.marketplaceDiscount,
            i.sellerDiscount,json(i.discountInputs),i.gross,i.net],
        );
      }
      for (const s of prepared.shipments) {
        await manager.query(
          'INSERT INTO checkout_quote_shipments (id,quote_id,buyer_user_id,seller_profile_id,warehouse_id,delivery_mode,' +
          'road_distance_m,eta_value,eta_unit,route_provider,route_reference,route_version,route_calculated_at,' +
          'tariff_id,tariff_version,tariff_inputs_snapshot,delivery_fee,destination_snapshot) VALUES ' +
          '($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17,$18::jsonb)',
          [s.id,quoteId,buyerUserId,s.sellerId,s.warehouseId,s.deliveryMode,s.roadDistanceM,s.etaValue,s.etaUnit,
            s.routeProvider,s.routeReference,s.routeVersion,s.routeCalculatedAt,s.tariffId,s.tariffVersion,
            json(s.tariffInputs),s.deliveryFee,json(s.destinationSnapshot)],
        );
        for (const a of s.allocations) {
          await manager.query(
            'INSERT INTO checkout_quote_shipment_items (quote_shipment_id,quote_item_id,quote_id,seller_profile_id,quantity) ' +
            'VALUES ($1,$2,$3,$4,$5)', [s.id,a.itemId,quoteId,s.sellerId,a.quantity],
          );
        }
      }
    });
    return this.getOwned(buyerUserId, quoteId);
  }

  private prepare(buyer: string, address: string, lines: QuoteCartLine[], balances: QuoteBalance[], c: QuoteCalculation, requested: Set<string>) {
    if (!c || !c.calculationVersion?.trim() || c.calculationVersion.length > 64 ||
      !(c.expiresAt instanceof Date) || !Number.isFinite(c.expiresAt.getTime()) ||
      !c.addressSnapshot || c.addressSnapshot.buyerUserId !== buyer || c.addressSnapshot.addressId !== address ||
      !c.addressSnapshot.revision?.trim() || !c.policySnapshot?.version?.trim() || !c.policySnapshot.sellerPolicies ||
      c.lines.size !== lines.length || !Array.isArray(c.shipments)) return invalid();
    const items = lines.map((l) => {
      const p = c.lines.get(l.cart_item_id);
      if (!p || typeof p.available !== 'boolean') return invalid();
      if (p.oldUnitPrice !== null) money(p.oldUnitPrice);
      const eligible = l.product_status === 'approved' && l.seller_approval === 'approved' &&
        l.seller_status === 'active' && l.seller_archived_at === null && l.category_active &&
        !l.variant_archived && l.inventory_source === 'warehouse';
      if (p.available && (!eligible || p.unitPrice === null || p.unavailableReason !== null)) return invalid();
      if (!p.available && (!p.unavailableReason?.trim() || p.unavailableReason.length > 64 ||
        p.unitPrice !== null || p.marketplaceDiscount !== '0' || p.sellerDiscount !== '0')) return invalid();
      const gross = p.unitPrice === null ? 0n : money(p.unitPrice) * BigInt(l.quantity);
      const discount = money(p.marketplaceDiscount) + money(p.sellerDiscount);
      if (discount > gross) return invalid();
      if (p.available) {
        const seller = c.policySnapshot.sellerPolicies[l.seller_profile_id];
        if (!seller || !Number.isInteger(seller.commissionRateBps) || seller.commissionRateBps < 0 ||
          seller.commissionRateBps > 10000 || !seller.commissionPolicyVersion?.trim()) return invalid();
      }
      return { id: randomUUID(), cartItemId: l.cart_item_id, productId: l.product_id, variantId: l.variant_id,
        sellerId: l.seller_profile_id, quantity: l.quantity, productName: l.product_name, variantName: l.variant_name,
        sku: l.sku, attributes: l.attributes, available: p.available, reason: p.unavailableReason,
        oldPrice: p.oldUnitPrice, price: p.unitPrice, marketplaceDiscount: p.marketplaceDiscount,
        sellerDiscount: p.sellerDiscount, discountInputs: p.discountInputs, gross: amount(gross), net: amount(gross - discount) };
    });
    const byCart = new Map(items.map((i) => [i.cartItemId,i]));
    const allocated = new Map<string, number>();
    const used = new Map<string, bigint>();
    const shipmentKeys = new Set<string>();
    const shipments = c.shipments.map((s) => {
      const key = [s.sellerId,s.warehouseId,s.deliveryMode].join(':');
      if (shipmentKeys.has(key) || !['marketplace_courier','seller_delivery'].includes(s.deliveryMode) ||
        !Number.isSafeInteger(s.roadDistanceM) || s.roadDistanceM < 0 ||
        !/^\d{1,9}(\.\d{1,3})?$/.test(s.etaValue) || !s.etaUnit?.trim() || !s.routeProvider?.trim() ||
        !s.tariffId?.trim() || !s.tariffVersion?.trim() || !s.allocations.length) return invalid();
      shipmentKeys.add(key);
      money(s.deliveryFee);
      const seen = new Set<string>();
      const allocations = s.allocations.map((a) => {
        const i = byCart.get(a.cartItemId);
        if (!i?.available || !requested.has(i.cartItemId) || i.sellerId !== s.sellerId || seen.has(i.id) ||
          !Number.isSafeInteger(a.quantity) || a.quantity < 1) return invalid();
        seen.add(i.id);
        const balance = balances.find((b) => b.warehouse_id === s.warehouseId && b.variant_id === i.variantId &&
          b.seller_id === s.sellerId && b.latitude !== null && b.longitude !== null);
        if (!balance) return invalid();
        const pair = s.warehouseId + ':' + i.variantId;
        const total = (used.get(pair) ?? 0n) + BigInt(a.quantity);
        if (total > BigInt(balance.available)) return invalid();
        used.set(pair,total);
        allocated.set(i.id,(allocated.get(i.id) ?? 0) + a.quantity);
        return { itemId: i.id, quantity: a.quantity };
      });
      return { ...s, id: randomUUID(), allocations };
    });
    const planned = items.filter((i) => i.available && requested.has(i.cartItemId));
    if (planned.some((i) => allocated.get(i.id) !== i.quantity)) return invalid();
    const subtotal = planned.reduce((v,i) => v + BigInt(i.net),0n);
    const discount = planned.reduce((v,i) => v + BigInt(i.marketplaceDiscount) + BigInt(i.sellerDiscount),0n);
    const delivery = shipments.reduce((v,s) => v + BigInt(s.deliveryFee),0n);
    const tax = c.taxAmount === null ? null : amount(money(c.taxAmount));
    if (!planned.length && tax !== null && tax !== '0') return invalid();
    return { items, shipments, selectedCartItemIds: planned.map((i) => i.cartItemId).sort(), totals: { items: amount(subtotal), discount: amount(discount), delivery: amount(delivery),
      tax, total: amount(subtotal + delivery + BigInt(tax ?? '0')) } };
  }

  async getOwned(buyer: string, id: string) {
    const [quote] = await this.dataSource.query(
      'SELECT id,currency,calculation_version,payload_hash,items_subtotal_amount,discount_amount,delivery_amount,' +
      "tax_amount,grand_total_amount,created_at,expires_at,policy_snapshot->'selectedCartItemIds' AS selected_cart_item_ids FROM checkout_quotes WHERE id=$1 AND buyer_user_id=$2", [id,buyer],
    ) as Array<Record<string, unknown>>;
    if (!quote) throw new NotFoundException('Quote topilmadi');
    const items = await this.dataSource.query(
      'SELECT id,cart_item_id,product_id,variant_id,seller_profile_id,requested_quantity,is_available,unavailable_reason,' +
      'product_name_snapshot,variant_name_snapshot,sku_snapshot,attributes_snapshot,old_unit_price,current_unit_price,' +
      'marketplace_discount_amount,seller_discount_amount,gross_line_amount,net_line_amount ' +
      'FROM checkout_quote_items WHERE quote_id=$1 ORDER BY cart_item_id', [id],
    ) as Array<Record<string, unknown>>;
    const shipments = await this.dataSource.query(
      'SELECT id,seller_profile_id,delivery_mode,road_distance_m,eta_value,eta_unit,delivery_fee ' +
      'FROM checkout_quote_shipments WHERE quote_id=$1 ORDER BY id', [id],
    ) as Array<Record<string, unknown>>;
    const allocations = await this.dataSource.query(
      'SELECT quote_shipment_id,quote_item_id,quantity FROM checkout_quote_shipment_items WHERE quote_id=$1 ' +
      'ORDER BY quote_shipment_id,quote_item_id', [id],
    ) as Array<{ quote_shipment_id: string }>;
    return { ...quote, items, shipments: shipments.map((s) => ({ ...s,
      allocations: allocations.filter((a) => a.quote_shipment_id === s.id) })) };
  }
}
