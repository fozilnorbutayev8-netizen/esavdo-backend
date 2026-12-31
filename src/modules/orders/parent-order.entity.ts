import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type ParentOrderStatus =
  | 'awaiting_payment' | 'cancelled' | 'completed' | 'partially_completed' | 'partially_cancelled' | 'in_progress';
export type ParentPaymentStatus =
  | 'pending' | 'processing' | 'paid' | 'failed' | 'expired' | 'partially_refunded' | 'refunded' | 'reconciliation_required';

@Entity('parent_orders')
export class ParentOrder {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('varchar', { name: 'public_order_number', length: 64 }) publicOrderNumber: string;
  @Column('uuid', { name: 'buyer_user_id' }) buyerUserId: string;
  @Column('uuid', { name: 'checkout_claim_id' }) checkoutClaimId: string;
  @Column('char', { length: 3 }) currency: string;
  @Column('varchar', { name: 'order_status', length: 32, default: 'awaiting_payment' }) orderStatus: ParentOrderStatus;
  @Column('varchar', { name: 'payment_status', length: 32, default: 'pending' }) paymentStatus: ParentPaymentStatus;
  @Column('numeric', { name: 'items_subtotal_amount', precision: 20, scale: 0 }) itemsSubtotalAmount: string;
  @Column('numeric', { name: 'discount_amount', precision: 20, scale: 0 }) discountAmount: string;
  @Column('numeric', { name: 'delivery_amount', precision: 20, scale: 0 }) deliveryAmount: string;
  @Column('numeric', { name: 'tax_amount', precision: 20, scale: 0, nullable: true }) taxAmount: string | null;
  @Column('numeric', { name: 'grand_total_amount', precision: 20, scale: 0 }) grandTotalAmount: string;
  @Column('uuid', { name: 'accepted_quote_id' }) acceptedQuoteId: string;
  @Column('uuid', { name: 'accepted_consent_id' }) acceptedConsentId: string;
  @Column('varchar', { name: 'accepted_quote_hash', length: 128 }) acceptedQuoteHash: string;
  @Column('varchar', { name: 'accepted_consent_hash', length: 128 }) acceptedConsentHash: string;
  @Column('jsonb', { name: 'delivery_address_snapshot' }) deliveryAddressSnapshot: unknown;
  @Column('timestamptz', { name: 'payment_expires_at', default: () => "now() + interval '15 minutes'" }) paymentExpiresAt: Date;
  @Column('timestamptz', { name: 'paid_at', nullable: true }) paidAt: Date | null;
  @Column('integer', { default: 1 }) version: number;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;
}
