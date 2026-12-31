import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

export type QuoteRow = {
  id: string; buyer_user_id: string; cart_fingerprint: string; currency: string;
  calculation_version: string; payload_hash: string; delivery_address_snapshot: unknown; policy_snapshot?: unknown;
  items_subtotal_amount: string; discount_amount: string; delivery_amount: string;
  tax_amount: string | null; grand_total_amount: string; expires_at: Date;
};
export type QuoteItemRow = {
  id: string; cart_item_id: string; product_id: string; variant_id: string; seller_profile_id: string;
  requested_quantity: number; is_available: boolean; selected: boolean;
  product_name_snapshot: string; variant_name_snapshot: string; sku_snapshot: string; attributes_snapshot: unknown;
  current_unit_price: string | null; marketplace_discount_amount: string; seller_discount_amount: string;
  discount_inputs_snapshot: unknown; gross_line_amount: string; net_line_amount: string;
};
export type ShipmentRow = {
  id: string; seller_profile_id: string; warehouse_id: string; delivery_fee: string;
  tariff_id: string; tariff_version: string; route_version: string | null; tariff_inputs_snapshot: unknown;
  destination_snapshot: unknown; delivery_mode: string; road_distance_m: number; eta_value: string;
  eta_unit: string; route_provider: string; route_reference: string | null; route_calculated_at: Date;
};
export type ShipmentItemRow = { quote_shipment_id: string; quote_item_id: string; quantity: number };
export type LockedVariant = {
  id: string; product_id: string; name: string; sku: string; price_uzs: number;
  inventory_source: string; is_archived: boolean;
};
export type CheckoutPolicyInput = {
  parentOrderId: string; buyerUserId: string; quote: QuoteRow; items: QuoteItemRow[];
  shipments: ShipmentRow[]; allocations: ShipmentItemRow[]; variants: LockedVariant[];
  sellerOrderIds: ReadonlyMap<string, string>;
};
export type CheckoutPolicyResult = {
  publicOrderNumber: string; paymentProvider: string;
  addressSnapshot: unknown;
  items: ReadonlyMap<string, {
    unitPrice: string; marketplaceDiscount: string; sellerDiscount: string; discountInputs: unknown;
    attributesSnapshot: unknown; discountAllocation: unknown; returnPolicy: unknown; pricingVersion: string;
  }>;
  shipments: ReadonlyMap<string, { deliveryFee: string; tariffVersion: string; routeVersion: string | null }>;
  sellers: ReadonlyMap<string, {
    orderNumber: string; commissionRateBps: number; commissionPolicyVersion: string; taxAmount: string | null;
  }>;
};

/**
 * Implement only after the marketplace policies are approved. Resolve and lock
 * current address/revision, pricing/promotion limits, commission, delivery
 * tariff/route validity, tax and return policy using this transaction's manager.
 * Never perform network I/O here. Route evidence must already be available.
 * Results must describe current authoritative values, never echo client input.
 */
@Injectable()
export abstract class CheckoutPolicy {
  abstract revalidate(manager: EntityManager, input: CheckoutPolicyInput): Promise<CheckoutPolicyResult>;
}

@Injectable()
export class UnconfiguredCheckoutPolicy extends CheckoutPolicy {
  async revalidate(_manager: EntityManager, _input: CheckoutPolicyInput): Promise<CheckoutPolicyResult> {
    throw new ServiceUnavailableException('Checkout policies are not configured');
  }
}
