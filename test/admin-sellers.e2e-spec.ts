import { Test } from '@nestjs/testing';
import {
  ValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { JwtAuthGuard } from '../src/modules/auth/jwt-auth.guard.js';
import {
  createTestCurrentUserLoaderProvider,
  TEST_SESSION_ID,
} from './support/test-current-user-loader.js';
import { PermissionsGuard } from '../src/modules/roles/permissions.guard.js';
import { RolesService } from '../src/modules/roles/roles.service.js';
import { RolesGuard } from '../src/modules/roles/roles.guard.js';
import { AdminSellersController } from '../src/modules/sellers/admin-sellers.controller.js';
import { SellerApplicationsService } from '../src/modules/sellers/seller-applications.service.js';

const E2E_SECRET = 'admin-seller-applications-e2e-secret-long-enough';
const ADMIN_ID = '00000000-0000-4000-8000-000000000002';
const BUYER_ID = '00000000-0000-4000-8000-000000000003';
const APPLICATION_ID = '00000000-0000-4000-8000-000000000001';

describe('Admin seller applications (e2e)', () => {
  let app: INestApplication<App>;
  let jwtService: JwtService;
  let list: ReturnType<typeof vi.fn>;
  let getById: ReturnType<typeof vi.fn>;
  let approve: ReturnType<typeof vi.fn>;
  let reject: ReturnType<typeof vi.fn>;
  let userHasAnyRole: ReturnType<typeof vi.fn>;
  let userHasPermissions: ReturnType<typeof vi.fn>;

  const tokenFor = (userId: string): string =>
    jwtService.sign({ sub: userId, phone: '+998901234567', sid: TEST_SESSION_ID });

  beforeEach(async () => {
    list = vi.fn(async (query: { page: number; limit: number }) => ({
      data: [],
      page: query.page,
      limit: query.limit,
      total: 0,
    }));
    getById = vi.fn().mockResolvedValue({ id: APPLICATION_ID });
    approve = vi.fn().mockResolvedValue({
      id: APPLICATION_ID,
      approvalStatus: 'approved',
      applicant: { id: BUYER_ID, phone: '+998901234567' },
    });
    reject = vi.fn().mockResolvedValue({
      id: APPLICATION_ID,
      approvalStatus: 'rejected',
      rejectionReason: 'Incomplete information',
    });
    userHasAnyRole = vi.fn(async (userId: string, roles: string[]) =>
      userId === ADMIN_ID && roles.includes('admin'),
    );
    userHasPermissions = vi.fn(async (userId: string, permissions: string[]) =>
      userId === ADMIN_ID && permissions.includes('sellers.applications.manage'),
    );
    jwtService = new JwtService({
      secret: E2E_SECRET,
      signOptions: { expiresIn: '1d' },
    });

    const moduleRef = await Test.createTestingModule({
      controllers: [AdminSellersController],
      providers: [
        JwtAuthGuard,
        createTestCurrentUserLoaderProvider(),
        RolesGuard,
        PermissionsGuard,
        { provide: Reflector, useValue: new Reflector() },
        { provide: JwtService, useValue: jwtService },
        {
          provide: RolesService,
          useValue: { userHasAnyRole, userHasPermissions },
        },
        {
          provide: SellerApplicationsService,
          useValue: { list, getById, approve, reject },
        },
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

  it('allows an authorized admin to list applications with filters and pagination', async () => {
    await request(app.getHttpServer())
      .get('/admin/sellers/applications?status=pending&page=2&limit=10')
      .set('Authorization', `Bearer ${tokenFor(ADMIN_ID)}`)
      .expect(200)
      .expect({ data: [], page: 2, limit: 10, total: 0 });

    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'pending', page: 2, limit: 10 }),
    );
  });

  it('denies unauthenticated and non-admin users', async () => {
    await request(app.getHttpServer())
      .get('/admin/sellers/applications')
      .expect(401);

    await request(app.getHttpServer())
      .get('/admin/sellers/applications')
      .set('Authorization', `Bearer ${tokenFor(BUYER_ID)}`)
      .expect(403);
    expect(list).not.toHaveBeenCalled();
  });

  it('requires the seller application permission in addition to the admin role', async () => {
    userHasPermissions.mockResolvedValue(false);

    await request(app.getHttpServer())
      .get('/admin/sellers/applications')
      .set('Authorization', `Bearer ${tokenFor(ADMIN_ID)}`)
      .expect(403);
    expect(userHasPermissions).toHaveBeenCalledWith(
      ADMIN_ID,
      ['sellers.applications.manage'],
    );
  });

  it('routes detail, approval and rejection requests using the JWT admin ID', async () => {
    const authorization = `Bearer ${tokenFor(ADMIN_ID)}`;

    await request(app.getHttpServer())
      .get(`/admin/sellers/applications/${APPLICATION_ID}`)
      .set('Authorization', authorization)
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/admin/sellers/applications/${APPLICATION_ID}/approve`)
      .set('Authorization', authorization)
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/admin/sellers/applications/${APPLICATION_ID}/reject`)
      .set('Authorization', authorization)
      .send({ reason: 'Incomplete information' })
      .expect(200);

    expect(approve).toHaveBeenCalledWith(APPLICATION_ID, ADMIN_ID);
    expect(reject).toHaveBeenCalledWith(
      APPLICATION_ID,
      ADMIN_ID,
      'Incomplete information',
    );
  });

  it('requires a non-empty rejection reason and rejects unknown request fields', async () => {
    const authorization = `Bearer ${tokenFor(ADMIN_ID)}`;

    await request(app.getHttpServer())
      .patch(`/admin/sellers/applications/${APPLICATION_ID}/reject`)
      .set('Authorization', authorization)
      .send({ reason: '   ' })
      .expect(400);
    await request(app.getHttpServer())
      .patch(`/admin/sellers/applications/${APPLICATION_ID}/reject`)
      .set('Authorization', authorization)
      .send({ reason: 'Need details', userId: BUYER_ID })
      .expect(400);
    expect(reject).not.toHaveBeenCalled();
  });
});
