import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToOne,
  PrimaryGeneratedColumn,
  RelationId,
  UpdateDateColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { User } from '../users/user.entity.js';

export enum SellerApprovalStatus {
  PENDING = 'pending',
  APPROVED = 'approved',
  REJECTED = 'rejected',
}

export enum SellerAccountStatus {
  ACTIVE = 'active',
  BLOCKED = 'blocked',
}

@Entity('seller_profiles')
@Index('IDX_seller_profiles_approval_status', [
  'approvalStatus',
  'createdAt',
])
@Index('IDX_seller_profiles_seller_status', ['sellerStatus'])
@Check(
  'CHK_seller_profiles_approval_status',
  '"approval_status" IN (\'pending\', \'approved\', \'rejected\')',
)
@Check(
  'CHK_seller_profiles_seller_status',
  '"seller_status" IN (\'active\', \'blocked\')',
)
@Check('CHK_seller_profiles_product_limit_nonnegative', '"product_limit" >= 0')
@Check('CHK_seller_profiles_variant_limit_nonnegative', '"variant_limit" >= 0')
export class SellerProfile {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @OneToOne(() => User, (user) => user.sellerProfile, {
    nullable: false,
    onDelete: 'RESTRICT',
  })
  @JoinColumn({ name: 'user_id', referencedColumnName: 'id' })
  user: Relation<User>;

  @RelationId((sellerProfile: SellerProfile) => sellerProfile.user)
  userId: string;

  @Column({ name: 'business_name', type: 'varchar', length: 200 })
  businessName: string;

  @Column({ name: 'business_description', type: 'text', nullable: true })
  businessDescription: string | null;

  @Column({ name: 'contact_phone', type: 'varchar', length: 20, nullable: true })
  contactPhone: string | null;

  @Column({ name: 'contact_email', type: 'varchar', length: 255, nullable: true })
  contactEmail: string | null;

  @Column({
    name: 'approval_status',
    type: 'varchar',
    length: 16,
    default: SellerApprovalStatus.PENDING,
  })
  approvalStatus: SellerApprovalStatus;

  @Column({ name: 'reviewed_at', type: 'timestamp', nullable: true })
  reviewedAt: Date | null;

  @Column({ name: 'reviewed_by_user_id', type: 'uuid', nullable: true })
  reviewedByUserId: string | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'reviewed_by_user_id', referencedColumnName: 'id' })
  reviewedByUser: Relation<User> | null;

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason: string | null;

  @Column({
    name: 'seller_status',
    type: 'varchar',
    length: 16,
    default: SellerAccountStatus.ACTIVE,
  })
  sellerStatus: SellerAccountStatus;

  @Column({ name: 'blocked_at', type: 'timestamp', nullable: true })
  blockedAt: Date | null;

  @Column({ name: 'blocked_by_user_id', type: 'uuid', nullable: true })
  blockedByUserId: string | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'blocked_by_user_id', referencedColumnName: 'id' })
  blockedByUser: Relation<User> | null;

  @Column({ name: 'block_reason', type: 'text', nullable: true })
  blockReason: string | null;

  @Column({ name: 'product_limit', type: 'integer', default: 0 })
  productLimit: number;

  @Column({ name: 'product_limit_unlimited', type: 'boolean', default: false })
  productLimitUnlimited: boolean;

  @Column({ name: 'variant_limit', type: 'integer', default: 0 })
  variantLimit: number;

  @Column({ name: 'variant_limit_unlimited', type: 'boolean', default: false })
  variantLimitUnlimited: boolean;

  @Column({ name: 'archived_at', type: 'timestamp', nullable: true })
  archivedAt: Date | null;

  @Column({ name: 'inventory_cutover_completed', type: 'boolean', default: false })
  inventoryCutoverCompleted: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  hasProductCapacity(currentProductCount: number): boolean {
    return (
      this.productLimitUnlimited || currentProductCount < this.productLimit
    );
  }

  hasVariantCapacity(currentVariantCount: number): boolean {
    return (
      this.variantLimitUnlimited || currentVariantCount < this.variantLimit
    );
  }
}
