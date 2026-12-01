import {
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Repository } from 'typeorm';
import { User } from '../users/user.entity.js';
import { ApplySellerProfileDto } from './dto/apply-seller-profile.dto.js';
import {
  SellerAccountStatus,
  SellerApprovalStatus,
  SellerProfile,
} from './seller-profile.entity.js';
import { SellersService } from './sellers.service.js';

describe('SellersService', () => {
  let profiles: SellerProfile[];
  let repository: {
    findOne: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    save: ReturnType<typeof vi.fn>;
  };
  let service: SellersService;

  const makeProfile = (
    userId: string,
    overrides: Partial<SellerProfile> = {},
  ): SellerProfile =>
    Object.assign(new SellerProfile(), {
      id: `profile-${userId}`,
      user: { id: userId } as User,
      userId,
      businessName: 'Old shop',
      businessDescription: null,
      contactPhone: null,
      contactEmail: null,
      approvalStatus: SellerApprovalStatus.PENDING,
      reviewedAt: null,
      reviewedByUserId: null,
      rejectionReason: null,
      sellerStatus: SellerAccountStatus.ACTIVE,
      blockedAt: null,
      blockedByUserId: null,
      blockReason: null,
      productLimit: 0,
      productLimitUnlimited: false,
      variantLimit: 0,
      variantLimitUnlimited: false,
      archivedAt: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      ...overrides,
    });

  beforeEach(() => {
    profiles = [];
    repository = {
      findOne: vi.fn(async (options: { where: { user: { id: string } } }) =>
        profiles.find(
          (profile) => profile.userId === options.where.user.id,
        ) ?? null,
      ),
      create: vi.fn((values: Partial<SellerProfile>) =>
        Object.assign(new SellerProfile(), values),
      ),
      save: vi.fn(async (profile: SellerProfile) => {
        profile.userId = profile.user.id;
        profile.id ??= `profile-${profile.userId}`;
        profile.createdAt ??= new Date();
        profile.updatedAt = new Date();
        const index = profiles.findIndex(
          (item) => item.userId === profile.userId,
        );
        if (index < 0) profiles.push(profile);
        else profiles[index] = profile;
        return profile;
      }),
    };
    service = new SellersService(
      repository as unknown as Repository<SellerProfile>,
    );
  });

  it('creates a pending, active profile for the authenticated seller ID', async () => {
    const result = await service.applyForProfile('seller-1', {
      businessName: 'Test shop',
      contactEmail: 'owner@example.test',
    } as ApplySellerProfileDto);

    expect(result).toMatchObject({
      businessName: 'Test shop',
      contactEmail: 'owner@example.test',
      approvalStatus: SellerApprovalStatus.PENDING,
      sellerStatus: SellerAccountStatus.ACTIVE,
    });
    expect(profiles[0].user.id).toBe('seller-1');
    expect(profiles[0].productLimit).toBe(0);
    expect(profiles[0].productLimitUnlimited).toBe(false);
    expect(repository.save).toHaveBeenCalledTimes(1);
  });

  it('rejects a second application unless the existing profile was rejected', async () => {
    profiles.push(makeProfile('seller-1'));

    await expect(
      service.applyForProfile('seller-1', {
        businessName: 'Another shop',
      } as ApplySellerProfileDto),
    ).rejects.toThrow(ConflictException);
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('resubmits a rejected profile and clears stale review data', async () => {
    const blockedProfile = makeProfile('seller-1', {
      approvalStatus: SellerApprovalStatus.REJECTED,
      reviewedAt: new Date('2026-01-02T00:00:00.000Z'),
      reviewedByUserId: 'admin-1',
      rejectionReason: 'Old reason',
      sellerStatus: SellerAccountStatus.BLOCKED,
      blockedAt: new Date('2026-01-03T00:00:00.000Z'),
      blockReason: 'Independent seller block',
    });
    profiles.push(blockedProfile);

    const result = await service.applyForProfile('seller-1', {
      businessName: 'Updated shop',
    } as ApplySellerProfileDto);

    expect(profiles).toHaveLength(1);
    expect(result).toMatchObject({
      id: blockedProfile.id,
      businessName: 'Updated shop',
      approvalStatus: SellerApprovalStatus.PENDING,
      sellerStatus: SellerAccountStatus.BLOCKED,
      reviewedAt: null,
      rejectionReason: null,
    });
    expect(blockedProfile.reviewedByUserId).toBeNull();
    expect(blockedProfile.blockReason).toBe('Independent seller block');
  });

  it('returns only the authenticated user profile and reports absence', async () => {
    profiles.push(
      makeProfile('seller-1', { businessName: 'Seller One' }),
      makeProfile('seller-2', { businessName: 'Seller Two' }),
    );

    await expect(service.getMyProfile('seller-1')).resolves.toMatchObject({
      businessName: 'Seller One',
    });
    expect(repository.findOne).toHaveBeenCalledWith({
      where: { user: { id: 'seller-1' } },
    });
    await expect(service.getMyProfile('seller-3')).rejects.toThrow(
      NotFoundException,
    );
  });
});
