import {
  Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { User } from '../users/user.entity.js';
import { ProductVariant } from '../../products/product-variant.entity.js';
import { Warehouse } from './warehouse.entity.js';

export const INVENTORY_MOVEMENT_TYPES = [
  'opening_balance', 'receipt', 'sale_decrement', 'cancellation_restore',
  'manual_adjustment_in', 'manual_adjustment_out', 'transfer_out', 'transfer_in', 'return_restock',
] as const;
export type InventoryMovementType = typeof INVENTORY_MOVEMENT_TYPES[number];

@Entity('inventory_movements')
@Index('UQ_inventory_movements_idempotency_key', ['idempotencyKey'], { unique: true })
@Index('IDX_inventory_movements_warehouse_created', ['warehouseId', 'createdAt'])
@Index('IDX_inventory_movements_variant_created', ['variantId', 'createdAt'])
@Check('CHK_inventory_movements_type', '"movement_type" IN (\'opening_balance\',\'receipt\',\'sale_decrement\',\'cancellation_restore\',\'manual_adjustment_in\',\'manual_adjustment_out\',\'transfer_out\',\'transfer_in\',\'return_restock\')')
@Check('CHK_inventory_movements_balance_equation', '"quantity_before" + "quantity_delta" = "quantity_after"')
@Check('CHK_inventory_movements_balances_nonnegative', '"quantity_before" >= 0 AND "quantity_after" >= 0')
@Check('CHK_inventory_movements_opening_zero_only', '"movement_type" = \'opening_balance\' OR "quantity_delta" <> 0')
export class InventoryMovement {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'warehouse_id', type: 'uuid' }) warehouseId: string;
  @ManyToOne(() => Warehouse, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'warehouse_id', referencedColumnName: 'id' }) warehouse: Relation<Warehouse>;
  @Column({ name: 'variant_id', type: 'uuid' }) variantId: string;
  @ManyToOne(() => ProductVariant, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'variant_id', referencedColumnName: 'id' }) variant: Relation<ProductVariant>;
  @Column({ name: 'movement_type', type: 'varchar', length: 32 }) movementType: InventoryMovementType;
  @Column({ name: 'quantity_delta', type: 'integer' }) quantityDelta: number;
  @Column({ name: 'quantity_before', type: 'integer' }) quantityBefore: number;
  @Column({ name: 'quantity_after', type: 'integer' }) quantityAfter: number;
  @Column({ name: 'reason', type: 'varchar', length: 300, nullable: true }) reason: string | null;
  @Column({ name: 'actor_user_id', type: 'uuid', nullable: true }) actorUserId: string | null;
  @ManyToOne(() => User, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'actor_user_id', referencedColumnName: 'id' }) actor: Relation<User> | null;
  @Column({ name: 'source_reference', type: 'varchar', length: 160, nullable: true }) sourceReference: string | null;
  @Column({ name: 'idempotency_key', type: 'varchar', length: 160, nullable: true }) idempotencyKey: string | null;
  @Column({ name: 'transfer_id', type: 'uuid', nullable: true }) transferId: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}
