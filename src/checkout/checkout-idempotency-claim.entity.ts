import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

export type IdempotencyStatus = 'processing' | 'completed';

@Entity('checkout_idempotency_claims')
@Unique('UQ_checkout_idempotency_buyer_operation', ['buyerUserId', 'operationKey'])
export class CheckoutIdempotencyClaim {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('IX_checkout_idempotency_buyer')
  @Column({ name: 'buyer_user_id', type: 'uuid' })
  buyerUserId: string;

  @Column({ name: 'operation_key', type: 'varchar', length: 255 })
  operationKey: string;

  @Column({ name: 'request_hash', type: 'varchar', length: 64 })
  requestHash: string;

  @Column({ type: 'varchar', length: 32 })
  status: IdempotencyStatus;

  @Column({ name: 'result_payload', type: 'jsonb', nullable: true })
  resultPayload: Record<string, unknown> | null;

  @Column({ name: 'result_http_status', type: 'int', nullable: true })
  resultHttpStatus: number | null;

  @Column({ name: 'result_version', type: 'int', default: 0 })
  resultVersion: number;

  @Column({ name: 'parent_order_id', type: 'uuid', nullable: true })
  parentOrderId: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}