import {
  Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne,
  PrimaryGeneratedColumn, RelationId, UpdateDateColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { User } from '../modules/users/user.entity.js';
import { Product } from './product.entity.js';

export enum ProductRevisionStatus {
  PENDING_REVIEW = 'pending_review',
  APPROVED = 'approved',
  REJECTED = 'rejected',
}

export interface ProductRevisionSnapshot {
  name: string;
  description: string | null;
  categoryId: string;
  variants: Array<{
    id: string | null;
    name: string;
    sku: string;
    priceUzs: number;
    stock: number;
    /** Optional only in legacy persisted snapshots created before P2. New snapshots always include it. */
    inventorySource?: 'legacy' | 'warehouse';
    sellerWarehouseCode: string | null;
    manufacturerBarcode: string | null;
    isDefault: boolean;
    isArchived: boolean;
  }>;
  attributes: Array<{
    attributeDefinitionId: string;
    value?: unknown;
    optionId?: string;
  }>;
}

@Entity('product_revisions')
@Index('UQ_product_revisions_one_pending', ['product'], {
  unique: true,
  where: '"status" = \'pending_review\'',
})
@Index('IDX_product_revisions_product_created', ['product', 'createdAt'])
@Index('IDX_product_revisions_status_created', ['status', 'createdAt'])
@Check('CHK_product_revisions_status', '"status" IN (\'pending_review\', \'approved\', \'rejected\')')
@Check('CHK_product_revisions_rejection_reason', '"status" <> \'rejected\' OR ("rejection_reason" IS NOT NULL AND length(trim("rejection_reason")) > 0)')
export class ProductRevision {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Product, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_id', referencedColumnName: 'id' })
  product: Relation<Product>;

  @RelationId((revision: ProductRevision) => revision.product)
  productId: string;

  @ManyToOne(() => User, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'created_by_user_id', referencedColumnName: 'id' })
  createdBy: Relation<User>;

  @Column({ name: 'snapshot', type: 'jsonb' })
  snapshot: ProductRevisionSnapshot;

  @Column({ name: 'status', type: 'varchar', length: 24, default: ProductRevisionStatus.PENDING_REVIEW })
  status: ProductRevisionStatus;

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason: string | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'reviewed_by_user_id', referencedColumnName: 'id' })
  reviewedBy: Relation<User> | null;

  @Column({ name: 'reviewed_at', type: 'timestamp', nullable: true })
  reviewedAt: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
