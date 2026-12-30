import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

export type PaymentStatus =
  | 'pending'
  | 'processing'
  | 'paid'
  | 'failed'
  | 'expired'
  | 'partially_refunded'
  | 'refunded'
  | 'reconciliation_required';

export type OrderStatus =
  | 'awaiting_payment'
  | 'cancelled'
  | 'completed'
  | 'partially_completed'
  | 'partially_cancelled'
  | 'in_progress';

@Entity('parent_orders')
@Unique('UQ_parent_orders_id_buyer', ['id', 'buyerUserId'])
@Unique('UQ_parent_orders_checkout_claim', ['checkoutClaimId'])
export class ParentOrder {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('IX_parent_orders_buyer')
  @Column({ name: 'buyer_user_id', type: 'uuid' })
  buyerUserId: string;

  @Column({ name: 'checkout_claim_id', type: 'uuid' })
  checkoutClaimId: string;

  @Column({ name: 'payment_status', type: 'varchar', length: 32 })
  paymentStatus: PaymentStatus;

  @Column({ name: 'order_status', type: 'varchar', length: 32 })
  orderStatus: OrderStatus;

  @Column({ name: 'payment_expires_at', type: 'timestamptz' })
  paymentExpiresAt: Date;

  @Column({ name: 'items_subtotal_amount', type: 'numeric', precision: 19, scale: 2, default: 0 })
  itemsSubtotalAmount: string;

  @Column({ name: 'delivery_amount', type: 'numeric', precision: 19, scale: 2, default: 0 })
  deliveryAmount: string;

  @Column({ name: 'grand_total_amount', type: 'numeric', precision: 19, scale: 2, default: 0 })
  grandTotalAmount: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
