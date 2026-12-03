import {
  Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne,
  PrimaryGeneratedColumn, RelationId, UpdateDateColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { Product } from './product.entity.js';

export enum ProductImageStatus {
  PENDING = 'pending',
  READY = 'ready',
  DELETING = 'deleting',
}

@Entity('product_images')
@Index('IDX_product_images_product_sort', ['product', 'sortOrder'])
@Index('UQ_product_images_object_key', ['objectKey'], { unique: true })
@Index('UQ_product_images_product_checksum', ['product', 'checksumSha256'], { unique: true })
@Index('UQ_product_images_primary', ['product'], { unique: true, where: '"is_primary" = true' })
@Check('CHK_product_images_content_type', '"content_type" IN (\'image/jpeg\', \'image/png\', \'image/webp\')')
@Check('CHK_product_images_size', '"size_bytes" > 0 AND "size_bytes" <= 10485760')
@Check('CHK_product_images_sort_order', '"sort_order" >= 0 AND "sort_order" <= 9')
@Check('CHK_product_images_status', '"status" IN (\'pending\', \'ready\', \'deleting\')')
@Check('CHK_product_images_alt_text', '"alt_text" IS NULL OR length("alt_text") <= 500')
@Check('CHK_product_images_checksum_sha256', '"checksum_sha256" ~ \'^[A-Za-z0-9+/]{43}=$\'')
@Check('CHK_product_images_primary_ready', 'NOT "is_primary" OR "status" = \'ready\'')
@Check('CHK_product_images_upload_expiry', '("status" = \'pending\' AND "upload_expires_at" IS NOT NULL) OR ("status" <> \'pending\' AND "upload_expires_at" IS NULL)')
export class ProductImage {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Product, (product) => product.images, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_id', referencedColumnName: 'id' })
  product: Relation<Product>;

  @RelationId((image: ProductImage) => image.product)
  productId: string;

  @Column({ name: 'object_key', type: 'varchar', length: 1024 })
  objectKey: string;

  @Column({ name: 'content_type', type: 'varchar', length: 32 })
  contentType: string;

  @Column({ name: 'size_bytes', type: 'integer' })
  sizeBytes: number;

  @Column({ name: 'checksum_sha256', type: 'varchar', length: 44 })
  checksumSha256: string;

  @Column({ name: 'alt_text', type: 'varchar', length: 500, nullable: true })
  altText: string | null;

  @Column({ name: 'sort_order', type: 'smallint', default: 0 })
  sortOrder: number;

  @Column({ name: 'is_primary', type: 'boolean', default: false })
  isPrimary: boolean;

  @Column({ name: 'status', type: 'varchar', length: 16, default: ProductImageStatus.PENDING })
  status: ProductImageStatus;

  @Column({ name: 'upload_expires_at', type: 'timestamptz', nullable: true })
  uploadExpiresAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
