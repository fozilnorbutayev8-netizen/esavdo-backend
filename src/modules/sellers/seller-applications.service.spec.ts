import {
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import { Role } from '../roles/role.entity.js';
import { User } from '../users/user.entity.js';
import {
  ListSellerApplicationsQueryDto,
} from './dto/admin-seller-applications.dto.js';
import { SellerApplicationsService } from './seller-applications.service.js';
import {
  SellerAccountStatus,
  SellerApprovalStatus,
  SellerProfile,
} from './seller-profile.entity.js';

const APPLICATION_ID = '00000000-0000-4000-8000-000000000001';
const ADMIN_ID = '00000000-0000-4000-8000-000000000002';
const APPLICANT_ID = '00000000-0000-4000-8000-000000000003';

describe('SellerApplicationsService', () => {
  let service: SellerApplicationsService;
  let profile: SellerProfile;
  let queryBuilder: Record<string, ReturnType<typeof vi.fn>>;
  let profileRepository: {
    createQueryBuilder: ReturnType<typeof vi.fn>;
    save: ReturnType<typeof vi.fn>;
  };
  let roleRepository: { findOne: ReturnType<typeof vi.fn> };
  let dataSource: {
    getRepository: ReturnType<typeof vi.fn>;
    transaction: ReturnType<typeof vi.fn>;
  };
  let managerQuery: ReturnType<typeof vi.fn>;
  let userRoles: string[];

  beforeEach(() => {
    profile = Object.assign(new SellerProfile(), {
      id: APPLICATION_ID,
      user: {
        id: APPLICANT_ID,
        phone: '+998901234567',
        email: 'seller@example.test',
        fullName: 'Seller Applicant',
        passwordHash: 'never-expose',
        passwordSetupTokenHash: 'never-expose-either',
      } as User,
      userId: APPLICANT_ID,
      businessName: 'Test shop',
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
      createdAt: new Date('2026-11-29T10:00:00.000Z'),
      updatedAt: new Date('2026-11-29T10:00:00.000Z'),
    });
    userRoles = [];
    queryBuilder = {
      leftJoinAndSelect: vi.fn().mockReturnThis(),
      setLock: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      andWhere: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      addOrderBy: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      take: vi.fn().mockReturnThis(),
      getOne: vi.fn(async () => profile),
      getManyAndCount: vi.fn(async () => [[profile], 1]),
    };
    profileRepository = {
      createQueryBuilder: vi.fn(() => queryBuilder),
      save: vi.fn(async (saved: SellerProfile) => saved),
    };
    roleRepository = {
      findOne: vi.fn(async () => ({ id: 'seller-role-id', key: 'seller' })),
    };
    managerQuery = vi.fn(async (_sql: string, params: string[]) => {
      const membership = `${params[0]}:${params[1]}`;
      if (!userRoles.includes(membership)) userRoles.push(membership);
    });

    let transactionQueue = Promise.resolve();
    const manager = {
      getRepository: (entity: unknown) =>
        entity === Role ? roleRepository : profileRepository,
      query: managerQuery,
    };
    dataSource = {
      getRepository: vi.fn(() => profileRepository),
      transaction: vi.fn(async (work: (manager: EntityManager) => unknown) => {
        const previous = transactionQueue;
        let release = () => {};
        transactionQueue = new Promise<void>((resolve) => {
          release = resolve;
        });
        await previous;

        const initial = {
          approvalStatus: profile.approvalStatus,
          reviewedAt: profile.reviewedAt,
          reviewedByUserId: profile.reviewedByUserId,
          rejectionReason: profile.rejectionReason,
          userRoles: [...userRoles],
        };
        try {
          return await work(manager as unknown as EntityManager);
        } catch (error) {
          Object.assign(profile, initial);
          userRoles = initial.userRoles;
          throw error;
        } finally {
          release();
        }
      }),
    };
    service = new SellerApplicationsService(dataSource as unknown as DataSource);
  });

  it('lists newest matching applications with pagination and a safe DTO', async () => {
    const query = Object.assign(new ListSellerApplicationsQueryDto(), {
      status: SellerApprovalStatus.PENDING,
      page: 2,
      limit: 10,
    });

    const result = await service.list(query);

    expect(result).toMatchObject({ page: 2, limit: 10, total: 1 });
    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'profile.approvalStatus = :status',
      { status: SellerApprovalStatus.PENDING },
    );
    expect(queryBuilder.orderBy).toHaveBeenCalledWith(
      'profile.createdAt',
      'DESC',
    );
    expect(queryBuilder.skip).toHaveBeenCalledWith(10);
    expect(result.data[0].applicant).toEqual({
      id: APPLICANT_ID,
      phone: '+998901234567',
      email: 'seller@example.test',
      fullName: 'Seller Applicant',
    });
    expect(JSON.stringify(result)).not.toContain('never-expose');
  });

  it('approves a pending active application and assigns the seller role in one transaction', async () => {
    const result = await service.approve(APPLICATION_ID, ADMIN_ID);

    expect(dataSource.transaction).toHaveBeenCalledOnce();
    expect(queryBuilder.setLock).toHaveBeenCalledWith(
      'pessimistic_write',
      undefined,
      ['profile'],
    );
    expect(profile.approvalStatus).toBe(SellerApprovalStatus.APPROVED);
    expect(profile.sellerStatus).toBe(SellerAccountStatus.ACTIVE);
    expect(profile.reviewedByUserId).toBe(ADMIN_ID);
    expect(profile.reviewedAt).toBeInstanceOf(Date);
    expect(userRoles).toEqual([`${APPLICANT_ID}:seller-role-id`]);
    expect(result.approvalStatus).toBe(SellerApprovalStatus.APPROVED);
  });

  it('rolls back profile review and role assignment if the transaction fails', async () => {
    managerQuery.mockRejectedValueOnce(new Error('role insert failed'));

    await expect(service.approve(APPLICATION_ID, ADMIN_ID)).rejects.toThrow(
      'role insert failed',
    );
    expect(profile.approvalStatus).toBe(SellerApprovalStatus.PENDING);
    expect(profile.reviewedAt).toBeNull();
    expect(profile.reviewedByUserId).toBeNull();
    expect(userRoles).toEqual([]);
  });

  it('serializes concurrent approvals so only one pending transition succeeds', async () => {
    const outcomes = await Promise.allSettled([
      service.approve(APPLICATION_ID, ADMIN_ID),
      service.approve(APPLICATION_ID, '00000000-0000-4000-8000-000000000004'),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === 'rejected')).toHaveLength(1);
    const rejected = outcomes.find((outcome) => outcome.status === 'rejected');
    expect(rejected).toMatchObject({
      status: 'rejected',
      reason: expect.any(ConflictException),
    });
    expect(userRoles).toHaveLength(1);
  });

  it('does not duplicate a seller role that already exists', async () => {
    userRoles.push(`${APPLICANT_ID}:seller-role-id`);

    await service.approve(APPLICATION_ID, ADMIN_ID);

    expect(userRoles).toEqual([`${APPLICANT_ID}:seller-role-id`]);
  });

  it('does not approve blocked or archived profiles', async () => {
    profile.sellerStatus = SellerAccountStatus.BLOCKED;
    await expect(service.approve(APPLICATION_ID, ADMIN_ID)).rejects.toThrow(
      ConflictException,
    );
    expect(profileRepository.save).not.toHaveBeenCalled();

    profile.sellerStatus = SellerAccountStatus.ACTIVE;
    profile.archivedAt = new Date();
    await expect(service.approve(APPLICATION_ID, ADMIN_ID)).rejects.toThrow(
      ConflictException,
    );
  });

  it('rejects pending applications with reviewer and reason without granting seller role', async () => {
    const result = await service.reject(
      APPLICATION_ID,
      ADMIN_ID,
      'Qo‘shimcha ma’lumot kerak',
    );

    expect(result.approvalStatus).toBe(SellerApprovalStatus.REJECTED);
    expect(profile.reviewedByUserId).toBe(ADMIN_ID);
    expect(profile.reviewedAt).toBeInstanceOf(Date);
    expect(profile.rejectionReason).toBe('Qo‘shimcha ma’lumot kerak');
    expect(managerQuery).not.toHaveBeenCalled();
  });

  it('rejects a second review and reports a missing application', async () => {
    profile.approvalStatus = SellerApprovalStatus.REJECTED;
    await expect(service.reject(APPLICATION_ID, ADMIN_ID, 'No')).rejects.toThrow(
      ConflictException,
    );

    queryBuilder.getOne.mockResolvedValueOnce(null);
    await expect(service.getById(APPLICATION_ID)).rejects.toThrow(
      NotFoundException,
    );
  });
});
