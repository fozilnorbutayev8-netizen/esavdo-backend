import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import {
  Controller,
  ValidationPipe,
  type INestApplication,
  Get,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { Repository } from 'typeorm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { JwtAuthGuard } from '../src/modules/auth/jwt-auth.guard.js';
import {
  createTestCurrentUserLoaderProvider,
  TEST_SESSION_ID,
} from './support/test-current-user-loader.js';
import { RolesService } from '../src/modules/roles/roles.service.js';
import { SellerAccessGuard } from '../src/modules/sellers/seller-access.guard.js';
import { SellerProfile, SellerApprovalStatus } from '../src/modules/sellers/seller-profile.entity.js';
import { Warehouse } from '../src/modules/inventory/warehouse.entity.js';
import { SellersController } from '../src/modules/sellers/sellers.controller.js';
import { SellersService } from '../src/modules/sellers/sellers.service.js';

const E2E_SECRET = 'sellers-profile-e2e-secret-of-sufficient-length';
const SELLER_A = '00000000-0000-4000-8000-000000000011';
const SELLER_B = '00000000-0000-4000-8000-000000000012';
const BUYER_A = '00000000-0000-4000-8000-000000000013';
const SELLER_PENDING = '00000000-0000-4000-8000-000000000014';
const SELLER_APPROVED = '00000000-0000-4000-8000-000000000015';
const SELLER_BLOCKED = '00000000-0000-4000-8000-000000000016';

@Controller('test/seller-only')
@UseGuards(JwtAuthGuard, SellerAccessGuard)
class SellerOnlyTestController {
  @Get()
  accessSellerFeature() {
    return { allowed: true };
  }
}

describe('SellerProfile application (e2e)', () => {
  let app: INestApplication<App>;
  let jwtService: JwtService;
  let profiles: SellerProfile[];
  let warehouses: Warehouse[];
  let repository: {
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
  let dataSource: { transaction: ReturnType<typeof vi.fn> };
  let userHasAnyRole: ReturnType<typeof vi.fn>;
  let assignRole: ReturnType<typeof vi.fn>;

  const tokenFor = (userId: string): string =>
    jwtService.sign({ sub: userId, phone: '+998901234567', sid: TEST_SESSION_ID });

  const makeProfile = (userId: string, businessName: string): SellerProfile =>
    Object.assign(new SellerProfile(), {
      id: randomUUID(),
      user: { id: userId },
      userId,
      businessName,
      businessDescription: null,
      contactPhone: null,
      contactEmail: null,
      approvalStatus: SellerApprovalStatus.PENDING,
      reviewedAt: null,
      reviewedByUserId: null,
      rejectionReason: null,
      sellerStatus: 'active',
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
    }) as SellerProfile;

  beforeEach(async () => {
    profiles = [];
    warehouses = [];
    repository = {
      findOne: vi.fn(async (options: { where: { user: { id: string } } }) =>
        profiles.find(
          (profile) => profile.userId === options.where.user.id,
        ) ?? null,
      ),
      findOneBy: vi.fn(async (criteria: { id: string }) =>
        profiles.find((profile) => profile.id === criteria.id) ?? null,
      ),
      create: vi.fn((values: Partial<SellerProfile>) =>
        Object.assign(new SellerProfile(), values),
      ),
      save: vi.fn(async (profile: SellerProfile) => {
        profile.userId = profile.user.id;
        profile.id ??= randomUUID();
        profile.createdAt ??= new Date();
        profile.updatedAt = new Date();
        const index = profiles.findIndex(
          (item) => item.userId === profile.userId,
        );
        if (index < 0) profiles.push(profile);
        else profiles[index] = profile;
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
        Object.assign(profile, changes);
        return { affected: 1 };
      }),
    };
    warehouseRepository = {
      create: vi.fn((values: Partial<Warehouse>) => Object.assign(new Warehouse(), values)),
      save: vi.fn(async (warehouse: Warehouse) => {
        warehouse.id ??= randomUUID();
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
    const manager = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        if (sql.includes('FROM "seller_profiles"') && sql.includes('FOR UPDATE')) {
          const profile = profiles.find((item) => item.userId === params[0]);
          return profile ? [{ id: profile.id }] : [];
        }
        if (sql.includes('FROM "warehouses"') && sql.includes('is_primary"=true')) {
          return warehouses.filter((warehouse) =>
            warehouse.sellerId === params[0] && warehouse.isPrimary && !warehouse.isActive,
          ).map((warehouse) => ({ id: warehouse.id }));
        }
        return [];
      }),
      getRepository: (entity: unknown) => entity === SellerProfile ? repository : warehouseRepository,
    };
    dataSource = {
      transaction: vi.fn(async (callback: (txManager: typeof manager) => unknown) => callback(manager)),
    };
    userHasAnyRole = vi.fn(async (userId: string, roles: string[]) =>
      [SELLER_A, SELLER_B, SELLER_PENDING, SELLER_APPROVED, SELLER_BLOCKED].includes(
        userId,
      ) && roles.includes('seller'),
    );
    assignRole = vi.fn();
    jwtService = new JwtService({
      secret: E2E_SECRET,
      signOptions: { expiresIn: '1d' },
    });

    const moduleRef = await Test.createTestingModule({
      controllers: [SellersController, SellerOnlyTestController],
      providers: [
        SellersService,
        JwtAuthGuard,
        createTestCurrentUserLoaderProvider(),
        SellerAccessGuard,
        { provide: Reflector, useValue: new Reflector() },
        { provide: JwtService, useValue: jwtService },
        {
          provide: RolesService,
          useValue: { userHasAnyRole, assignRole },
        },
        {
          provide: getRepositoryToken(SellerProfile),
          useValue: repository as unknown as Repository<SellerProfile>,
        },
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  it('allows a buyer to apply using the JWT subject without assigning seller role', async () => {
    const response = await request(app.getHttpServer())
      .post('/sellers/profile/apply')
      .set('Authorization', `Bearer ${tokenFor(BUYER_A)}`)
      .send({
        businessName: 'Seller A Shop',
        businessDescription: 'Description',
        contactPhone: '+998901234567',
        contactEmail: 'seller-a@example.test',
        warehouse: {
          name: 'Seller A Warehouse',
          address: 'Seller A address',
          latitude: 41.3111,
          longitude: 69.2797,
        },
      })
      .expect(201);

    expect(response.body).toMatchObject({
      businessName: 'Seller A Shop',
      approvalStatus: 'pending',
      sellerStatus: 'active',
    });
    expect(profiles[0].userId).toBe(BUYER_A);
    expect(warehouses).toHaveLength(1);
    expect(warehouses[0]).toMatchObject({
      seller: { id: profiles[0].id },
      name: 'Seller A Warehouse',
      address: 'Seller A address',
      latitude: '41.3111',
      longitude: '69.2797',
      isPrimary: true,
      isActive: false,
    });
    expect(dataSource.transaction).toHaveBeenCalledOnce();
    expect(assignRole).not.toHaveBeenCalled();
    expect(response.body).not.toHaveProperty('user');
    expect(response.body).not.toHaveProperty('userId');
    expect(response.body).not.toHaveProperty('passwordHash');
    expect(response.body).not.toHaveProperty('passwordSetupTokenHash');
    expect(response.body).not.toHaveProperty('reviewedByUserId');
  });

  it('rejects unauthenticated requests and does not accept userId from the body', async () => {
    await request(app.getHttpServer())
      .post('/sellers/profile/apply')
      .send({ businessName: 'Buyer Shop' })
      .expect(401);

    await request(app.getHttpServer())
      .post('/sellers/profile/apply')
      .set('Authorization', `Bearer ${tokenFor(BUYER_A)}`)
      .send({ businessName: 'Seller Shop', userId: SELLER_B, warehouse: {
        name: 'Warehouse', address: 'Address', latitude: 41.3, longitude: 69.2,
      } })
      .expect(400);
  });

  it('requires and validates nested warehouse details and rejects server-owned warehouse state', async () => {
    const url = '/sellers/profile/apply';
    const auth = { Authorization: `Bearer ${tokenFor(BUYER_A)}` };
    const body = {
      businessName: 'Seller Shop',
      warehouse: { name: 'Warehouse', address: 'Address', latitude: 41.3, longitude: 69.2 },
    };

    await request(app.getHttpServer()).post(url).set(auth).send({ businessName: body.businessName }).expect(400);
    await request(app.getHttpServer()).post(url).set(auth).send({
      ...body, warehouse: { ...body.warehouse, latitude: 91 },
    }).expect(400);
    for (const key of ['isActive', 'isPrimary', 'is_active', 'is_primary']) {
      await request(app.getHttpServer()).post(url).set(auth).send({
        ...body, warehouse: { ...body.warehouse, [key]: true },
      }).expect(400);
    }
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('rejects duplicate pending applications', async () => {
    profiles.push(makeProfile(SELLER_A, 'Existing Shop'));

    await request(app.getHttpServer())
      .post('/sellers/profile/apply')
      .set('Authorization', `Bearer ${tokenFor(SELLER_A)}`)
      .send({ businessName: 'Duplicate Shop', warehouse: {
        name: 'Warehouse', address: 'Address', latitude: 41.3, longitude: 69.2,
      } })
      .expect(409);
    expect(warehouseRepository.save).not.toHaveBeenCalled();
  });

  it('allows a rejected seller to reapply and clears previous review fields', async () => {
    const rejected = makeProfile(SELLER_A, 'Rejected Shop');
    rejected.approvalStatus = SellerApprovalStatus.REJECTED;
    rejected.reviewedAt = new Date('2026-01-02T00:00:00.000Z');
    rejected.reviewedByUserId = 'admin-1';
    rejected.rejectionReason = 'Please update the shop details';
    profiles.push(rejected);
    warehouses.push(Object.assign(new Warehouse(), {
      id: 'warehouse-rejected', seller: rejected, sellerId: rejected.id,
      name: 'Old warehouse', address: 'Old address', latitude: '40', longitude: '68',
      isPrimary: true, isActive: false, priority: 100,
    }));

    const response = await request(app.getHttpServer())
      .post('/sellers/profile/apply')
      .set('Authorization', `Bearer ${tokenFor(SELLER_A)}`)
      .send({ businessName: 'Corrected Shop', warehouse: {
        name: 'Corrected Warehouse', address: 'Corrected address', latitude: 41.4, longitude: 69.3,
      } })
      .expect(201);

    expect(profiles).toHaveLength(1);
    expect(response.body).toMatchObject({
      id: rejected.id,
      businessName: 'Corrected Shop',
      approvalStatus: 'pending',
      reviewedAt: null,
      rejectionReason: null,
    });
    expect(rejected.reviewedByUserId).toBeNull();
    expect(warehouses).toHaveLength(1);
    expect(warehouses[0]).toMatchObject({
      id: 'warehouse-rejected', name: 'Corrected Warehouse', address: 'Corrected address',
      isPrimary: true, isActive: false,
    });
  });

  it('scopes profile reads to the JWT subject and exposes no other seller profile', async () => {
    profiles.push(
      makeProfile(SELLER_A, 'Seller A Private Shop'),
      makeProfile(SELLER_B, 'Seller B Private Shop'),
    );

    const response = await request(app.getHttpServer())
      .get('/sellers/profile/me')
      .set('Authorization', `Bearer ${tokenFor(SELLER_A)}`)
      .expect(200);

    expect(response.body.businessName).toBe('Seller A Private Shop');
    expect(response.body.businessName).not.toBe('Seller B Private Shop');
    expect(repository.findOne).toHaveBeenCalledWith({
      where: { user: { id: SELLER_A } },
    });
    await request(app.getHttpServer())
      .get(`/sellers/profile/${SELLER_B}`)
      .set('Authorization', `Bearer ${tokenFor(SELLER_A)}`)
      .expect(404);
  });

  it('blocks seller-only features for unapproved profiles', async () => {
    profiles.push(makeProfile(SELLER_PENDING, 'Pending Shop'));

    await request(app.getHttpServer())
      .get('/test/seller-only')
      .set('Authorization', `Bearer ${tokenFor(SELLER_PENDING)}`)
      .expect(403);
  });

  it('allows seller-only features only for an approved active profile', async () => {
    const approved = makeProfile(SELLER_APPROVED, 'Approved Shop');
    approved.approvalStatus = SellerApprovalStatus.APPROVED;
    profiles.push(approved);

    await request(app.getHttpServer())
      .get('/test/seller-only')
      .set('Authorization', `Bearer ${tokenFor(SELLER_APPROVED)}`)
      .expect(200)
      .expect({ allowed: true });

    const blocked = makeProfile(SELLER_BLOCKED, 'Blocked Shop');
    blocked.approvalStatus = SellerApprovalStatus.APPROVED;
    blocked.sellerStatus = 'blocked' as SellerProfile['sellerStatus'];
    profiles.push(blocked);
    await request(app.getHttpServer())
      .get('/test/seller-only')
      .set('Authorization', `Bearer ${tokenFor(SELLER_BLOCKED)}`)
      .expect(403);
  });
});
