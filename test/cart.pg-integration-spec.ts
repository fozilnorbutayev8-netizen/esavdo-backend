import { randomInt, randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { DataSource } from 'typeorm';
import { CartController } from '../src/modules/cart/cart.controller.js';
import { CartService } from '../src/modules/cart/cart.service.js';
import { CurrentUserLoader } from '../src/modules/auth/current-user-loader.service.js';
import { JwtAuthGuard } from '../src/modules/auth/jwt-auth.guard.js';
import { RolesGuard } from '../src/modules/roles/roles.guard.js';
import { RolesService } from '../src/modules/roles/roles.service.js';
import { CreateCarts1796230000000 } from '../src/database/migrations/1796230000000-CreateCarts.js';
import {
  assertCartTestDatabaseTarget,
  assertSafeCartTestDataSourceOptions,
  CART_TEST_DATABASE_TARGET,
  initializeCartTestDatabase,
} from './cart-test-data-source.js';

const JWT_SECRET = 'cart-postgres-test-signing-secret-long-enough';
const TEST_SID = '99999999-9999-4999-8999-999999999999';

interface CatalogFixture {
  userId: string;
  sellerId: string;
  categoryId: string;
  productId: string;
  variantId: string;
}

describe('Cart PostgreSQL integration', () => {
  let dataSource: DataSource;
  let app: INestApplication<App>;
  let jwt: JwtService;

  beforeAll(async () => {
    dataSource = await initializeCartTestDatabase();
    jwt = new JwtService({ secret: JWT_SECRET, signOptions: { expiresIn: '1d' } });
    const moduleRef = await Test.createTestingModule({
      controllers: [CartController],
      providers: [
        CartService,
        { provide: DataSource, useValue: dataSource },
        JwtAuthGuard,
        { provide: CurrentUserLoader, useValue: {
          loadActiveSessionUser: vi.fn(async (sub: string, sid: string) => ({ sub, sid, phone: '+998901234567' })),
        } },
        RolesGuard,
        { provide: Reflector, useValue: new Reflector() },
        { provide: JwtService, useValue: jwt },
        { provide: RolesService, useValue: { userHasAnyRole: vi.fn(async (_userId: string, roles: string[]) => roles.includes('buyer')) } },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  function auth(userId: string) {
    return { Authorization: `Bearer ${jwt.sign({ sub: userId, sid: TEST_SID })}` };
  }

  async function createCatalogFixture(options: { stock?: number; inactiveParent?: boolean } = {}): Promise<CatalogFixture> {
    const userId = randomUUID();
    const sellerId = randomUUID();
    const categoryId = randomUUID();
    const productId = randomUUID();
    const variantId = randomUUID();
    const phone = `+99890${String(randomInt(1_000_000, 9_999_999))}`;
    await dataSource.query(
      'INSERT INTO "users" ("id", "phone", "isActive") VALUES ($1, $2, true)',
      [userId, phone],
    );
    await dataSource.query(
      `INSERT INTO "seller_profiles" ("id", "user_id", "business_name", "approval_status", "seller_status")
       VALUES ($1, $2, 'Cart Test Seller', 'approved', 'active')`,
      [sellerId, userId],
    );
    let parentId: string | null = null;
    if (options.inactiveParent) {
      parentId = randomUUID();
      await dataSource.query(
        'INSERT INTO "categories" ("id", "is_active") VALUES ($1, false)',
        [parentId],
      );
    }
    await dataSource.query(
      'INSERT INTO "categories" ("id", "parent_id", "is_active") VALUES ($1, $2, true)',
      [categoryId, parentId],
    );
    await dataSource.query(
      `INSERT INTO "products" ("id", "seller_id", "category_id", "name", "status")
       VALUES ($1, $2, $3, 'Cart Test Product', 'approved')`,
      [productId, sellerId, categoryId],
    );
    await createVariant(productId, variantId, options.stock ?? 10);
    return { userId, sellerId, categoryId, productId, variantId };
  }

  async function createVariant(productId: string, variantId = randomUUID(), stock = 10): Promise<string> {
    await dataSource.query(
      `INSERT INTO "product_variants" ("id", "product_id", "name", "sku", "price_uzs", "stock")
       VALUES ($1, $2, 'Test Variant', $3, 1750, $4)`,
      [variantId, productId, `C-${randomUUID()}`, stock],
    );
    return variantId;
  }

  async function cartRows(userId: string) {
    return await dataSource.query(
      `SELECT ci."variant_id", ci."quantity"
       FROM "cart_items" ci JOIN "carts" cart ON cart."id" = ci."cart_id"
       WHERE cart."user_id" = $1 ORDER BY ci."variant_id"`,
      [userId],
    ) as Array<{ variant_id: string; quantity: number }>;
  }

  it('fails closed for non-allowlisted targets and alternate connection settings', () => {
    expect(() => assertCartTestDatabaseTarget({ ...CART_TEST_DATABASE_TARGET, database: 'production' })).toThrow(/outside the dedicated test allowlist/);
    expect(() => assertCartTestDatabaseTarget({ ...CART_TEST_DATABASE_TARGET, port: 5432 })).toThrow(/outside the dedicated test allowlist/);
    expect(() => assertSafeCartTestDataSourceOptions({ ...CART_TEST_DATABASE_TARGET, entities: [], url: 'postgres://elsewhere/db' } as never)).toThrow(/alternate or unsafe connection options/);
    expect(() => assertSafeCartTestDataSourceOptions({ ...CART_TEST_DATABASE_TARGET, entities: [], extra: { connectionString: 'postgres://elsewhere/db' } } as never)).toThrow(/alternate or unsafe connection options/);
  });

  it('applies migration once, re-runs as a no-op, and down/up affects only Cart tables', async () => {
    const firstRun = await dataSource.runMigrations({ transaction: 'all' });
    expect(firstRun).toEqual([]);
    await expect(dataSource.query(`SELECT to_regclass('public.carts') AS table_name`)).resolves.toEqual([{ table_name: 'carts' }]);

    await dataSource.undoLastMigration({ transaction: 'all' });
    const tables = await dataSource.query(`
      SELECT to_regclass('public.carts') AS carts,
        to_regclass('public.cart_items') AS cart_items,
        to_regclass('public.users') AS users,
        to_regclass('public.product_variants') AS product_variants
    `) as Array<Record<string, string | null>>;
    expect(tables[0]).toEqual({ carts: null, cart_items: null, users: 'users', product_variants: 'product_variants' });

    const rerun = await dataSource.runMigrations({ transaction: 'all' });
    expect(rerun.map((migration) => migration.name)).toEqual([CreateCarts1796230000000.name]);
  });

  it('enforces ownership FK, unique cart, item FK/unique constraints, and quantity range', async () => {
    const fixture = await createCatalogFixture();
    const cartId = randomUUID();
    await expect(dataSource.query(
      'INSERT INTO "carts" ("id", "user_id") VALUES ($1, $2)',
      [cartId, randomUUID()],
    )).rejects.toMatchObject({ code: '23503' });

    await dataSource.query('INSERT INTO "carts" ("id", "user_id") VALUES ($1, $2)', [cartId, fixture.userId]);
    await expect(dataSource.query('INSERT INTO "carts" ("user_id") VALUES ($1)', [fixture.userId]))
      .rejects.toMatchObject({ code: '23505' });
    await expect(dataSource.query(
      'INSERT INTO "cart_items" ("cart_id", "variant_id", "quantity") VALUES ($1, $2, 1)',
      [cartId, randomUUID()],
    )).rejects.toMatchObject({ code: '23503' });
    for (const quantity of [0, 100]) {
      await expect(dataSource.query(
        'INSERT INTO "cart_items" ("cart_id", "variant_id", "quantity") VALUES ($1, $2, $3)',
        [cartId, fixture.variantId, quantity],
      )).rejects.toMatchObject({ code: '23514' });
    }
    await dataSource.query(
      'INSERT INTO "cart_items" ("cart_id", "variant_id", "quantity") VALUES ($1, $2, 1)',
      [cartId, fixture.variantId],
    );
    await expect(dataSource.query(
      'INSERT INTO "cart_items" ("cart_id", "variant_id", "quantity") VALUES ($1, $2, 2)',
      [cartId, fixture.variantId],
    )).rejects.toMatchObject({ code: '23505' });

    await dataSource.query('DELETE FROM "carts" WHERE "id" = $1', [cartId]);
    const cascaded = await dataSource.query('SELECT count(*)::integer AS count FROM "cart_items" WHERE "cart_id" = $1', [cartId]) as Array<{ count: number }>;
    expect(cascaded[0].count).toBe(0);
  });

  it('restricts variant identity update/delete while referenced by an item and cart delete cascades', async () => {
    const fixture = await createCatalogFixture();
    const cartId = randomUUID();
    await dataSource.query('INSERT INTO "carts" ("id", "user_id") VALUES ($1, $2)', [cartId, fixture.userId]);
    await dataSource.query('INSERT INTO "cart_items" ("cart_id", "variant_id", "quantity") VALUES ($1, $2, 1)', [cartId, fixture.variantId]);

    await expect(dataSource.query('UPDATE "product_variants" SET "id" = $2 WHERE "id" = $1', [fixture.variantId, randomUUID()]))
      .rejects.toMatchObject({ code: '23503' });
    await dataSource.query('ALTER TABLE "product_variants" DISABLE TRIGGER "TRG_product_variants_identity_immutable"');
    try {
      await expect(dataSource.query('DELETE FROM "product_variants" WHERE "id" = $1', [fixture.variantId]))
        .rejects.toMatchObject({ code: '23503' });
    } finally {
      await dataSource.query('ALTER TABLE "product_variants" ENABLE TRIGGER "TRG_product_variants_identity_immutable"');
    }

    await dataSource.query('DELETE FROM "carts" WHERE "id" = $1', [cartId]);
    const count = await dataSource.query('SELECT count(*)::integer AS count FROM "cart_items" WHERE "cart_id" = $1', [cartId]) as Array<{ count: number }>;
    expect(count[0].count).toBe(0);
  });

  it('serializes simultaneous POSTs for one user and merges the same variant quantity without lost updates', async () => {
    const fixture = await createCatalogFixture({ stock: 20 });
    const token = auth(fixture.userId);
    const responses = await Promise.all([
      request(app.getHttpServer()).post('/cart/items').set(token).send({ variantId: fixture.variantId, quantity: 2 }),
      request(app.getHttpServer()).post('/cart/items').set(token).send({ variantId: fixture.variantId, quantity: 3 }),
    ]);
    expect(responses.map((response) => response.status).sort((left, right) => left - right)).toEqual([201, 201]);
    const rows = await cartRows(fixture.userId);
    expect(rows).toHaveLength(1);
    expect(rows[0].quantity).toBe(5);
  });

  it('keeps parallel update/delete within constraints and gives deterministic final state', async () => {
    const fixture = await createCatalogFixture({ stock: 10 });
    await request(app.getHttpServer()).post('/cart/items').set(auth(fixture.userId)).send({ variantId: fixture.variantId, quantity: 2 }).expect(201);
    const outcomes = await Promise.allSettled([
      request(app.getHttpServer()).patch(`/cart/items/${fixture.variantId}`).set(auth(fixture.userId)).send({ quantity: 4 }),
      request(app.getHttpServer()).delete(`/cart/items/${fixture.variantId}`).set(auth(fixture.userId)),
    ]);
    expect(outcomes.every((result) => result.status === 'fulfilled')).toBe(true);
    const rows = await cartRows(fixture.userId);
    expect(rows.length).toBeLessThanOrEqual(1);
    expect(rows.every((row) => row.quantity >= 1 && row.quantity <= 99)).toBe(true);
  });

  it('rejects newly insufficient stock and reports products under inactive category ancestors as unavailable', async () => {
    const fixture = await createCatalogFixture({ stock: 5, inactiveParent: true });
    await request(app.getHttpServer()).post('/cart/items').set(auth(fixture.userId))
      .send({ variantId: fixture.variantId, quantity: 1 }).expect(409);

    const activeFixture = await createCatalogFixture({ stock: 5 });
    await request(app.getHttpServer()).post('/cart/items').set(auth(activeFixture.userId))
      .send({ variantId: activeFixture.variantId, quantity: 3 }).expect(201);
    await dataSource.query('UPDATE "product_variants" SET "stock" = 2 WHERE "id" = $1', [activeFixture.variantId]);
    await request(app.getHttpServer()).post('/cart/items').set(auth(activeFixture.userId))
      .send({ variantId: activeFixture.variantId, quantity: 1 }).expect(409);
    await request(app.getHttpServer()).patch(`/cart/items/${activeFixture.variantId}`).set(auth(activeFixture.userId))
      .send({ quantity: 3 }).expect(409);
    const list = await request(app.getHttpServer()).get('/cart').set(auth(activeFixture.userId)).expect(200);
    expect(list.body.items[0]).toMatchObject({ available: false, unavailableReason: 'insufficient_stock' });
  });

  it('parallelizes locks across different product variants without deadlocks', async () => {
    const fixture = await createCatalogFixture({ stock: 10 });
    const secondProductId = randomUUID();
    const secondVariantId = randomUUID();
    await dataSource.query(
      `INSERT INTO "products" ("id", "seller_id", "category_id", "name", "status")
       VALUES ($1, $2, $3, 'Second Cart Product', 'approved')`,
      [secondProductId, fixture.sellerId, fixture.categoryId],
    );
    await createVariant(secondProductId, secondVariantId, 10);

    const readDatabaseDeadlocks = async (): Promise<number> => {
      await dataSource.query('SELECT pg_stat_clear_snapshot()');
      const rows = await dataSource.query(
        'SELECT deadlocks FROM pg_stat_database WHERE datname = current_database()',
      ) as Array<{ deadlocks: number | string }>;
      if (!rows[0]) throw new Error('PostgreSQL database deadlock statistics are unavailable');
      return Number(rows[0].deadlocks);
    };
    const deadlocksBefore = await readDatabaseDeadlocks();

    const results = await Promise.all([
      request(app.getHttpServer()).post('/cart/items').set(auth(fixture.userId)).send({ variantId: fixture.variantId, quantity: 1 }),
      request(app.getHttpServer()).post('/cart/items').set(auth(fixture.userId)).send({ variantId: secondVariantId, quantity: 1 }),
    ]);
    expect(results.map((result) => result.status)).toEqual([201, 201]);
    expect(await cartRows(fixture.userId)).toHaveLength(2);
    const deadlocksAfter = await readDatabaseDeadlocks();
    expect(deadlocksAfter - deadlocksBefore).toBe(0);
  });
});
