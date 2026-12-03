import { Test } from '@nestjs/testing';
import { ConflictException, NotFoundException, ValidationPipe, type INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { DataSource, type EntityManager } from 'typeorm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { JwtAuthGuard } from '../src/modules/auth/jwt-auth.guard.js';
import {
  createTestCurrentUserLoaderProvider,
  TEST_SESSION_ID,
} from './support/test-current-user-loader.js';
import { RolesService } from '../src/modules/roles/roles.service.js';
import { RolesGuard } from '../src/modules/roles/roles.guard.js';
import { PermissionsGuard } from '../src/modules/roles/permissions.guard.js';
import { SellerAccessGuard } from '../src/modules/sellers/seller-access.guard.js';
import { SellerAccountStatus, SellerApprovalStatus, SellerProfile } from '../src/modules/sellers/seller-profile.entity.js';
import { SellersService } from '../src/modules/sellers/sellers.service.js';
import { ProductsController } from '../src/products/products.controller.js';
import { ProductsService } from '../src/products/products.service.js';
import { Product, ProductStatus } from '../src/products/product.entity.js';
import { ProductVariant } from '../src/products/product-variant.entity.js';
import { ProductRevisionStatus } from '../src/products/product-revision.entity.js';
import { ProductAttributeValuesService } from '../src/products/product-attribute-values.service.js';
import { ProductRevisionsController } from '../src/products/product-revisions.controller.js';
import { ProductModerationController, ProductRevisionModerationController } from '../src/products/product-moderation.controller.js';
import { ProductRevisionsService } from '../src/products/product-revisions.service.js';
import { ProductsPublicController } from '../src/products/products-public.controller.js';
import { ProductImagesService } from '../src/products/product-images.service.js';

const SECRET = 'products-e2e-secret-long-enough-for-signing';
const SELLER_ID = '00000000-0000-4000-8000-000000000001';
const BUYER_ID = '00000000-0000-4000-8000-000000000002';
const CATEGORY_ID = '00000000-0000-4000-8000-000000000003';
const PRODUCT_ID = '00000000-0000-4000-8000-000000000004';
const VARIANT_ID = '00000000-0000-4000-8000-000000000005';
const REVISION_ID = '00000000-0000-4000-8000-000000000006';
const ADMIN_ID = '00000000-0000-4000-8000-000000000007';
const ADMIN_NO_PERMISSION_ID = '00000000-0000-4000-8000-000000000008';

describe('Products seller API (e2e)', () => {
  let app: INestApplication<App>;
  let jwt: JwtService;
  let createProduct: ReturnType<typeof vi.fn>;
  let addVariant: ReturnType<typeof vi.fn>;
  let archiveVariant: ReturnType<typeof vi.fn>;
  let submitForReview: ReturnType<typeof vi.fn>;
  let listAttributeValues: ReturnType<typeof vi.fn>;
  let saveAttributeValues: ReturnType<typeof vi.fn>;
  let createRevision: ReturnType<typeof vi.fn>;
  let history: ReturnType<typeof vi.fn>;
  let approveProduct: ReturnType<typeof vi.fn>;
  let rejectProduct: ReturnType<typeof vi.fn>;
  let suspendProduct: ReturnType<typeof vi.fn>;
  let approveRevision: ReturnType<typeof vi.fn>;
  let rejectRevision: ReturnType<typeof vi.fn>;
  let hasRole: ReturnType<typeof vi.fn>;
  let revisionStatus: 'pending_review' | 'approved' | 'rejected';
  let revisionCount: number;
  let publicProduct: {
    id: string;
    name: string;
    status: 'approved';
    variants: Array<{ id: string; name: string; priceUzs: number }>;
    attributes: Array<{ attributeDefinitionId: string; value: unknown }>;
  };

  const auth = (userId: string) => `Bearer ${jwt.sign({ sub: userId, phone: '+998901234567', sid: TEST_SESSION_ID })}`;

  beforeEach(async () => {
    jwt = new JwtService({ secret: SECRET, signOptions: { expiresIn: '1d' } });
    revisionStatus = 'pending_review';
    revisionCount = 0;
    publicProduct = {
      id: PRODUCT_ID,
      name: 'Camera',
      status: 'approved',
      variants: [{ id: VARIANT_ID, name: 'Standart', priceUzs: 100000 }],
      attributes: [{ attributeDefinitionId: CATEGORY_ID, value: 'cotton' }],
    };
    hasRole = vi.fn(async (userId: string, roles: string[]) =>
      (userId === SELLER_ID && roles.includes('seller')) ||
      ([ADMIN_ID, ADMIN_NO_PERMISSION_ID].includes(userId) && roles.includes('admin')),
    );
    createProduct = vi.fn(async (userId: string, input: Record<string, unknown>) => ({
      id: PRODUCT_ID, sellerId: SELLER_ID, categoryId: input.categoryId, status: 'draft',
      variants: [{ id: VARIANT_ID, name: 'Standart', sku: 'ESV-1', priceUzs: input.priceUzs }],
      ownerUserId: userId,
    }));
    addVariant = vi.fn(async (userId: string, productId: string, input: Record<string, unknown>) => ({
      id: VARIANT_ID, productId, name: input.name, ownerUserId: userId,
    }));
    archiveVariant = vi.fn(async () => ({ success: true }));
    submitForReview = vi.fn(async () => ({ id: PRODUCT_ID, status: 'pending_review' }));
    listAttributeValues = vi.fn(async () => []);
    saveAttributeValues = vi.fn(async (_userId: string, _productId: string, values: unknown[]) => values);
    let revisionQueue = Promise.resolve();
    const serializeRevision = <T>(work: () => Promise<T>): Promise<T> => {
      const next = revisionQueue.then(work);
      revisionQueue = next.then(() => undefined, () => undefined);
      return next;
    };
    createRevision = vi.fn(async (userId: string, productId: string) => {
      if (productId !== PRODUCT_ID) throw new NotFoundException('Mahsulot topilmadi');
      if (revisionCount > 0 && revisionStatus === 'pending_review') {
        throw new ConflictException('Mahsulotda ko‘rib chiqilayotgan revision mavjud');
      }
      revisionCount += 1;
      revisionStatus = 'pending_review';
      return { id: REVISION_ID, userId, productId, status: revisionStatus };
    });
    history = vi.fn(async () => (revisionCount > 0 ? [{ id: REVISION_ID, status: revisionStatus }] : []));
    approveProduct = vi.fn(async (productId: string) => ({ id: productId, status: 'approved' }));
    rejectProduct = vi.fn(async (productId: string, _admin: string, reason: string) => ({ id: productId, status: 'rejected', reason }));
    suspendProduct = vi.fn(async (productId: string) => ({ id: productId, status: 'suspended' }));
    approveRevision = vi.fn((revisionId: string) => serializeRevision(async () => {
      if (revisionId !== REVISION_ID) throw new NotFoundException('Revision topilmadi');
      if (revisionStatus !== 'pending_review') {
        throw new ConflictException('Revision allaqachon ko‘rib chiqilgan');
      }
      await Promise.resolve();
      revisionStatus = 'approved';
      publicProduct = {
        ...publicProduct,
        name: 'Updated camera',
        variants: [{ ...publicProduct.variants[0], name: 'Updated Standart' }],
        attributes: [{ ...publicProduct.attributes[0], value: 'linen' }],
      };
      return { id: revisionId, status: revisionStatus };
    }));
    rejectRevision = vi.fn((revisionId: string, _admin: string, reason: string) => serializeRevision(async () => {
      if (revisionId !== REVISION_ID) throw new NotFoundException('Revision topilmadi');
      if (revisionStatus !== 'pending_review') {
        throw new ConflictException('Revision allaqachon ko‘rib chiqilgan');
      }
      await Promise.resolve();
      revisionStatus = 'rejected';
      return { id: revisionId, status: revisionStatus, reason };
    }));
    const moduleRef = await Test.createTestingModule({
      controllers: [ProductsController, ProductRevisionsController, ProductModerationController,
        ProductRevisionModerationController, ProductsPublicController],
      providers: [
        JwtAuthGuard,
        createTestCurrentUserLoaderProvider(),
        SellerAccessGuard,
        RolesGuard,
        PermissionsGuard,
        { provide: Reflector, useValue: new Reflector() },
        { provide: JwtService, useValue: jwt },
        {
          provide: RolesService, useValue: {
            userHasAnyRole: hasRole,
            userHasPermissions: vi.fn(async (userId: string) => userId === ADMIN_ID),
          }
        },
        { provide: SellersService, useValue: { hasApprovedActiveProfile: vi.fn(async (id: string) => id === SELLER_ID) } },
        {
          provide: ProductsService, useValue: {
            createProduct, addVariant, archiveVariant, submitForReview,
            findPublicProduct: vi.fn(async (id: string) => {
              if (id !== PRODUCT_ID) throw new NotFoundException('Mahsulot topilmadi');
              return publicProduct;
            }),
          }
        },
        { provide: ProductImagesService, useValue: { publicImages: vi.fn(async () => new Map()) } },
        { provide: ProductAttributeValuesService, useValue: { list: listAttributeValues, save: saveAttributeValues } },
        {
          provide: ProductRevisionsService, useValue: {
            create: createRevision, history, approveProduct, rejectProduct, suspendProduct,
            approveRevision, rejectRevision,
            pendingProducts: vi.fn(async () => []), pendingRevisions: vi.fn(async () => []),
            revisionDetails: vi.fn(async () => ({ id: REVISION_ID })),
          }
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  it('creates a seller-owned product and returns its automatic default variant', async () => {
    const response = await request(app.getHttpServer())
      .post('/seller/products')
      .set('Authorization', auth(SELLER_ID))
      .send({ categoryId: CATEGORY_ID, name: 'Camera', priceUzs: 100000, stock: 2 })
      .expect(201);
    expect(response.body).toMatchObject({ status: 'draft', variants: [{ name: 'Standart' }] });
    expect(createProduct).toHaveBeenCalledWith(SELLER_ID, expect.objectContaining({ categoryId: CATEGORY_ID }));
  });

  it('does not accept a seller id from the request and blocks non-sellers', async () => {
    await request(app.getHttpServer())
      .post('/seller/products')
      .set('Authorization', auth(SELLER_ID))
      .send({ categoryId: CATEGORY_ID, name: 'Camera', priceUzs: 100, sellerId: BUYER_ID })
      .expect(400);
    await request(app.getHttpServer())
      .post('/seller/products')
      .set('Authorization', auth(BUYER_ID))
      .send({ categoryId: CATEGORY_ID, name: 'Camera', priceUzs: 100 })
      .expect(403);
    expect(createProduct).not.toHaveBeenCalled();
  });

  it('adds and archives variants through seller-scoped operations', async () => {
    await request(app.getHttpServer())
      .post(`/seller/products/${PRODUCT_ID}/variants`)
      .set('Authorization', auth(SELLER_ID))
      .send({ name: 'Blue', priceUzs: 125000, sellerWarehouseCode: 'B-1' })
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/seller/products/${PRODUCT_ID}/variants/${VARIANT_ID}/archive`)
      .set('Authorization', auth(SELLER_ID))
      .expect(200)
      .expect({ success: true });
    expect(addVariant).toHaveBeenCalledWith(SELLER_ID, PRODUCT_ID, expect.objectContaining({ name: 'Blue' }));
    expect(archiveVariant).toHaveBeenCalledWith(SELLER_ID, PRODUCT_ID, VARIANT_ID);
  });

  it('gets and saves product attributes and submits through the moderation validator', async () => {
    const authorization = auth(SELLER_ID);
    await request(app.getHttpServer())
      .get(`/seller/products/${PRODUCT_ID}/attributes`)
      .set('Authorization', authorization)
      .expect(200)
      .expect([]);
    await request(app.getHttpServer())
      .put(`/seller/products/${PRODUCT_ID}/attributes`)
      .set('Authorization', authorization)
      .send({ values: [{ attributeDefinitionId: CATEGORY_ID, value: 'cotton' }] })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/seller/products/${PRODUCT_ID}/submit`)
      .set('Authorization', authorization)
      .expect(201)
      .expect({ id: PRODUCT_ID, status: 'pending_review' });
    expect(listAttributeValues).toHaveBeenCalledWith(SELLER_ID, PRODUCT_ID);
    expect(saveAttributeValues).toHaveBeenCalledWith(SELLER_ID, PRODUCT_ID, [
      expect.objectContaining({ attributeDefinitionId: CATEGORY_ID, value: 'cotton' }),
    ]);
    expect(submitForReview).toHaveBeenCalledWith(SELLER_ID, PRODUCT_ID);
  });

  it('creates seller revisions while public reads stay approved-only', async () => {
    const authorization = auth(SELLER_ID);
    const created = await request(app.getHttpServer())
      .post(`/seller/products/${PRODUCT_ID}/revisions`)
      .set('Authorization', authorization)
      .send({ name: 'Updated camera' })
      .expect(201);
    expect(created.body).toMatchObject({ status: 'pending_review' });
    await request(app.getHttpServer())
      .get(`/seller/products/${PRODUCT_ID}/revisions`)
      .set('Authorization', authorization)
      .expect(200);
    const publicProduct = await request(app.getHttpServer())
      .get(`/products/${PRODUCT_ID}`)
      .expect(200);
    expect(publicProduct.body).toMatchObject({ status: 'approved' });
    expect(createRevision).toHaveBeenCalledWith(SELLER_ID, PRODUCT_ID, expect.objectContaining({ name: 'Updated camera' }));
  });

  it('protects moderation with JWT, admin role, and products.moderate permission', async () => {
    const admin = auth(ADMIN_ID);
    await request(app.getHttpServer())
      .patch(`/admin/products/${PRODUCT_ID}/approve`)
      .set('Authorization', admin)
      .expect(200)
      .expect({ id: PRODUCT_ID, status: 'approved' });
    await request(app.getHttpServer())
      .patch(`/admin/products/${PRODUCT_ID}/reject`)
      .set('Authorization', admin)
      .send({ reason: 'Incomplete details' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/admin/product-revisions/${REVISION_ID}/approve`)
      .set('Authorization', admin)
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/admin/product-revisions/${REVISION_ID}/reject`)
      .set('Authorization', admin)
      .send({})
      .expect(400);
    await request(app.getHttpServer())
      .patch(`/admin/products/${PRODUCT_ID}/approve`)
      .set('Authorization', auth(ADMIN_NO_PERMISSION_ID))
      .expect(403);
    await request(app.getHttpServer())
      .patch(`/admin/products/${PRODUCT_ID}/approve`)
      .expect(401);
  });

  it('keeps the approved public product unchanged while a revision is pending', async () => {
    await request(app.getHttpServer())
      .post(`/seller/products/${PRODUCT_ID}/revisions`)
      .set('Authorization', auth(SELLER_ID))
      .send({ name: 'Updated camera' })
      .expect(201);

    const publicBeforeApproval = await request(app.getHttpServer())
      .get(`/products/${PRODUCT_ID}`)
      .expect(200);

    expect(publicBeforeApproval.body.name).toBe('Camera');
    expect(publicBeforeApproval.body.variants[0].name).toBe('Standart');
    expect(publicBeforeApproval.body.attributes[0].value).toBe('cotton');
  });

  it('prevents a second pending revision and rejects a foreign seller revision', async () => {
    await request(app.getHttpServer())
      .post(`/seller/products/${PRODUCT_ID}/revisions`)
      .set('Authorization', auth(SELLER_ID))
      .send({ name: 'First update' })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/seller/products/${PRODUCT_ID}/revisions`)
      .set('Authorization', auth(SELLER_ID))
      .send({ name: 'Second update' })
      .expect(409);

    await request(app.getHttpServer())
      .post(`/seller/products/${PRODUCT_ID}/revisions`)
      .set('Authorization', auth(BUYER_ID))
      .send({ name: 'Foreign update' })
      .expect(403);
  });

  it('applies or rejects a revision and exposes one final public state', async () => {
    await request(app.getHttpServer())
      .post(`/seller/products/${PRODUCT_ID}/revisions`)
      .set('Authorization', auth(SELLER_ID))
      .send({ name: 'Updated camera' })
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/admin/product-revisions/${REVISION_ID}/approve`)
      .set('Authorization', auth(ADMIN_ID))
      .expect(200);

    const publicAfterApproval = await request(app.getHttpServer())
      .get(`/products/${PRODUCT_ID}`)
      .expect(200);
    expect(publicAfterApproval.body.name).toBe('Updated camera');
    expect(publicAfterApproval.body.variants[0].name).toBe('Updated Standart');
    expect(publicAfterApproval.body.attributes[0].value).toBe('linen');

    await request(app.getHttpServer())
      .patch(`/admin/product-revisions/${REVISION_ID}/reject`)
      .set('Authorization', auth(ADMIN_ID))
      .send({ reason: 'Late reject' })
      .expect(409);

    const publicAfterRace = await request(app.getHttpServer())
      .get(`/products/${PRODUCT_ID}`)
      .expect(200);
    expect(publicAfterRace.body.name).toBe('Updated camera');
  });

  it('serializes parallel approve and reject requests', async () => {
    await request(app.getHttpServer())
      .post(`/seller/products/${PRODUCT_ID}/revisions`)
      .set('Authorization', auth(SELLER_ID))
      .send({ name: 'Race update' })
      .expect(201);

    const outcomes = await Promise.allSettled([
      request(app.getHttpServer())
        .patch(`/admin/product-revisions/${REVISION_ID}/approve`)
        .set('Authorization', auth(ADMIN_ID)),
      request(app.getHttpServer())
        .patch(`/admin/product-revisions/${REVISION_ID}/reject`)
        .set('Authorization', auth(ADMIN_ID))
        .send({ reason: 'Parallel reject' }),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(2);
    const statuses = outcomes.map((outcome) =>
      outcome.status === 'fulfilled' ? outcome.value.status : null,
    );
    expect(statuses.filter((status) => status && status >= 200 && status < 300)).toHaveLength(1);
    expect(statuses).toContain(409);

    const finalPublic = await request(app.getHttpServer())
      .get(`/products/${PRODUCT_ID}`)
      .expect(200);
    expect(finalPublic.body.name).toBeOneOf(['Camera', 'Updated camera']);
  });
});

describe('ProductRevision variant limit (e2e)', () => {
  let app: INestApplication<App>;
  let jwt: JwtService;
  let variantLimit: number;
  let hasPendingRevision: boolean;

  const auth = (userId: string) => `Bearer ${jwt.sign({ sub: userId, phone: '+998901234567', sid: TEST_SESSION_ID })}`;

  beforeEach(async () => {
    jwt = new JwtService({ secret: SECRET, signOptions: { expiresIn: '1d' } });
    variantLimit = 2;
    hasPendingRevision = false;

    const query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM seller_profiles WHERE user_id')) {
        return [{
          id: 'seller-profile-1',
          approval_status: SellerApprovalStatus.APPROVED,
          seller_status: SellerAccountStatus.ACTIVE,
          archived_at: null,
          variant_limit: variantLimit,
          variant_limit_unlimited: false,
        }];
      }
      if (sql.includes('FROM products product JOIN seller_profiles')) {
        return [{
          id: PRODUCT_ID,
          name: 'Camera',
          description: null,
          category_id: CATEGORY_ID,
          status: ProductStatus.APPROVED,
        }];
      }
      if (sql.includes('SELECT id FROM product_revisions WHERE product_id')) {
        return hasPendingRevision ? [{ id: REVISION_ID }] : [];
      }
      if (sql.includes('SELECT id, name, sku, price_uzs')) {
        return [{
          id: VARIANT_ID,
          name: 'Standart',
          sku: 'ESV-1',
          priceUzs: 100000,
          stock: 2,
          sellerWarehouseCode: null,
          manufacturerBarcode: null,
          isDefault: true,
          isArchived: false,
        }];
      }
      if (sql.includes('FROM product_attribute_values value')) return [];
      if (sql.includes('SELECT id FROM categories')) return [{ id: CATEGORY_ID }];
      if (sql.includes('FROM product_variants WHERE product_id')) {
        return [{ id: VARIANT_ID, sku: 'ESV-1', is_archived: false, price_uzs: 100000, stock: 2, seller_warehouse_code: null }];
      }
      if (sql.includes('SELECT id, sku FROM product_variants WHERE sku')) {
        return [{ id: VARIANT_ID, sku: 'ESV-1' }];
      }
      return [];
    });

    const revisionRepository = {
      create: vi.fn((input) => input),
      save: vi.fn(async (input) => {
        hasPendingRevision = true;
        return {
          id: REVISION_ID,
          productId: PRODUCT_ID,
          ...input,
          status: ProductRevisionStatus.PENDING_REVIEW,
          createdAt: new Date('2026-01-01T00:00:00Z'),
        };
      }),
    };
    const manager = {
      query,
      getRepository: vi.fn(() => revisionRepository),
    } as unknown as EntityManager;
    const dataSource = {
      query,
      transaction: vi.fn(async (callback: (em: EntityManager) => Promise<unknown>) => callback(manager)),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [ProductRevisionsController],
      providers: [
        JwtAuthGuard,
        createTestCurrentUserLoaderProvider(),
        SellerAccessGuard,
        ProductRevisionsService,
        { provide: Reflector, useValue: new Reflector() },
        { provide: JwtService, useValue: jwt },
        {
          provide: RolesService,
          useValue: {
            userHasAnyRole: vi.fn(async (userId: string, roles: string[]) =>
              userId === SELLER_ID && roles.includes('seller'),
            ),
          },
        },
        {
          provide: SellersService,
          useValue: { hasApprovedActiveProfile: vi.fn(async (id: string) => id === SELLER_ID) },
        },
        { provide: DataSource, useValue: dataSource },
        {
          provide: ProductAttributeValuesService,
          useValue: { normalizeSnapshotValues: vi.fn(async (_em, _catId, values) => values) },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  it('rejects adding multiple new variants in one revision when exceeding seller variant limit with 409', async () => {
    await request(app.getHttpServer())
      .post(`/seller/products/${PRODUCT_ID}/revisions`)
      .set('Authorization', auth(SELLER_ID))
      .send({
        variants: [
          { id: VARIANT_ID, name: 'Standart', priceUzs: 100000, stock: 2, isDefault: true, isArchived: false },
          { name: 'Black', priceUzs: 110000, stock: 3, isDefault: false, isArchived: false },
          { name: 'Silver', priceUzs: 120000, stock: 3, isDefault: false, isArchived: false },
        ],
      })
      .expect(409);

    expect(hasPendingRevision).toBe(false);
  });

  it('allows resubmitting existing variants even at limit and allows adding a new variant within limit', async () => {
    variantLimit = 1;
    await request(app.getHttpServer())
      .post(`/seller/products/${PRODUCT_ID}/revisions`)
      .set('Authorization', auth(SELLER_ID))
      .send({
        variants: [
          { id: VARIANT_ID, name: 'Standart edited', priceUzs: 105000, stock: 2, isDefault: true, isArchived: false },
        ],
      })
      .expect(201);

    hasPendingRevision = false;
    variantLimit = 2;
    const response = await request(app.getHttpServer())
      .post(`/seller/products/${PRODUCT_ID}/revisions`)
      .set('Authorization', auth(SELLER_ID))
      .send({
        variants: [
          { id: VARIANT_ID, name: 'Standart', priceUzs: 100000, stock: 2, isDefault: true, isArchived: false },
          { name: 'Black', priceUzs: 110000, stock: 3, isDefault: false, isArchived: false },
        ],
      })
      .expect(201);

    expect(response.body).toMatchObject({ id: REVISION_ID, status: ProductRevisionStatus.PENDING_REVIEW });
  });
});

describe('ProductVariant operational updates without revision (e2e)', () => {
  const OTHER_SELLER_ID = '00000000-0000-4000-8000-000000000009';
  let app: INestApplication<App>;
  let jwt: JwtService;
  let sellerProfile: SellerProfile;
  let productRecord: Product;
  let variantRecord: ProductVariant;
  let stagedRevision: { id: string; productId: string; snapshot: Record<string, unknown>; status: ProductRevisionStatus } | null;

  const auth = (userId: string) => `Bearer ${jwt.sign({ sub: userId, phone: '+998901234567', sid: TEST_SESSION_ID })}`;

  beforeEach(async () => {
    jwt = new JwtService({ secret: SECRET, signOptions: { expiresIn: '1d' } });
    sellerProfile = Object.assign(new SellerProfile(), {
      id: 'seller-profile-1',
      userId: SELLER_ID,
      approvalStatus: SellerApprovalStatus.APPROVED,
      sellerStatus: SellerAccountStatus.ACTIVE,
      archivedAt: null,
      productLimit: 10,
      productLimitUnlimited: false,
      variantLimit: 10,
      variantLimitUnlimited: false,
    });
    productRecord = Object.assign(new Product(), {
      id: PRODUCT_ID,
      sellerId: sellerProfile.id,
      categoryId: CATEGORY_ID,
      seller: sellerProfile,
      name: 'Camera',
      description: 'Original',
      status: ProductStatus.APPROVED,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    });
    variantRecord = Object.assign(new ProductVariant(), {
      id: VARIANT_ID,
      product: productRecord,
      productId: PRODUCT_ID,
      name: 'Standart',
      sku: 'ESV-1',
      priceUzs: 100000,
      stock: 5,
      sellerWarehouseCode: 'BIN-1',
      manufacturerBarcode: null,
      isDefault: true,
      isArchived: false,
    });
    productRecord.variants = [variantRecord];
    stagedRevision = null;

    const sellerRepo = {
      findOne: vi.fn(async (opts: { where: { user?: { id?: string } } }) => {
        if (opts.where.user?.id === SELLER_ID) return sellerProfile;
        if (opts.where.user?.id === OTHER_SELLER_ID) {
          return Object.assign(new SellerProfile(), sellerProfile, { id: 'seller-profile-2', userId: OTHER_SELLER_ID });
        }
        return null;
      }),
    };
    const productRepo = {
      findOne: vi.fn(async (opts: { where: { id?: string; seller?: { id?: string } } }) =>
        opts.where.id === PRODUCT_ID && opts.where.seller?.id === sellerProfile.id ? productRecord : null,
      ),
      createQueryBuilder: vi.fn(() => {
        const builder = {
          innerJoin: vi.fn().mockReturnThis(),
          leftJoinAndSelect: vi.fn().mockReturnThis(),
          where: vi.fn().mockReturnThis(),
          andWhere: vi.fn().mockReturnThis(),
          getOne: vi.fn(async () => (
            productRecord.status === ProductStatus.APPROVED
              ? Object.assign(new Product(), productRecord, { variants: [Object.assign(new ProductVariant(), variantRecord)] })
              : null
          )),
        };
        return builder;
      }),
    };
    const variantRepo = {
      findOne: vi.fn(async (opts: { where: { id?: string; product?: { id?: string; seller?: { id?: string } } } }) =>
        opts.where.id === VARIANT_ID &&
        opts.where.product?.id === PRODUCT_ID &&
        opts.where.product?.seller?.id === sellerProfile.id
          ? Object.assign(new ProductVariant(), variantRecord)
          : null,
      ),
      update: vi.fn(async (criteria: { id?: string; product?: { id?: string } }, changes: Partial<ProductVariant>) => {
        if (criteria.id === VARIANT_ID && criteria.product?.id === PRODUCT_ID) {
          Object.assign(variantRecord, changes);
          return { affected: 1 };
        }
        return { affected: 0 };
      }),
    };
    const revisionRepo = {
      create: vi.fn((input) => input),
      save: vi.fn(async (input) => {
        stagedRevision = {
          id: REVISION_ID,
          productId: PRODUCT_ID,
          snapshot: input.snapshot as Record<string, unknown>,
          status: ProductRevisionStatus.PENDING_REVIEW,
        };
        return { ...stagedRevision, createdAt: new Date('2026-01-01T00:00:00Z') };
      }),
    };

    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM seller_profiles WHERE user_id')) {
        return params?.[0] === SELLER_ID ? [{
          id: sellerProfile.id,
          approval_status: SellerApprovalStatus.APPROVED,
          seller_status: SellerAccountStatus.ACTIVE,
          archived_at: null,
          variant_limit: sellerProfile.variantLimit,
          variant_limit_unlimited: sellerProfile.variantLimitUnlimited,
        }] : [];
      }
      if (sql.includes('FROM seller_profiles seller')) {
        return [{
          id: sellerProfile.id,
          approval_status: SellerApprovalStatus.APPROVED,
          seller_status: SellerAccountStatus.ACTIVE,
          archived_at: null,
          variant_limit: sellerProfile.variantLimit,
          variant_limit_unlimited: sellerProfile.variantLimitUnlimited,
        }];
      }
      if (sql.includes('FROM products product JOIN seller_profiles')) {
        return params?.[0] === PRODUCT_ID && params?.[1] === SELLER_ID ? [{
          id: productRecord.id,
          name: productRecord.name,
          description: productRecord.description,
          category_id: productRecord.categoryId,
          status: productRecord.status,
        }] : [];
      }
      if (sql.includes('SELECT id FROM product_revisions WHERE product_id')) {
        return stagedRevision?.status === ProductRevisionStatus.PENDING_REVIEW ? [{ id: stagedRevision.id }] : [];
      }
      if (sql.includes('SELECT id, name, sku, price_uzs')) {
        return [{
          id: variantRecord.id,
          name: variantRecord.name,
          sku: variantRecord.sku,
          priceUzs: variantRecord.priceUzs,
          stock: variantRecord.stock,
          sellerWarehouseCode: variantRecord.sellerWarehouseCode,
          manufacturerBarcode: variantRecord.manufacturerBarcode,
          isDefault: variantRecord.isDefault,
          isArchived: variantRecord.isArchived,
        }];
      }
      if (sql.includes('FROM product_attribute_values value')) return [];
      if (sql.includes('SELECT id FROM categories')) return [{ id: CATEGORY_ID }];
      if (sql.includes('FROM product_variants WHERE product_id')) {
        return [{
          id: variantRecord.id,
          sku: variantRecord.sku,
          is_archived: variantRecord.isArchived,
          price_uzs: variantRecord.priceUzs,
          stock: variantRecord.stock,
          seller_warehouse_code: variantRecord.sellerWarehouseCode,
        }];
      }
      if (sql.includes('SELECT id, sku FROM product_variants WHERE sku')) {
        return [{ id: variantRecord.id, sku: variantRecord.sku }];
      }
      if (sql.includes('SELECT product_id FROM product_revisions')) {
        return stagedRevision ? [{ product_id: stagedRevision.productId }] : [];
      }
      if (sql.includes('SELECT id, product_id, snapshot, status FROM product_revisions')) {
        return stagedRevision ? [{
          id: stagedRevision.id,
          product_id: stagedRevision.productId,
          snapshot: stagedRevision.snapshot,
          status: stagedRevision.status,
        }] : [];
      }
      if (sql.includes('SELECT id, seller_id, name, description, category_id, status FROM products') ||
        sql.includes('SELECT id, name, description, category_id, status FROM products')) {
        return [{
          id: productRecord.id,
          seller_id: productRecord.sellerId,
          name: productRecord.name,
          description: productRecord.description,
          category_id: productRecord.categoryId,
          status: productRecord.status,
        }];
      }
      if (sql.startsWith('UPDATE products SET name')) {
        productRecord.name = String(params?.[1]);
        productRecord.description = (params?.[2] as string | null) ?? null;
        return [{ id: productRecord.id }];
      }
      if (sql.startsWith('UPDATE product_variants SET name=')) {
        variantRecord.name = String(params?.[2]);
        variantRecord.manufacturerBarcode = (params?.[3] as string | null) ?? null;
        variantRecord.isDefault = Boolean(params?.[4]);
        variantRecord.isArchived = Boolean(params?.[5]);
        return [{ id: variantRecord.id }];
      }
      if (sql.startsWith('UPDATE product_revisions SET status')) {
        if (stagedRevision) stagedRevision.status = params?.[1] as ProductRevisionStatus;
        return [{ id: REVISION_ID }];
      }
      return [];
    });

    let txTail = Promise.resolve();
    const manager = {
      query,
      getRepository: vi.fn((entity: unknown) => {
        if (entity === SellerProfile) return sellerRepo;
        if (entity === Product) return productRepo;
        if (entity === ProductVariant) return variantRepo;
        return revisionRepo;
      }),
    } as unknown as EntityManager;
    const dataSource = {
      query,
      getRepository: vi.fn((entity: unknown) => (entity === Product ? productRepo : variantRepo)),
      transaction: vi.fn((callback: (em: EntityManager) => Promise<unknown>) => {
        const next = txTail.then(() => callback(manager));
        txTail = next.then(() => undefined, () => undefined);
        return next;
      }),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [ProductsController, ProductsPublicController, ProductRevisionsController, ProductRevisionModerationController],
      providers: [
        JwtAuthGuard,
        createTestCurrentUserLoaderProvider(),
        SellerAccessGuard,
        RolesGuard,
        PermissionsGuard,
        ProductsService,
        { provide: ProductImagesService, useValue: { publicImages: vi.fn(async () => new Map()) } },
        ProductRevisionsService,
        { provide: Reflector, useValue: new Reflector() },
        { provide: JwtService, useValue: jwt },
        {
          provide: RolesService,
          useValue: {
            userHasAnyRole: vi.fn(async (userId: string, roles: string[]) =>
              ([SELLER_ID, OTHER_SELLER_ID].includes(userId) && roles.includes('seller')) ||
              (userId === ADMIN_ID && roles.includes('admin')),
            ),
            userHasPermissions: vi.fn(async (userId: string) => userId === ADMIN_ID),
          },
        },
        {
          provide: SellersService,
          useValue: {
            hasApprovedActiveProfile: vi.fn(async (id: string) => [SELLER_ID, OTHER_SELLER_ID].includes(id)),
          },
        },
        { provide: DataSource, useValue: dataSource },
        {
          provide: ProductAttributeValuesService,
          useValue: {
            list: vi.fn(async () => []),
            save: vi.fn(async () => []),
            validateRequired: vi.fn(async () => undefined),
            normalizeSnapshotValues: vi.fn(async (_em, _catId, values) => values),
          },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  it('updates price, stock, and sellerWarehouseCode on an approved product without revision and keeps approved status', async () => {
    await request(app.getHttpServer())
      .patch(`/seller/products/${PRODUCT_ID}/variants/${VARIANT_ID}/price`)
      .set('Authorization', auth(SELLER_ID))
      .send({ priceUzs: 145000 })
      .expect(200)
      .expect({ id: VARIANT_ID, priceUzs: 145000 });

    await request(app.getHttpServer())
      .patch(`/seller/products/${PRODUCT_ID}/variants/${VARIANT_ID}/stock`)
      .set('Authorization', auth(SELLER_ID))
      .send({ stock: 12 })
      .expect(200)
      .expect({ id: VARIANT_ID, stock: 12 });

    await request(app.getHttpServer())
      .patch(`/seller/products/${PRODUCT_ID}/variants/${VARIANT_ID}/warehouse-code`)
      .set('Authorization', auth(SELLER_ID))
      .send({ sellerWarehouseCode: '  WH-42  ' })
      .expect(200)
      .expect({ id: VARIANT_ID, sellerWarehouseCode: 'WH-42' });

    const publicResponse = await request(app.getHttpServer())
      .get(`/products/${PRODUCT_ID}`)
      .expect(200);
    expect(publicResponse.body.status).toBe('approved');
    expect(publicResponse.body.variants[0]).toMatchObject({ priceUzs: 145000, stock: 12 });
    expect(publicResponse.body.variants[0]).not.toHaveProperty('sellerWarehouseCode');
    expect(stagedRevision).toBeNull();
  });

  it('enforces ownership, input validation, and disallowed product/variant states', async () => {
    await request(app.getHttpServer())
      .patch(`/seller/products/${PRODUCT_ID}/variants/${VARIANT_ID}/price`)
      .set('Authorization', auth(OTHER_SELLER_ID))
      .send({ priceUzs: 150000 })
      .expect(404);

    await request(app.getHttpServer())
      .patch(`/seller/products/${PRODUCT_ID}/variants/${VARIANT_ID}/stock`)
      .set('Authorization', auth(BUYER_ID))
      .send({ stock: 1 })
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/seller/products/${PRODUCT_ID}/variants/${VARIANT_ID}/price`)
      .set('Authorization', auth(SELLER_ID))
      .send({ priceUzs: -1 })
      .expect(400);

    await request(app.getHttpServer())
      .patch(`/seller/products/${PRODUCT_ID}/variants/${VARIANT_ID}`)
      .set('Authorization', auth(SELLER_ID))
      .send({ name: 'Should require revision' })
      .expect(400);

    await request(app.getHttpServer())
      .patch(`/seller/products/${PRODUCT_ID}/variants/${VARIANT_ID}`)
      .set('Authorization', auth(SELLER_ID))
      .send({})
      .expect(400);

    productRecord.status = ProductStatus.SUSPENDED;
    await request(app.getHttpServer())
      .patch(`/seller/products/${PRODUCT_ID}/variants/${VARIANT_ID}`)
      .set('Authorization', auth(SELLER_ID))
      .send({ priceUzs: 200000 })
      .expect(409);

    productRecord.status = ProductStatus.APPROVED;
    variantRecord.isArchived = true;
    await request(app.getHttpServer())
      .patch(`/seller/products/${PRODUCT_ID}/variants/${VARIANT_ID}/stock`)
      .set('Authorization', auth(SELLER_ID))
      .send({ stock: 3 })
      .expect(409);
  });

  it('keeps updated price, stock, and warehouse code when a concurrent revision is approved', async () => {
    await request(app.getHttpServer())
      .post(`/seller/products/${PRODUCT_ID}/revisions`)
      .set('Authorization', auth(SELLER_ID))
      .send({
        name: 'Updated camera',
        variants: [{ id: VARIANT_ID, name: 'Updated Standart', isDefault: true, isArchived: false }],
      })
      .expect(201);

    await Promise.all([
      request(app.getHttpServer())
        .patch(`/seller/products/${PRODUCT_ID}/variants/${VARIANT_ID}`)
        .set('Authorization', auth(SELLER_ID))
        .send({ priceUzs: 199000, stock: 18, sellerWarehouseCode: 'LIVE-BIN' })
        .expect(200),
      request(app.getHttpServer())
        .patch(`/admin/product-revisions/${REVISION_ID}/approve`)
        .set('Authorization', auth(ADMIN_ID))
        .expect(200),
    ]);

    expect(productRecord.name).toBe('Updated camera');
    expect(productRecord.status).toBe(ProductStatus.APPROVED);
    expect(variantRecord.name).toBe('Updated Standart');
    expect(variantRecord.priceUzs).toBe(199000);
    expect(variantRecord.stock).toBe(18);
    expect(variantRecord.sellerWarehouseCode).toBe('LIVE-BIN');
  });
});
