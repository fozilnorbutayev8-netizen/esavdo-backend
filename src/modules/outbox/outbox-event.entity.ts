import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type OutboxStatus = 'ready' | 'leased' | 'processed' | 'dead_letter';
export type OutboxPayload = { referenceId?: string; correlationId?: string };

@Entity('outbox_events')
export class OutboxEvent {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('varchar', { name: 'event_type', length: 80 }) eventType: string;
  @Column('varchar', { name: 'aggregate_type', length: 64 }) aggregateType: string;
  @Column('uuid', { name: 'aggregate_id' }) aggregateId: string;
  @Column('integer', { name: 'aggregate_version' }) aggregateVersion: number;
  @Column('varchar', { name: 'idempotency_key', length: 255 }) idempotencyKey: string;
  @Column('jsonb', { default: () => "'{}'::jsonb" }) payload: OutboxPayload;
  @Column('varchar', { length: 16, default: 'ready' }) status: OutboxStatus;
  @Column('integer', { default: 0 }) attempts: number;
  @Column('timestamptz', { name: 'available_at', default: () => 'now()' }) availableAt: Date;
  @Column('timestamptz', { name: 'next_retry_at', nullable: true }) nextRetryAt: Date | null;
  @Column('uuid', { name: 'lease_token', nullable: true }) leaseToken: string | null;
  @Column('varchar', { name: 'lease_owner', length: 80, nullable: true }) leaseOwner: string | null;
  @Column('timestamptz', { name: 'lease_until', nullable: true }) leaseUntil: Date | null;
  @Column('timestamptz', { name: 'processed_at', nullable: true }) processedAt: Date | null;
  @Column('timestamptz', { name: 'dead_letter_at', nullable: true }) deadLetterAt: Date | null;
  @Column('varchar', { name: 'error_category', length: 64, nullable: true }) errorCategory: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}
