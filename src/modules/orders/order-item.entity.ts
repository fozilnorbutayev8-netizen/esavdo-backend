import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('order_items')
export class OrderItem {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid', { name: 'seller_order_id' }) sellerOrderId: string;
  @Column('uuid', { name: 'seller_profile_id' }) sellerProfileId: string;
  @Column('uuid', { name: 'product_id' }) productId: string;
  @Column('uuid', { name: 'variant_id' }) variantId: string;
  @Column('integer') quantity: number;
  @Column('varchar', { name: 'product_name_snapshot', length: 255 }) productNameSnapshot: string;
  @Column('varchar', { name: 'variant_name_snapshot', length: 150 }) variantNameSnapshot: string;
  @Column('varchar', { name: 'sku_snapshot', length: 40 }) skuSnapshot: string;
  @Column('jsonb', { name: 'attributes_snapshot', default: () => "'{}'::jsonb" }) attributesSnapshot: unknown;
  @Column('numeric', { name: 'unit_price_snapshot', precision: 20, scale: 0 }) unitPriceSnapshot: string;
  @Column('numeric', { name: 'gross_line_amount', precision: 20, scale: 0 }) grossLineAmount: string;
  @Column('numeric', { name: 'marketplace_discount_amount', precision: 20, scale: 0 }) marketplaceDiscountAmount: string;
  @Column('numeric', { name: 'seller_discount_amount', precision: 20, scale: 0 }) sellerDiscountAmount: string;
  @Column('numeric', { name: 'discount_amount', precision: 20, scale: 0 }) discountAmount: string;
  @Column('numeric', { name: 'net_line_amount', precision: 20, scale: 0 }) netLineAmount: string;
  @Column('jsonb', { name: 'discount_allocation_snapshot' }) discountAllocationSnapshot: unknown;
  @Column('jsonb', { name: 'return_policy_snapshot' }) returnPolicySnapshot: unknown;
  @Column('varchar', { name: 'pricing_version', length: 64 }) pricingVersion: string;
  @Column('integer', { name: 'cancelled_quantity', default: 0 }) cancelledQuantity: number;
  @Column('integer', { name: 'remaining_unshipped_quantity' }) remainingUnshippedQuantity: number;
  @Column('integer', { name: 'shipped_not_delivered_quantity', default: 0 }) shippedNotDeliveredQuantity: number;
  @Column('integer', { name: 'delivered_pending_completion_quantity', default: 0 }) deliveredPendingCompletionQuantity: number;
  @Column('integer', { name: 'completed_quantity', default: 0 }) completedQuantity: number;
  @Column('integer', { name: 'returned_quantity', default: 0 }) returnedQuantity: number;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}
