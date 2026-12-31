import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type PaymentAttemptStatus = 'created' | 'pending' | 'processing' | 'succeeded' | 'failed' | 'cancelled' | 'unknown_reconciliation';
export type ProviderInboxStatus = 'received' | 'processing' | 'processed' | 'ignored' | 'reconciliation_required';

@Entity('payment_attempts')
export class PaymentAttempt {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid', { name: 'parent_order_id' }) parentOrderId: string;
  @Column('integer', { name: 'attempt_number' }) attemptNumber: number;
  @Column('varchar', { length: 64 }) provider: string;
  @Column('varchar', { name: 'provider_idempotency_key', length: 160 }) providerIdempotencyKey: string;
  @Column('varchar', { name: 'provider_transaction_id', length: 160, nullable: true }) providerTransactionId: string | null;
  @Column('numeric', { precision: 20, scale: 0 }) amount: string;
  @Column('char', { length: 3 }) currency: string;
  @Column('varchar', { length: 32, default: 'created' }) status: PaymentAttemptStatus;
  @Column('varchar', { name: 'result_category', length: 64, nullable: true }) resultCategory: string | null;
  @Column('timestamptz', { name: 'resolved_at', nullable: true }) resolvedAt: Date | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;
}

@Entity('payment_allocations')
export class PaymentAllocation {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid', { name: 'payment_attempt_id' }) paymentAttemptId: string;
  @Column('uuid', { name: 'parent_order_id' }) parentOrderId: string;
  @Column('uuid', { name: 'seller_order_id' }) sellerOrderId: string;
  @Column('uuid', { name: 'seller_profile_id' }) sellerProfileId: string;
  @Column('char', { length: 3 }) currency: string;
  @Column('numeric', { name: 'items_amount', precision: 20, scale: 0 }) itemsAmount: string;
  @Column('numeric', { name: 'delivery_amount', precision: 20, scale: 0 }) deliveryAmount: string;
  @Column('numeric', { name: 'tax_amount', precision: 20, scale: 0, nullable: true }) taxAmount: string | null;
  @Column('numeric', { name: 'total_amount', precision: 20, scale: 0 }) totalAmount: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}

@Entity('payment_provider_inbox')
export class PaymentProviderInbox {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('varchar', { length: 64 }) provider: string;
  @Column('varchar', { name: 'provider_event_id', length: 160 }) providerEventId: string;
  @Column('varchar', { name: 'provider_transaction_id', length: 160, nullable: true }) providerTransactionId: string | null;
  @Column('uuid', { name: 'payment_attempt_id', nullable: true }) paymentAttemptId: string | null;
  @Column('varchar', { name: 'event_type', length: 80 }) eventType: string;
  @Column('char', { name: 'payload_sha256', length: 64 }) payloadSha256: string;
  @Column('numeric', { precision: 20, scale: 0, nullable: true }) amount: string | null;
  @Column('char', { length: 3, nullable: true }) currency: string | null;
  @Column('timestamptz', { name: 'verified_at' }) verifiedAt: Date;
  @CreateDateColumn({ name: 'received_at', type: 'timestamptz' }) receivedAt: Date;
  @Column('varchar', { length: 32, default: 'received' }) status: ProviderInboxStatus;
  @Column('varchar', { name: 'result_category', length: 64, nullable: true }) resultCategory: string | null;
  @Column('timestamptz', { name: 'processed_at', nullable: true }) processedAt: Date | null;
}

export const PAYMENT_ENTITIES = [PaymentAttempt, PaymentAllocation, PaymentProviderInbox];
