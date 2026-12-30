import {
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { DataSource, Repository } from 'typeorm';
import { Warehouse } from '../inventory/warehouse.entity.js';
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
  let warehouses: Warehouse[];
  let profileRepository: {
    findOne: ReturnType<typeof vi.fn>;
    findOneBy: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    save: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  let warehouseRepository: {
    create: ReturnType<typeof vi.fn>;
    save: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  let transaction: ReturnType<typeof vi.fn>;
  let query: ReturnType<typeof vi.fn>;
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
      inventoryCutoverCompleted: false,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      ...overrides,
    });

  const dto = (overrides: Partial<ApplySellerProfileDto> = {}): ApplySellerProfileDto => ({
    businessName: 'Test shop',
    warehouse: {
      name: 'Primary warehouse',
      address: 'Warehouse address',
      latitude: 41.3111,
      longitude: 69.2797,
    },
    ...overrides,
  }) as ApplySellerProfileDto;

  const makeInactivePrimary = (sellerId: string, id = `warehouse-${warehouses.length + 1}`) =>
    Object.assign(new Warehouse(), {
      id,
      seller: { id: sellerId },
      sellerId,
      name: 'Old warehouse',
      address: 'Old address',
      latitude: '40',
      longitude: '68',
      isPrimary: true,
      isActive: false,
      priority: 100,
    });

  beforeEach(() => {
    profiles = [];
    warehouses = [];
    profileRepository = {
      findOne: vi.fn(async (options: { where: { user: { id: string } } }) =>
        profiles.find((profile) => profile.userId === options.where.user.id) ?? null,
      ),
      findOneBy: vi.fn(async (criteria: { id: string }) =>
        profiles.find((profile) => profile.id === criteria.id) ?? null,
      ),
      create: vi.fn((values: Partial<SellerProfile>) => Object.assign(new SellerProfile(), values)),
      save: vi.fn(async (profile: SellerProfile) => {
        profile.userId = profile.user.id;
        profile.id ??= `profile-${profile.userId}`;
        profile.createdAt ??= new Date();
        profile.updatedAt = new Date();
        profiles.push(profile);
        return profile;
      }),
      update: vi.fn(async (
        criteria: { id: string; approvalStatus: SellerApprovalStatus },
        changes: Partial<SellerProfile>,
      ) => {
        const profile = profiles.find((item) =>
          item.id === criteria.id && item.approvalStatus === criteria.approvalStatus,
        );
        if (!profile) return { affected: 0 };
        Object.assign(profile, changes, { updatedAt: new Date() });
        return { affected: 1 };
      }),
    };
    warehouseRepository = {
      create: vi.fn((values: Partial<Warehouse>) => Object.assign(new Warehouse(), values)),
      save: vi.fn(async (warehouse: Warehouse) => {
        warehouse.id ??= `warehouse-${warehouses.length + 1}`;
        warehouses.push(warehouse);
        return warehouse;
      }),
      update: vi.fn(async (id: string, changes: Partial<Warehouse>) => {
        const warehouse = warehouses.find((item) => item.id === id);
        if (!warehouse) return { affected: 0 };
        Object.assign(warehouse, changes);
        return { affected: 1 };
      }),
    };
    query = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM "seller_profiles"') && sql.includes('FOR UPDATE')) {
        const profile = profiles.find((item) => item.userId === params[0]);
        return profile ? [{ id: profile.id }] : [];
      }
      if (sql.includes('FROM "warehouses"') && sql.includes('is_primary"=true')) {
        return warehouses
          .filter((item) => item.sellerId === params[0] && item.isPrimary && !item.isActive)
          .sort((a, b) => a.id.localeCompare(b.id))
          .map((item) => ({ id: item.id }));
      }
      return [];
    });
    const manager = {
      query,
      getRepository: vi.fn((entity: unknown) =>
        entity === SellerProfile ? profileRepository : warehouseRepository,
      ),
    };
    transaction = vi.fn(async (callback: (value: typeof manager) => unknown) => callback(manager));
    service = new SellersService(
      profileRepository as unknown as Repository<SellerProfile>,
      { transaction } as unknown as DataSource,
    );
  });

  it('atomically creates a pending profile and exactly one inactive primary Warehouse', async () => {
    const result = await service.applyForProfile('seller-1', dto());

    expect(result).toMatchObject({
      businessName: 'Test shop',
      approvalStatus: SellerApprovalStatus.PENDING,
      sellerStatus: SellerAccountStatus.ACTIVE,
    });
    expect(profiles).toHaveLength(1);
    expect(profiles[0].inventoryCutoverCompleted).toBe(false);
    expect(warehouses).toHaveLength(1);
    expect(warehouses[0]).toMatchObject({
      seller: { id: profiles[0].id },
      name: 'Primary warehouse',
      address: 'Warehouse address',
      latitude: '41.3111',
      longitude: '69.2797',
      isPrimary: true,
      isActive: false,
    });
    expect(transaction).toHaveBeenCalledOnce();
    expect(warehouseRepository.save).toHaveBeenCalledOnce();
  });

  it('rejects a second application unless the existing profile was rejected', async () => {
    profiles.push(makeProfile('seller-1'));

    await expect(service.applyForProfile('seller-1', dto({ businessName: 'Another shop' })))
      .rejects.toThrow(ConflictException);
    expect(warehouseRepository.save).not.toHaveBeenCalled();
  });

  it('resubmits a rejected profile and updates its one inactive primary Warehouse in the transaction', async () => {
    const rejected = makeProfile('seller-1', {
      approvalStatus: SellerApprovalStatus.REJECTED,
      reviewedAt: new Date('2026-01-02T00:00:00.000Z'),
      reviewedByUserId: 'admin-1',
      rejectionReason: 'Old reason',
      sellerStatus: SellerAccountStatus.BLOCKED,
      blockedAt: new Date('2026-01-03T00:00:00.000Z'),
      blockReason: 'Independent seller block',
    });
    profiles.push(rejected);
    warehouses.push(makeInactivePrimary(rejected.id, 'warehouse-existing'));

    const result = await service.applyForProfile('seller-1', dto({ businessName: 'Updated shop' }));

    expect(profiles).toHaveLength(1);
    expect(result).toMatchObject({
      id: rejected.id,
      businessName: 'Updated shop',
      approvalStatus: SellerApprovalStatus.PENDING,
      sellerStatus: SellerAccountStatus.BLOCKED,
      reviewedAt: null,
      rejectionReason: null,
    });
    expect(warehouses).toHaveLength(1);
    expect(warehouses[0]).toMatchObject({
      id: 'warehouse-existing',
      name: 'Primary warehouse',
      address: 'Warehouse address',
      latitude: '41.3111',
      longitude: '69.2797',
      isPrimary: true,
      isActive: false,
    });
    expect(warehouseRepository.save).not.toHaveBeenCalled();
  });

  it.each([0, 2])('rejects rejected-profile resubmission when %i inactive primary Warehouses exist', async (count) => {
    const rejected = makeProfile('seller-1', { approvalStatus: SellerApprovalStatus.REJECTED });
    profiles.push(rejected);
    for (let index = 0; index < count; index += 1) {
      warehouses.push(makeInactivePrimary(rejected.id, `warehouse-${index}`));
    }

    await expect(service.applyForProfile('seller-1', dto()))
      .rejects.toThrow(ConflictException);
    expect(rejected.approvalStatus).toBe(SellerApprovalStatus.REJECTED);
    expect(warehouseRepository.save).not.toHaveBeenCalled();
    expect(warehouseRepository.update).not.toHaveBeenCalled();
  });

  it('allows only one concurrent resubmission of the same rejected profile', async () => {
    const rejected = makeProfile('seller-1', {
      approvalStatus: SellerApprovalStatus.REJECTED,
      rejectionReason: 'Old reason',
    });
    profiles.push(rejected);
    warehouses.push(makeInactivePrimary(rejected.id, 'warehouse-existing'));

    const outcomes = await Promise.allSettled([
      service.applyForProfile('seller-1', dto({ businessName: 'Shop A' })),
      service.applyForProfile('seller-1', dto({ businessName: 'Shop B' })),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === 'rejected')).toHaveLength(1);
    expect(profiles).toHaveLength(1);
    expect(rejected.approvalStatus).toBe(SellerApprovalStatus.PENDING);
    expect(['Shop A', 'Shop B']).toContain(rejected.businessName);
  });

  it('returns only the authenticated user profile and reports absence', async () => {
    profiles.push(
      makeProfile('seller-1', { businessName: 'Seller One' }),
      makeProfile('seller-2', { businessName: 'Seller Two' }),
    );

    await expect(service.getMyProfile('seller-1')).resolves.toMatchObject({ businessName: 'Seller One' });
    expect(profileRepository.findOne).toHaveBeenCalledWith({ where: { user: { id: 'seller-1' } } });
    await expect(service.getMyProfile('seller-3')).rejects.toThrow(NotFoundException);
  });
});
