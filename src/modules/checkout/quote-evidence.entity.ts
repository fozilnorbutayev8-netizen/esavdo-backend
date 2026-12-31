import { Column, CreateDateColumn, Entity, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';

// Monetary values are PostgreSQL numeric strings at the application boundary.
@Entity('checkout_quotes')
export class CheckoutQuote {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid', { name: 'buyer_user_id' }) buyerUserId: string;
  @Column('varchar', { name: 'cart_fingerprint', length: 128 }) cartFingerprint: string;
  @Column('char', { length: 3 }) currency: string;
  @Column('varchar', { name: 'calculation_version', length: 64 }) calculationVersion: string;
  @Column('varchar', { name: 'payload_hash', length: 128 }) payloadHash: string;
  @Column('jsonb', { name: 'policy_snapshot', nullable: true }) policySnapshot: unknown;
  @Column('jsonb', { name: 'delivery_address_snapshot' }) deliveryAddressSnapshot: unknown;
  @Column('numeric', { name: 'items_subtotal_amount', precision: 20, scale: 0 }) itemsSubtotalAmount: string;
  @Column('numeric', { name: 'discount_amount', precision: 20, scale: 0 }) discountAmount: string;
  @Column('numeric', { name: 'delivery_amount', precision: 20, scale: 0 }) deliveryAmount: string;
  @Column('numeric', { name: 'tax_amount', precision: 20, scale: 0, nullable: true }) taxAmount: string | null;
  @Column('numeric', { name: 'grand_total_amount', precision: 20, scale: 0 }) grandTotalAmount: string;
  @Column({ type: 'varchar', name: 'creation_transaction', length: 20, select: false, insert: false, update: false,
    default: () => 'pg_current_xact_id()::text' }) creationTransaction: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
  @Column('timestamptz', { name: 'expires_at' }) expiresAt: Date;
}

@Entity('checkout_quote_items')
export class CheckoutQuoteItem {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid', { name: 'quote_id' }) quoteId: string;
  @Column('uuid', { name: 'buyer_user_id' }) buyerUserId: string;
  @Column('uuid', { name: 'cart_item_id' }) cartItemId: string;
  @Column('uuid', { name: 'product_id' }) productId: string;
  @Column('uuid', { name: 'variant_id' }) variantId: string;
  @Column('uuid', { name: 'seller_profile_id' }) sellerProfileId: string;
  @Column('integer', { name: 'requested_quantity' }) requestedQuantity: number;
  @Column('boolean', { name: 'is_available' }) isAvailable: boolean;
  @Column('varchar', { name: 'unavailable_reason', length: 64, nullable: true }) unavailableReason: string | null;
  @Column('varchar', { name: 'product_name_snapshot', length: 255 }) productNameSnapshot: string;
  @Column('varchar', { name: 'variant_name_snapshot', length: 150 }) variantNameSnapshot: string;
  @Column('varchar', { name: 'sku_snapshot', length: 40 }) skuSnapshot: string;
  @Column('jsonb', { name: 'attributes_snapshot' }) attributesSnapshot: unknown;
  @Column('numeric', { name: 'old_unit_price', precision: 20, scale: 0, nullable: true }) oldUnitPrice: string | null;
  @Column('numeric', { name: 'current_unit_price', precision: 20, scale: 0, nullable: true }) currentUnitPrice: string | null;
  @Column('numeric', { name: 'marketplace_discount_amount', precision: 20, scale: 0 }) marketplaceDiscountAmount: string;
  @Column('numeric', { name: 'seller_discount_amount', precision: 20, scale: 0 }) sellerDiscountAmount: string;
  @Column('jsonb', { name: 'discount_inputs_snapshot' }) discountInputsSnapshot: unknown;
  @Column('numeric', { name: 'gross_line_amount', precision: 20, scale: 0 }) grossLineAmount: string;
  @Column('numeric', { name: 'net_line_amount', precision: 20, scale: 0 }) netLineAmount: string;
}

@Entity('checkout_quote_shipments')
export class CheckoutQuoteShipment {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid', { name: 'quote_id' }) quoteId: string;
  @Column('uuid', { name: 'buyer_user_id' }) buyerUserId: string;
  @Column('uuid', { name: 'seller_profile_id' }) sellerProfileId: string;
  @Column('uuid', { name: 'warehouse_id' }) warehouseId: string;
  @Column('varchar', { name: 'delivery_mode', length: 32 }) deliveryMode: string;
  @Column('integer', { name: 'road_distance_m' }) roadDistanceM: number;
  @Column('numeric', { name: 'eta_value', precision: 12, scale: 3 }) etaValue: string;
  @Column('varchar', { name: 'eta_unit', length: 32 }) etaUnit: string;
  @Column('varchar', { name: 'route_provider', length: 100 }) routeProvider: string;
  @Column('varchar', { name: 'route_reference', length: 255, nullable: true }) routeReference: string | null;
  @Column('varchar', { name: 'route_version', length: 100, nullable: true }) routeVersion: string | null;
  @Column('timestamptz', { name: 'route_calculated_at' }) routeCalculatedAt: Date;
  @Column('varchar', { name: 'tariff_id', length: 100 }) tariffId: string;
  @Column('varchar', { name: 'tariff_version', length: 100 }) tariffVersion: string;
  @Column('jsonb', { name: 'tariff_inputs_snapshot' }) tariffInputsSnapshot: unknown;
  @Column('numeric', { name: 'delivery_fee', precision: 20, scale: 0 }) deliveryFee: string;
  @Column('jsonb', { name: 'destination_snapshot' }) destinationSnapshot: unknown;
}

@Entity('checkout_quote_shipment_items')
export class CheckoutQuoteShipmentItem {
  @PrimaryColumn('uuid', { name: 'quote_shipment_id' }) quoteShipmentId: string;
  @PrimaryColumn('uuid', { name: 'quote_item_id' }) quoteItemId: string;
  @Column('uuid', { name: 'quote_id' }) quoteId: string;
  @Column('uuid', { name: 'seller_profile_id' }) sellerProfileId: string;
  @Column('integer') quantity: number;
}

@Entity('checkout_consents')
export class CheckoutConsent {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid', { name: 'quote_id' }) quoteId: string;
  @Column('uuid', { name: 'buyer_user_id' }) buyerUserId: string;
  @Column('varchar', { name: 'quote_hash', length: 128 }) quoteHash: string;
  @Column('varchar', { name: 'consent_hash', length: 128 }) consentHash: string;
  @Column('jsonb', { name: 'accepted_shipment_plan' }) acceptedShipmentPlan: unknown;
  @CreateDateColumn({ name: 'accepted_at', type: 'timestamptz' }) acceptedAt: Date;
}

@Entity('checkout_consent_items')
export class CheckoutConsentItem {
  @PrimaryColumn('uuid', { name: 'consent_id' }) consentId: string;
  @PrimaryColumn('uuid', { name: 'quote_item_id' }) quoteItemId: string;
  @Column('uuid', { name: 'quote_id' }) quoteId: string;
  @Column('uuid', { name: 'buyer_user_id' }) buyerUserId: string;
  @Column('boolean') selected: boolean;
  @Column('numeric', { name: 'accepted_unit_price', precision: 20, scale: 0, nullable: true }) acceptedUnitPrice: string | null;
}

export const CHECKOUT_EVIDENCE_ENTITIES = [
  CheckoutQuote, CheckoutQuoteItem, CheckoutQuoteShipment,
  CheckoutQuoteShipmentItem, CheckoutConsent, CheckoutConsentItem,
];
