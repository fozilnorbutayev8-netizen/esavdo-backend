import { getMetadataArgsStorage } from 'typeorm';
import { User } from '../users/user.entity.js';
import {
  SellerAccountStatus,
  SellerApprovalStatus,
  SellerProfile,
} from './seller-profile.entity.js';

describe('SellerProfile entity mapping', () => {
  it('defines a non-eager owning one-to-one relation to User', () => {
    const metadata = getMetadataArgsStorage();
    const relation = metadata.relations.find(
      (item) => item.target === SellerProfile && item.propertyName === 'user',
    );
    const joinColumn = metadata.joinColumns.find(
      (item) => item.target === SellerProfile && item.propertyName === 'user',
    );
    const inverseRelation = metadata.relations.find(
      (item) => item.target === User && item.propertyName === 'sellerProfile',
    );
    const reviewerRelation = metadata.relations.find(
      (item) =>
        item.target === SellerProfile && item.propertyName === 'reviewedByUser',
    );
    const blockerRelation = metadata.relations.find(
      (item) =>
        item.target === SellerProfile && item.propertyName === 'blockedByUser',
    );
    const indexNames = metadata.indices
      .filter((item) => item.target === SellerProfile)
      .map((item) => item.name);

    expect(relation?.relationType).toBe('one-to-one');
    expect(relation?.options?.eager).not.toBe(true);
    expect(relation?.options?.onDelete).toBe('RESTRICT');
    expect(joinColumn?.name).toBe('user_id');
    expect(inverseRelation?.relationType).toBe('one-to-one');
    expect(reviewerRelation?.relationType).toBe('many-to-one');
    expect(reviewerRelation?.options?.onDelete).toBe('SET NULL');
    expect(blockerRelation?.relationType).toBe('many-to-one');
    expect(blockerRelation?.options?.onDelete).toBe('SET NULL');
    expect(indexNames).toContain('IDX_seller_profiles_approval_status');
    expect(indexNames).toContain('IDX_seller_profiles_seller_status');

    const checks = metadata.checks
      .filter((item) => item.target === SellerProfile)
      .map((item) => item.name);
    expect(checks).toContain('CHK_seller_profiles_approval_status');
    expect(checks).toContain('CHK_seller_profiles_seller_status');
    expect(checks).toContain('CHK_seller_profiles_product_limit_nonnegative');
    expect(checks).toContain('CHK_seller_profiles_variant_limit_nonnegative');
    const cutoverColumn = metadata.columns.find(
      (item) => item.target === SellerProfile && item.propertyName === 'inventoryCutoverCompleted',
    );
    expect(cutoverColumn?.options).toMatchObject({
      name: 'inventory_cutover_completed',
      type: 'boolean',
      default: false,
    });
  });

  it('uses the agreed status values and treats unlimited quotas as uncapped', () => {
    const profile = Object.assign(new SellerProfile(), {
      approvalStatus: SellerApprovalStatus.PENDING,
      sellerStatus: SellerAccountStatus.ACTIVE,
      productLimit: 0,
      productLimitUnlimited: false,
      variantLimit: 2,
      variantLimitUnlimited: false,
    });

    expect(Object.values(SellerApprovalStatus)).toEqual([
      'pending',
      'approved',
      'rejected',
    ]);
    expect(Object.values(SellerAccountStatus)).toEqual(['active', 'blocked']);
    expect(profile.hasProductCapacity(0)).toBe(false);
    expect(profile.hasVariantCapacity(1)).toBe(true);
    expect(profile.hasVariantCapacity(2)).toBe(false);

    profile.productLimitUnlimited = true;
    expect(profile.hasProductCapacity(100_000)).toBe(true);
  });
});
