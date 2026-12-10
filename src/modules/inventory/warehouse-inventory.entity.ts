import {
  Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne,
  PrimaryGeneratedColumn, RelationId, UpdateDateColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { ProductVariant } from '../../products/product-variant.entity.js';
import { Warehouse } from './warehouse.entity.js';

@Entity('warehouse_inventories')
@Index('UQ_warehouse_inventories_warehouse_variant', ['warehouse', 'variant'], { unique: true })
@Index('IDX_warehouse_inventories_variant', ['variant'])
@Check('CHK_warehouse_inventories_quantity_nonnegative', '"on_hand_quantity" >= 0')
export class WarehouseInventory {
  @PrimaryGeneratedColumn('uuid') id: string;
  @ManyToOne(() => Warehouse, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'warehouse_id', referencedColumnName: 'id' }) warehouse: Relation<Warehouse>;
  @RelationId((inventory: WarehouseInventory) => inventory.warehouse) warehouseId: string;
  @ManyToOne(() => ProductVariant, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'variant_id', referencedColumnName: 'id' }) variant: Relation<ProductVariant>;
  @RelationId((inventory: WarehouseInventory) => inventory.variant) variantId: string;
  @Column({ name: 'on_hand_quantity', type: 'integer', default: 0 }) onHandQuantity: number;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;
}
