import { UnauthorizedException, ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Reflector } from '@nestjs/core';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { JwtAuthGuard } from '../src/modules/auth/jwt-auth.guard.js';
import { AdminWarehousesController } from '../src/modules/inventory/admin-inventory.controller.js';
import { InventoryService } from '../src/modules/inventory/inventory.service.js';
import { SellerWarehousesController } from '../src/modules/inventory/seller-warehouses.controller.js';
import { PermissionsGuard } from '../src/modules/roles/permissions.guard.js';
import { RolesGuard } from '../src/modules/roles/roles.guard.js';
import { RolesService } from '../src/modules/roles/roles.service.js';
import { SellerAccessGuard } from '../src/modules/sellers/seller-access.guard.js';
import { SellersService } from '../src/modules/sellers/sellers.service.js';

describe('Warehouse and Inventory API (e2e)', () => {
  let app: INestApplication<App>;
  const service = {
    listSellerWarehouses: vi.fn(async (userId: string) => [{ id: 'warehouse-1', sellerUserId: userId }]),
    createWarehouse: vi.fn(async (_userId: string, dto: unknown) => ({ id: 'warehouse-1', ...dto as object })),
    previewLegacyStock: vi.fn(), migrateLegacyStock: vi.fn(), updateSellerWarehouse: vi.fn(),
    listSellerInventory: vi.fn(), adjustInventory: vi.fn(), transferInventory: vi.fn(), listMovements: vi.fn(),
    adminListWarehouses: vi.fn(async () => ({ data: [{ id: 'warehouse-1' }], total: 1 })),
    adminUpdateWarehouse: vi.fn(), adminListInventory: vi.fn(),
  };
  const rolesService = {
    userHasAnyRole: vi.fn(async (userId: string, roles: string[]) =>
      roles.includes('seller') ? userId === 'seller-user' : userId === 'admin-user' && roles.includes('admin')),
    userHasPermissions: vi.fn(async (userId: string) => userId === 'admin-user'),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const moduleBuilder = Test.createTestingModule({
      controllers: [SellerWarehousesController, AdminWarehousesController],
      providers: [
        SellerAccessGuard, RolesGuard, PermissionsGuard,
        { provide: InventoryService, useValue: service },
        { provide: RolesService, useValue: rolesService },
        { provide: SellersService, useValue: { hasApprovedActiveProfile: vi.fn(async (userId: string) => userId === 'seller-user') } },
        { provide: Reflector, useValue: new Reflector() },
      ],
    }).overrideGuard(JwtAuthGuard).useValue({ canActivate: (context: { switchToHttp(): { getRequest(): { headers: Record<string, string>; user?: unknown } } }) => {
      const req = context.switchToHttp().getRequest();
      const userId = req.headers['x-test-user'];
      if (!userId) throw new UnauthorizedException();
      req.user = { sub: userId, sid: '00000000-0000-4000-8000-000000000001', phone: '+998900000000' };
      return true;
    } });
    const moduleRef = await moduleBuilder.compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  afterEach(async () => { await app?.close(); });

  it('requires authentication and scopes seller API calls to the authenticated user', async () => {
    await request(app.getHttpServer()).get('/seller/warehouses').expect(401);
    await request(app.getHttpServer()).get('/seller/warehouses').set('x-test-user', 'seller-user').expect(200);
    expect(service.listSellerWarehouses).toHaveBeenCalledWith('seller-user');
    await request(app.getHttpServer()).get('/seller/warehouses').set('x-test-user', 'other-user').expect(403);
  });

  it('rejects sellerId and admin priority supplied by a seller', async () => {
    await request(app.getHttpServer()).post('/seller/warehouses').set('x-test-user', 'seller-user')
      .send({ name: 'Warehouse', address: 'Address', latitude: 41.3, longitude: 69.2, sellerId: 'foreign' }).expect(400);
    await request(app.getHttpServer()).post('/seller/warehouses').set('x-test-user', 'seller-user')
      .send({ name: 'Warehouse', address: 'Address', latitude: 41.3, longitude: 69.2, priority: 0 }).expect(400);
    expect(service.createWarehouse).not.toHaveBeenCalled();
  });

  it('validates coordinates and creates an active-by-default seller warehouse', async () => {
    await request(app.getHttpServer()).post('/seller/warehouses').set('x-test-user', 'seller-user')
      .send({ name: 'Warehouse', address: 'Address', latitude: 91, longitude: 69 }).expect(400);
    await request(app.getHttpServer()).post('/seller/warehouses').set('x-test-user', 'seller-user')
      .send({ name: 'Warehouse', address: 'Address', latitude: 41.3, longitude: 69.2 }).expect(201);
    expect(service.createWarehouse).toHaveBeenCalledWith('seller-user', expect.objectContaining({ latitude: 41.3, longitude: 69.2 }));
  });

  it('allows admin inventory views only through the admin role and permission guards', async () => {
    await request(app.getHttpServer()).get('/admin/warehouses').set('x-test-user', 'seller-user').expect(403);
    await request(app.getHttpServer()).get('/admin/warehouses').set('x-test-user', 'admin-user').expect(200);
    expect(service.adminListWarehouses).toHaveBeenCalled();
    expect(rolesService.userHasPermissions).toHaveBeenCalledWith('admin-user', ['warehouses.admin.manage']);
  });

  it('allows primary Warehouse selection only through the existing admin manage permission', async () => {
    const warehouseId = '00000000-0000-4000-8000-000000000017';
    await request(app.getHttpServer()).patch(`/admin/warehouses/${warehouseId}`)
      .set('x-test-user', 'seller-user').send({ isPrimary: true }).expect(403);
    await request(app.getHttpServer()).patch(`/admin/warehouses/${warehouseId}`)
      .set('x-test-user', 'admin-user').send({ isPrimary: true }).expect(200);
    expect(service.adminUpdateWarehouse).toHaveBeenCalledWith(warehouseId, { isPrimary: true });
    expect(rolesService.userHasPermissions).toHaveBeenCalledWith('admin-user', ['warehouses.admin.manage']);
  });
});
