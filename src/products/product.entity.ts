import {
  Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne,
  OneToMany, PrimaryGeneratedColumn, RelationId, Unique, UpdateDateColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { SellerProfile } from '../modules/sellers/seller-profile.entity.js';
import { Category } from './categories/category.entity.js';
import { ProductVariant } from './product-variant.entity.js';
import { ProductAttributeValue } from './product-attribute-value.entity.js';
import { ProductImage } from './product-image.entity.js';

export enum ProductStatus {
  DRAFT = 'draft',
  PENDING_REVIEW = 'pending_review',
  APPROVED = 'approved',
  REJECTED = 'rejected',
  ARCHIVED = 'archived',
  SUSPENDED = 'suspended',
}

@Entity('products')
@Unique('UQ_products_id_seller_id', ['id', 'seller'])
@Index('IDX_products_seller_status', ['seller', 'status'])
@Index('IDX_products_category_status', ['category', 'status'])
@Check('CHK_products_name_not_blank', 'length(trim("name")) > 0')
@Check('CHK_products_status', '"status" IN (\'draft\', \'pending_review\', \'approved\', \'rejected\', \'archived\', \'suspended\')')
@Check('CHK_products_rejection_reason', '"status" <> \'rejected\' OR ("rejection_reason" IS NOT NULL AND length(trim("rejection_reason")) > 0)')
export class Product {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => SellerProfile, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'seller_id', referencedColumnName: 'id' })
  seller: Relation<SellerProfile>;

  @RelationId((product: Product) => product.seller)
  sellerId: string;

  @ManyToOne(() => Category, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'category_id', referencedColumnName: 'id' })
  category: Relation<Category>;

  @RelationId((product: Product) => product.category)
  categoryId: string;

  @Column({ name: 'name', type: 'varchar', length: 200 })
  name: string;

  @Column({ name: 'description', type: 'text', nullable: true })
  description: string | null;

  @Column({ name: 'status', type: 'varchar', length: 24, default: ProductStatus.DRAFT })
  status: ProductStatus;

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason: string | null;

  @Column({ name: 'reviewed_by_user_id', type: 'uuid', nullable: true })
  reviewedByUserId: string | null;

  @Column({ name: 'reviewed_at', type: 'timestamp', nullable: true })
  reviewedAt: Date | null;

  @OneToMany(() => ProductVariant, (variant) => variant.product)
  variants: Relation<ProductVariant[]>;

  @OneToMany(() => ProductAttributeValue, (value) => value.product)
  attributeValues: Relation<ProductAttributeValue[]>;

  @OneToMany(() => ProductImage, (image) => image.product)
  images: Relation<ProductImage[]>;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
