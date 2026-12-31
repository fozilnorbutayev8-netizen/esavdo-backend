import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type ClaimState = 'processing' | 'completed';
export type OrderOperationType = 'provider_event' | 'seller_command' | 'reservation_transition' | 'expiry_job';

@Entity('checkout_claims')
export class CheckoutClaim {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid', { name: 'buyer_user_id' }) buyerUserId: string;
  @Column('varchar', { name: 'idempotency_key', length: 255 }) idempotencyKey: string;
  @Column('varchar', { name: 'request_hash', length: 128 }) requestHash: string;
  @Column('uuid', { name: 'parent_order_id' }) parentOrderId: string;
  @Column('varchar', { length: 16, default: 'processing' }) state: ClaimState;
  @Column('integer', { name: 'result_version', default: 1 }) resultVersion: number;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;
  @Column('timestamptz', { name: 'completed_at', nullable: true }) completedAt: Date | null;
}

@Entity('order_operation_claims')
export class OrderOperationClaim {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('varchar', { name: 'operation_type', length: 32 }) operationType: OrderOperationType;
  @Column('uuid', { name: 'scope_id' }) scopeId: string;
  @Column('varchar', { name: 'operation_key', length: 255 }) operationKey: string;
  @Column('varchar', { name: 'request_hash', length: 128 }) requestHash: string;
  @Column('varchar', { length: 16, default: 'processing' }) state: ClaimState;
  @Column('uuid', { name: 'result_reference', nullable: true }) resultReference: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;
  @Column('timestamptz', { name: 'completed_at', nullable: true }) completedAt: Date | null;
}
