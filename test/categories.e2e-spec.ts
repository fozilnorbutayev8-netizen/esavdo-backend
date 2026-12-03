import { Test } from '@nestjs/testing';
import { type INestApplication } from '@nestjs/common';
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
import { CategoriesController } from '../src/products/categories/categories.controller.js';
import { CategoriesPublicController } from '../src/products/categories/categories-public.controller.js';
import { CategoryAttributesPublicController } from '../src/products/categories/category-attributes-public.controller.js';
import { CategoriesService } from '../src/products/categories/categories.service.js';
import { CategoryLocale } from '../src/products/categories/category-locale.js';
import { CategoryAttributesService } from '../src/products/categories/category-attributes.service.js';

const E2E_SECRET = 'categories-e2e-secret-long-enough-for-testing';
const ADMIN_ID = '00000000-0000-4000-8000-000000000002';
const BUYER_ID = '00000000-0000-4000-8000-000000000003';
const CATEGORY_ID = '00000000-0000-4000-8000-000000000001';

const translations = {
  'uz-Latn': { name: 'Elektronika' },
  'uz-Cyrl': { name: 'Электроника' },
  ru: { name: 'Электроника' },
  en: { name: 'Electronics' },
};

describe('Categories admin API (e2e)', () => {
  let app: INestApplication<App>;
  let jwtService: JwtService;
  let userHasAnyRole: ReturnType<typeof vi.fn>;
  let userHasPermissions: ReturnType<typeof vi.fn>;
  let categories: Array<Record<string, unknown>>;

  const tokenFor = (userId: string): string =>
    jwtService.sign({ sub: userId, phone: '+998901234567', sid: TEST_SESSION_ID });

  beforeEach(async () => {
    categories = [];
    jwtService = new JwtService({
      secret: E2E_SECRET,
      signOptions: { expiresIn: '1d' },
    });
    userHasAnyRole = vi.fn(async (userId: string, roles: string[]) =>
      userId === ADMIN_ID && roles.includes('admin'),
    );
    userHasPermissions = vi.fn(async (userId: string, permissions: string[]) =>
      userId === ADMIN_ID && permissions.includes('categories.manage'),
    );

    const categoriesService = {
      listTree: vi.fn(async (_active?: string, locale?: CategoryLocale) =>
        categories
          .filter((category) => category.isActive !== false)
          .map((category) => {
            const translationsByLocale = category.translations as
              | Record<string, { name: string; description?: string | null }>
              | undefined;
            const selectedLocale = translationsByLocale?.[locale ?? CategoryLocale.UZ_LATN]
              ? (locale ?? CategoryLocale.UZ_LATN)
              : CategoryLocale.UZ_LATN;
            const selected = translationsByLocale?.[selectedLocale];
            return { ...category, translations: selected ? [{ locale: selectedLocale, ...selected }] : [] };
          }),
      ),
      listPublicTree: vi.fn(async (locale?: CategoryLocale) =>
        categories
          .filter((category) => category.isActive !== false)
          .map((category) => {
            const translationsByLocale = category.translations as
              | Record<string, { name: string; description?: string | null }>
              | undefined;
            const selectedLocale = translationsByLocale?.[locale ?? CategoryLocale.UZ_LATN]
              ? (locale ?? CategoryLocale.UZ_LATN)
              : CategoryLocale.UZ_LATN;
            const selected = translationsByLocale?.[selectedLocale];
            return {
              ...category,
              translations: selected
                ? [{ locale: selectedLocale, ...selected }]
                : [],
            };
          }),
      ),
      getPublicById: vi.fn(async (id: string, locale?: CategoryLocale) => {
        const category = categories.find((item) => item.id === id);
        if (!category || category.isActive === false) return undefined;
        const translationsByLocale = category.translations as
          | Record<string, { name: string; description?: string | null }>
          | undefined;
        const selectedLocale = translationsByLocale?.[locale ?? CategoryLocale.UZ_LATN]
          ? (locale ?? CategoryLocale.UZ_LATN)
          : CategoryLocale.UZ_LATN;
        const selected = translationsByLocale?.[selectedLocale];
        return {
          ...category,
          translations: selected
            ? [{ locale: selectedLocale, ...selected }]
            : [],
        };
      }),
      getById: vi.fn(async (id: string) => categories.find((item) => item.id === id)),
      createCategory: vi.fn(async (input: Record<string, unknown>) => {
        const category = {
          id: CATEGORY_ID,
          parentId: input.parentId ?? null,
          sortOrder: input.sortOrder ?? 0,
          isActive: true,
          translations: input.translations,
          children: [],
        };
        categories.push(category);
        return category;
      }),
      updateCategory: vi.fn(),
      listPublicEffective: vi.fn(async (_categoryId: string, _locale?: CategoryLocale) => [
        { attributeDefinitionId: 'attribute-id', key: 'color' },
      ]),
      listEffective: vi.fn(async () => [{ attributeDefinitionId: 'attribute-id', key: 'color' }]),
      create: vi.fn(async (_categoryId: string, input: Record<string, unknown>) => input),
      update: vi.fn(async (_categoryId: string, _attributeId: string, input: Record<string, unknown>) => input),
      remove: vi.fn(async () => ({ success: true })),
      archiveCategory: vi.fn(async (id: string) => {
        const category = categories.find((item) => item.id === id);
        if (category) category.isActive = false;
      }),
      reactivateCategory: vi.fn(async (id: string) => {
        const category = categories.find((item) => item.id === id);
        if (category) category.isActive = true;
      }),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [CategoriesController, CategoriesPublicController, CategoryAttributesPublicController],
      providers: [
        JwtAuthGuard,
        createTestCurrentUserLoaderProvider(),
        RolesGuard,
        PermissionsGuard,
        { provide: Reflector, useValue: new Reflector() },
        { provide: JwtService, useValue: jwtService },
        { provide: RolesService, useValue: { userHasAnyRole, userHasPermissions } },
        { provide: CategoriesService, useValue: categoriesService },
        { provide: CategoryAttributesService, useValue: categoriesService },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  it('rejects unauthenticated requests and users without the admin role', async () => {
    await request(app.getHttpServer()).get('/admin/categories').expect(401);
    await request(app.getHttpServer())
      .get('/admin/categories')
      .set('Authorization', `Bearer ${tokenFor(BUYER_ID)}`)
      .expect(403);
  });

  it('rejects an admin without categories.manage permission', async () => {
    userHasPermissions.mockResolvedValue(false);

    await request(app.getHttpServer())
      .get('/admin/categories')
      .set('Authorization', `Bearer ${tokenFor(ADMIN_ID)}`)
      .expect(403);
    expect(userHasPermissions).toHaveBeenCalledWith(ADMIN_ID, [
      'categories.manage',
    ]);
  });

  it('allows an authorized admin to create, list, archive, and reactivate a category', async () => {
    const authorization = `Bearer ${tokenFor(ADMIN_ID)}`;

    const created = await request(app.getHttpServer())
      .post('/admin/categories')
      .set('Authorization', authorization)
      .send({ translations })
      .expect(201);

    expect(created.body).toMatchObject({
      id: CATEGORY_ID,
      isActive: true,
      translations,
    });

    const listed = await request(app.getHttpServer())
      .get('/admin/categories')
      .set('Authorization', authorization)
      .expect(200);
    expect(listed.body).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: CATEGORY_ID })]),
    );

    await request(app.getHttpServer())
      .patch(`/admin/categories/${CATEGORY_ID}/archive`)
      .set('Authorization', authorization)
      .expect(200)
      .expect({ success: true });

    await request(app.getHttpServer())
      .get('/admin/categories')
      .set('Authorization', authorization)
      .expect(200)
      .expect([]);

    await request(app.getHttpServer())
      .patch(`/admin/categories/${CATEGORY_ID}/reactivate`)
      .set('Authorization', authorization)
      .expect(200)
      .expect({ success: true });

    const reactivated = await request(app.getHttpServer())
      .get('/admin/categories')
      .set('Authorization', authorization)
      .expect(200);
    expect(reactivated.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: CATEGORY_ID, isActive: true }),
      ]),
    );
  });

  it('negotiates public category translations and returns 400 or 406', async () => {
    const authorization = `Bearer ${tokenFor(ADMIN_ID)}`;

    await request(app.getHttpServer())
      .post('/admin/categories')
      .set('Authorization', authorization)
      .send({ translations })
      .expect(201);

    const russian = await request(app.getHttpServer())
      .get('/categories')
      .set('Accept-Language', 'ru, en;q=0.8')
      .expect(200);
    expect(russian.body[0].translations).toEqual([
      expect.objectContaining({ locale: 'ru', name: 'Электроника' }),
    ]);

    const fallbackTranslations = categories[0].translations as
      | Record<string, { name: string; description?: string | null }>
      | undefined;
    if (fallbackTranslations) delete fallbackTranslations.en;

    const fallback = await request(app.getHttpServer())
      .get(`/categories/${CATEGORY_ID}`)
      .set('Accept-Language', 'en')
      .expect(200);
    expect(fallback.body.translations).toEqual([
      expect.objectContaining({ locale: 'uz-Latn', name: 'Elektronika' }),
    ]);

    await request(app.getHttpServer())
      .get('/categories')
      .set('Accept-Language', 'en;q=abc')
      .expect(400);

    await request(app.getHttpServer())
      .get('/categories')
      .set('Accept-Language', 'fr-FR')
      .expect(406);

    await request(app.getHttpServer())
      .get('/categories')
      .expect(200);
  });

  it('manages category attribute overrides and returns effective public attributes', async () => {
    const authorization = `Bearer ${tokenFor(ADMIN_ID)}`;
    await request(app.getHttpServer())
      .post(`/admin/categories/${CATEGORY_ID}/attributes`)
      .set('Authorization', authorization)
      .send({ attributeDefinitionId: '00000000-0000-4000-8000-000000000004', isRequired: true })
      .expect(201)
      .expect({ attributeDefinitionId: '00000000-0000-4000-8000-000000000004', isRequired: true });

    await request(app.getHttpServer())
      .patch(`/admin/categories/${CATEGORY_ID}/attributes/00000000-0000-4000-8000-000000000004`)
      .set('Authorization', authorization)
      .send({ isRequired: null, isHidden: false })
      .expect(200);

    const publicAttributes = await request(app.getHttpServer())
      .get(`/categories/${CATEGORY_ID}/attributes`)
      .set('Accept-Language', 'en')
      .expect(200);
    expect(publicAttributes.body).toEqual([expect.objectContaining({ key: 'color' })]);
  });
});
