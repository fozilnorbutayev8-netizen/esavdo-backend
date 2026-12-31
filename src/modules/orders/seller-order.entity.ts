import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type SellerFulfillmentStatus =
  | 'awaiting_payment' | 'awaiting_seller_confirmation' | 'confirmed' | 'preparing' | 'ready_to_ship'
  | 'partially_shipped' | 'shipped' | 'partially_delivered' | 'delivered' | 'completed' | 'cancelled';
export type SellerCancellationStatus = 'none' | 'partial' | 'full';

@Entity('seller_orders')
export class SellerOrder {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid', { name: 'parent_order_id' }) parentOrderId: string;
  @Column('uuid', { name: 'seller_profile_id' }) sellerProfileId: string;
  @Column('varchar', { name: 'seller_order_number', length: 64 }) sellerOrderNumber: string;
  @Column('varchar', { name: 'fulfillment_status', length: 40, default: 'awaiting_payment' }) fulfillmentStatus: SellerFulfillmentStatus;
  @Column('varchar', { name: 'cancellation_status', length: 16, default: 'none' }) cancellationStatus: SellerCancellationStatus;
  @Column('numeric', { name: 'items_subtotal_amount', precision: 20, scale: 0 }) itemsSubtotalAmount: string;
  @Column('numeric', { name: 'discount_amount', precision: 20, scale: 0 }) discountAmount: string;
  @Column('numeric', { name: 'delivery_amount', precision: 20, scale: 0 }) deliveryAmount: string;
  /** Integer basis points. The commission calculation base remains a policy decision. */
  @Column('integer', { name: 'commission_rate_snapshot' }) commissionRateSnapshot: number;
  @Column('varchar', { name: 'commission_policy_version', length: 64 }) commissionPolicyVersion: string;
  @Column('timestamptz', { name: 'seller_response_deadline_at', nullable: true }) sellerResponseDeadlineAt: Date | null;
  @Column('timestamptz', { name: 'accepted_at', nullable: true }) acceptedAt: Date | null;
  @Column('timestamptz', { name: 'preparation_started_at', nullable: true }) preparationStartedAt: Date | null;
  @Column('timestamptz', { name: 'preparation_deadline_at', nullable: true }) preparationDeadlineAt: Date | null;
  @Column('varchar', { name: 'preparation_policy_version', length: 64, nullable: true }) preparationPolicyVersion: string | null;
  @Column('timestamptz', { name: 'ready_to_ship_at', nullable: true }) readyToShipAt: Date | null;
  @Column('timestamptz', { name: 'rejected_at', nullable: true }) rejectedAt: Date | null;
  @Column('timestamptz', { name: 'cancelled_at', nullable: true }) cancelledAt: Date | null;
  @Column('uuid', { name: 'action_actor_user_id', nullable: true }) actionActorUserId: string | null;
  @Column('text', { name: 'action_reason', nullable: true }) actionReason: string | null;
  @Column('integer', { default: 1 }) version: number;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;
}
