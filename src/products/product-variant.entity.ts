import {
  Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne,
  PrimaryGeneratedColumn, RelationId, Unique, UpdateDateColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { Product } from './product.entity.js';

@Entity('product_variants')
@Unique('UQ_product_variants_id_product_id', ['id', 'product'])
@Index('UQ_product_variants_sku', ['sku'], { unique: true })
@Index('UQ_product_variants_one_default', ['product'], { unique: true, where: '"is_default" = true' })
@Index('IDX_product_variants_product_active', ['product', 'isArchived'])
@Check('CHK_product_variants_name_not_blank', 'length(trim("name")) > 0')
@Check('CHK_product_variants_price_nonnegative', '"price_uzs" >= 0')
@Check('CHK_product_variants_stock_nonnegative', '"stock" >= 0')
@Check('CHK_product_variants_inventory_source', '"inventory_source" IN (\'legacy\', \'warehouse\')')
export class ProductVariant {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Product, (product) => product.variants, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_id', referencedColumnName: 'id' })
  product: Relation<Product>;

  @RelationId((variant: ProductVariant) => variant.product)
  productId: string;

  @Column({ name: 'name', type: 'varchar', length: 150 })
  name: string;

  @Column({ name: 'sku', type: 'varchar', length: 40, update: false })
  sku: string;

  @Column({ name: 'price_uzs', type: 'integer' })
  priceUzs: number;

  @Column({ name: 'stock', type: 'integer', default: 0 })
  stock: number;

  @Column({ name: 'inventory_source', type: 'varchar', length: 16, default: 'legacy' })
  inventorySource: 'legacy' | 'warehouse';

  @Column({ name: 'seller_warehouse_code', type: 'varchar', length: 100, nullable: true })
  sellerWarehouseCode: string | null;

  @Column({ name: 'manufacturer_barcode', type: 'varchar', length: 100, nullable: true })
  manufacturerBarcode: string | null;

  @Column({ name: 'is_default', type: 'boolean', default: false })
  isDefault: boolean;

  @Column({ name: 'is_archived', type: 'boolean', default: false })
  isArchived: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
