import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type ReservationStatus = 'payment_pending' | 'confirmed' | 'partially_settled' | 'released' | 'expired' | 'consumed';
export type ReservationEventType = 'held' | 'confirmed' | 'released' | 'expired' | 'consumed';

@Entity('inventory_reservations')
export class InventoryReservation {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid', { name: 'parent_order_id' }) parentOrderId: string;
  @Column('uuid', { name: 'seller_order_id' }) sellerOrderId: string;
  @Column('uuid', { name: 'seller_profile_id' }) sellerProfileId: string;
  @Column('varchar', { length: 24, default: 'payment_pending' }) status: ReservationStatus;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;
}

@Entity('inventory_reservation_items')
export class InventoryReservationItem {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid', { name: 'reservation_id' }) reservationId: string;
  @Column('uuid', { name: 'seller_order_id' }) sellerOrderId: string;
  @Column('uuid', { name: 'order_item_id' }) orderItemId: string;
  @Column('uuid', { name: 'seller_profile_id' }) sellerProfileId: string;
  @Column('uuid', { name: 'warehouse_id' }) warehouseId: string;
  @Column('uuid', { name: 'product_id' }) productId: string;
  @Column('uuid', { name: 'variant_id' }) variantId: string;
  @Column('varchar', { name: 'operation_key', length: 255 }) operationKey: string;
  @Column('integer', { name: 'reserved_quantity' }) reservedQuantity: number;
  @Column('integer', { name: 'remaining_quantity' }) remainingQuantity: number;
  @Column('integer', { name: 'consumed_quantity', default: 0 }) consumedQuantity: number;
  @Column('integer', { name: 'released_quantity', default: 0 }) releasedQuantity: number;
  @Column('varchar', { length: 24, default: 'payment_pending' }) status: ReservationStatus;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;
}

@Entity('inventory_reservation_events')
export class InventoryReservationEvent {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid', { name: 'reservation_id' }) reservationId: string;
  @Column('uuid', { name: 'reservation_item_id' }) reservationItemId: string;
  @Column('varchar', { name: 'operation_key', length: 255 }) operationKey: string;
  @Column('varchar', { name: 'event_type', length: 24 }) eventType: ReservationEventType;
  @Column('varchar', { name: 'previous_status', length: 24, nullable: true }) previousStatus: ReservationStatus | null;
  @Column('varchar', { name: 'new_status', length: 24 }) newStatus: ReservationStatus;
  @Column('integer', { name: 'previous_remaining_quantity', nullable: true }) previousRemainingQuantity: number | null;
  @Column('integer', { name: 'previous_consumed_quantity', nullable: true }) previousConsumedQuantity: number | null;
  @Column('integer', { name: 'previous_released_quantity', nullable: true }) previousReleasedQuantity: number | null;
  @Column('integer', { name: 'new_remaining_quantity' }) newRemainingQuantity: number;
  @Column('integer', { name: 'new_consumed_quantity' }) newConsumedQuantity: number;
  @Column('integer', { name: 'new_released_quantity' }) newReleasedQuantity: number;
  @Column('uuid', { name: 'actor_user_id', nullable: true }) actorUserId: string | null;
  @Column('text', { nullable: true }) reason: string | null;
  @Column('uuid', { name: 'correlation_id' }) correlationId: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}

export const INVENTORY_RESERVATION_ENTITIES = [InventoryReservation, InventoryReservationItem, InventoryReservationEvent];
