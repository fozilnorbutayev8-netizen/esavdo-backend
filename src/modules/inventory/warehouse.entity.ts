import {
  Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne,
  PrimaryGeneratedColumn, RelationId, UpdateDateColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { SellerProfile } from '../sellers/seller-profile.entity.js';

@Entity('warehouses')
@Index('IDX_warehouses_seller_active_priority', ['seller', 'isActive', 'priority'])
@Index('UQ_warehouses_active_primary_per_seller', ['seller'], {
  unique: true,
  where: '"is_active" = true AND "is_primary" = true',
})
@Check('CHK_warehouses_coordinates_pair', '("latitude" IS NULL) = ("longitude" IS NULL)')
@Check('CHK_warehouses_latitude', '"latitude" BETWEEN -90 AND 90')
@Check('CHK_warehouses_longitude', '"longitude" BETWEEN -180 AND 180')
@Check('CHK_warehouses_priority_nonnegative', '"priority" >= 0')
export class Warehouse {
  @PrimaryGeneratedColumn('uuid') id: string;
  @ManyToOne(() => SellerProfile, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'seller_id', referencedColumnName: 'id' }) seller: Relation<SellerProfile>;
  @RelationId((warehouse: Warehouse) => warehouse.seller) sellerId: string;
  @Column({ name: 'name', type: 'varchar', length: 120 }) name: string;
  @Column({ name: 'address', type: 'varchar', length: 500 }) address: string;
  @Column({ name: 'latitude', type: 'numeric', precision: 9, scale: 6 }) latitude: string;
  @Column({ name: 'longitude', type: 'numeric', precision: 9, scale: 6 }) longitude: string;
  @Column({ name: 'is_active', type: 'boolean', default: true }) isActive: boolean;
  @Column({ name: 'is_primary', type: 'boolean', default: false }) isPrimary: boolean;
  @Column({ name: 'priority', type: 'integer', default: 100 }) priority: number;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;
}
