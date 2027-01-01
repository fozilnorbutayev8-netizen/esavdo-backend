import { randomInt, randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { ConflictException, NotFoundException, ValidationPipe, type INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { DataSource } from 'typeorm';
import { CartController } from '../src/modules/cart/cart.controller.js';
import { CartService } from '../src/modules/cart/cart.service.js';
import { InventoryService } from '../src/modules/inventory/inventory.service.js';
import { Product } from '../src/products/product.entity.js';
import { ProductVariant } from '../src/products/product-variant.entity.js';
import { ListProductsQueryDto } from '../src/products/dto/list-products-query.dto.js';
import { ProductsService } from '../src/products/products.service.js';
import { CategoryAttributesService } from '../src/products/categories/category-attributes.service.js';
import { ProductAttributeValuesService } from '../src/products/product-attribute-values.service.js';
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

  async function createWarehouse(sellerId: string, name = 'Cart PG Warehouse'): Promise<string> {
    const id = randomUUID();
    await dataSource.query(`INSERT INTO "warehouses" ("id","seller_id","name","address","latitude","longitude")
      VALUES ($1,$2,$3,'Integration test address',41.3111,69.2797)`, [id, sellerId, name]);
    return id;
  }

  async function cartRows(userId: string) {
    return await dataSource.query(
      `SELECT ci."variant_id", ci."quantity"
       FROM "cart_items" ci JOIN "carts" cart ON cart."id" = ci."cart_id"
       WHERE cart."user_id" = $1 ORDER BY ci."variant_id"`,
      [userId],
    ) as Array<{ variant_id: string; quantity: number }>;
  }

  async function deadlockCount(): Promise<number> {
    await dataSource.query('SELECT pg_stat_clear_snapshot()');
    const rows = await dataSource.query(`SELECT deadlocks FROM pg_stat_database WHERE datname=current_database()`) as Array<{ deadlocks: string | number }>;
    return Number(rows[0]?.deadlocks ?? 0);
  }

  function productsService() {
    return new ProductsService(dataSource, new ProductAttributeValuesService(dataSource, new CategoryAttributesService(dataSource)));
  }

  it('applies migrations once and rolls back Cart in an isolated schema', async () => {
    const firstRun = await dataSource.runMigrations({ transaction: 'all' });
    expect(firstRun).toEqual([]);
    await expect(dataSource.query(`SELECT to_regclass('public.carts') AS table_name`)).resolves.toEqual([{ table_name: 'carts' }]);

    expect(dataSource.migrations.map((migration) => migration.name ?? migration.constructor.name).slice(-9)).toEqual([
      CreateCarts1796230000000.name,
      'CreateWarehousesAndInventory1796240000000',
      'AddCheckoutScopedTargets1796250000000',
      'CreateCheckoutQuoteEvidence1796260000000',
      'CreateCheckoutClaimsAndParentOrders1796270000000',
      'CreateSellerOrdersAndOrderItems1796280000000',
      'CreateInventoryReservations1796290000000',
      'CreatePaymentAndOutboxFoundation1796300000000',
      'AddCheckoutQuotePolicySnapshot1796310000000',
    ]);
    // Other suites may already have populated the shared public schema.
    const runner=dataSource.createQueryRunner();
    const schema='cart_migration_' + randomUUID().replaceAll('-','');
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query('CREATE SCHEMA "' + schema + '"');
      await runner.query('SET LOCAL search_path TO "' + schema + '", public');
      await runner.query('CREATE TABLE users (id uuid PRIMARY KEY)');
      await runner.query('CREATE TABLE product_variants (id uuid PRIMARY KEY)');
      const migration=new CreateCarts1796230000000();
      await migration.up(runner);
      await migration.down(runner);
      const [tables]=await runner.query(`SELECT to_regclass($1) AS carts,to_regclass($2) AS cart_items,
        to_regclass($3) IS NOT NULL AS users,to_regclass($4) IS NOT NULL AS product_variants`,
      [schema + '.carts',schema + '.cart_items',schema + '.users',schema + '.product_variants']) as Array<Record<string,unknown>>;
      expect(tables).toEqual({ carts: null, cart_items: null, users: true, product_variants: true });
      await migration.up(runner);
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
    }
  });

  it('keeps Cart updates ordered against Product and Variant updates', async () => {
    const fixture = await createCatalogFixture({ stock: 30 });
    const carts = new CartService(dataSource);
    const products = productsService();
    await carts.addItem(fixture.userId, fixture.variantId, 1);
    const before = await deadlockCount();
    await Promise.all([
      products.updateVariantPrice(fixture.userId, fixture.productId, fixture.variantId, { priceUzs: 2500 }),
      carts.updateItem(fixture.userId, fixture.variantId, 2),
    ]);
    expect(await deadlockCount()).toBe(before);
    expect(await cartRows(fixture.userId)).toEqual([{ variant_id: fixture.variantId, quantity: 2 }]);
    const rows = await dataSource.query('SELECT price_uzs FROM product_variants WHERE id=$1', [fixture.variantId]) as Array<{ price_uzs: number }>;
    expect(Number(rows[0].price_uzs)).toBe(2500);
  });

  it('keeps Product creation ordered against Cart operations', async () => {
    const fixture = await createCatalogFixture({ stock: 30 });
    await dataSource.query('UPDATE seller_profiles SET product_limit=10, product_limit_unlimited=false WHERE id=$1', [fixture.sellerId]);
    const carts = new CartService(dataSource);
    const before = await deadlockCount();
    const [created] = await Promise.all([
      productsService().createProduct(fixture.userId, { categoryId: fixture.categoryId, name: 'Concurrent product', priceUzs: 1200, stock: 4 }),
      carts.addItem(fixture.userId, fixture.variantId, 1),
    ]);
    expect(created.id).toBeTruthy();
    expect(await deadlockCount()).toBe(before);
    expect(await cartRows(fixture.userId)).toHaveLength(1);
  });

  it('keeps inventory adjustment ordered against Product update and preserves ledger balance', async () => {
    const fixture = await createCatalogFixture();
    const warehouseId = await createWarehouse(fixture.sellerId);
    await dataSource.query(`UPDATE product_variants SET inventory_source='warehouse' WHERE id=$1`, [fixture.variantId]);
    const inventory = new InventoryService(dataSource);
    await inventory.adjustInventory(fixture.userId, warehouseId, { variantId: fixture.variantId, quantityDelta: 10, reason: 'opening stock', idempotencyKey: `opening-${randomUUID()}` });
    const before = await deadlockCount();
    await Promise.all([
      inventory.adjustInventory(fixture.userId, warehouseId, { variantId: fixture.variantId, quantityDelta: 2, reason: 'parallel adjustment', idempotencyKey: `adjust-${randomUUID()}` }),
      productsService().updateVariantPrice(fixture.userId, fixture.productId, fixture.variantId, { priceUzs: 3100 }),
    ]);
    expect(await deadlockCount()).toBe(before);
    const balances = await dataSource.query(`SELECT wi.on_hand_quantity,COALESCE(sum(m.quantity_delta),0) AS ledger FROM warehouse_inventories wi JOIN inventory_movements m USING (warehouse_id,variant_id) WHERE wi.warehouse_id=$1 AND wi.variant_id=$2 GROUP BY wi.on_hand_quantity`, [warehouseId, fixture.variantId]) as Array<{ on_hand_quantity: number; ledger: number }>;
    expect(Number(balances[0].on_hand_quantity)).toBe(12);
    expect(Number(balances[0].ledger)).toBe(12);
  });

  it('keeps inventory transfer atomic against a concurrent adjustment', async () => {
    const fixture = await createCatalogFixture();
    const source = await createWarehouse(fixture.sellerId, 'Transfer source');
    const destination = await createWarehouse(fixture.sellerId, 'Transfer destination');
    await dataSource.query(`UPDATE product_variants SET inventory_source='warehouse' WHERE id=$1`, [fixture.variantId]);
    const inventory = new InventoryService(dataSource);
    await inventory.adjustInventory(fixture.userId, source, { variantId: fixture.variantId, quantityDelta: 10, reason: 'opening stock', idempotencyKey: `opening-${randomUUID()}` });
    const before = await deadlockCount();
    await Promise.all([
      inventory.transferInventory(fixture.userId, source, { destinationWarehouseId: destination, variantId: fixture.variantId, quantity: 4, reason: 'parallel transfer', idempotencyKey: `transfer-${randomUUID()}` }),
      inventory.adjustInventory(fixture.userId, source, { variantId: fixture.variantId, quantityDelta: 2, reason: 'parallel adjustment', idempotencyKey: `adjust-${randomUUID()}` }),
    ]);
    expect(await deadlockCount()).toBe(before);
    const rows = await dataSource.query(`SELECT wi.on_hand_quantity,COALESCE(sum(m.quantity_delta),0) AS ledger FROM warehouse_inventories wi JOIN inventory_movements m USING (warehouse_id,variant_id) WHERE wi.variant_id=$1 GROUP BY wi.warehouse_id,wi.on_hand_quantity ORDER BY wi.warehouse_id`, [fixture.variantId]) as Array<{ on_hand_quantity: number; ledger: number }>;
    expect(rows.map((row) => Number(row.on_hand_quantity)).sort((a, b) => a - b)).toEqual([4, 8]);
    expect(rows.every((row) => Number(row.on_hand_quantity) === Number(row.ledger))).toBe(true);
  });

  it('serializes Category attribute configuration with Product attribute writes', async () => {
    const fixture = await createCatalogFixture();
    await dataSource.query(`UPDATE products SET status='draft' WHERE id=$1`, [fixture.productId]);
    const definitionId = randomUUID();
    await dataSource.query(`INSERT INTO attribute_definitions (id,key,type) VALUES ($1,$2,'text')`, [definitionId, `lock_${randomUUID().replaceAll('-', '')}`]);
    await dataSource.query(`INSERT INTO category_attributes (category_id,attribute_definition_id,is_required) VALUES ($1,$2,false)`, [fixture.categoryId, definitionId]);
    const attrs = new CategoryAttributesService(dataSource);
    const productAttrs = new ProductAttributeValuesService(dataSource, attrs);
    const before = await deadlockCount();
    await Promise.all([
      attrs.update(fixture.categoryId, definitionId, { isRequired: true }),
      productAttrs.save(fixture.userId, fixture.productId, [{ attributeDefinitionId: definitionId, value: 'locked' }]),
    ]);
    expect(await deadlockCount()).toBe(before);
    const values = await dataSource.query(`SELECT text_value FROM product_attribute_values WHERE product_id=$1 AND attribute_definition_id=$2`, [fixture.productId, definitionId]) as Array<{ text_value: string }>;
    expect(values).toEqual([{ text_value: 'locked' }]);
  });

  it('fails closed for non-allowlisted targets and alternate connection settings', () => {
    expect(() => assertCartTestDatabaseTarget({ ...CART_TEST_DATABASE_TARGET, database: 'production' })).toThrow(/outside the dedicated test allowlist/);
    expect(() => assertCartTestDatabaseTarget({ ...CART_TEST_DATABASE_TARGET, port: 5432 })).toThrow(/outside the dedicated test allowlist/);
    expect(() => assertSafeCartTestDataSourceOptions({ ...CART_TEST_DATABASE_TARGET, entities: [], url: 'postgres://elsewhere/db' } as never)).toThrow(/alternate or unsafe connection options/);
    expect(() => assertSafeCartTestDataSourceOptions({ ...CART_TEST_DATABASE_TARGET, entities: [], extra: { connectionString: 'postgres://elsewhere/db' } } as never)).toThrow(/alternate or unsafe connection options/);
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

  it('enforces warehouse inventory constraints and append-only ledger triggers', async () => {
    const fixture = await createCatalogFixture();
    const warehouseId = await createWarehouse(fixture.sellerId);
    await expect(dataSource.query('INSERT INTO "warehouse_inventories" ("warehouse_id","variant_id","on_hand_quantity") VALUES ($1,$2,-1)', [warehouseId, fixture.variantId]))
      .rejects.toMatchObject({ code: '23514' });
    await dataSource.query('INSERT INTO "warehouse_inventories" ("warehouse_id","variant_id","on_hand_quantity") VALUES ($1,$2,2)', [warehouseId, fixture.variantId]);
    await expect(dataSource.query('INSERT INTO "warehouse_inventories" ("warehouse_id","variant_id") VALUES ($1,$2)', [warehouseId, fixture.variantId]))
      .rejects.toMatchObject({ code: '23505' });
    await expect(dataSource.query('INSERT INTO "warehouse_inventories" ("warehouse_id","variant_id") VALUES ($1,$2)', [randomUUID(), fixture.variantId]))
      .rejects.toMatchObject({ code: '23503' });
    await expect(dataSource.query('INSERT INTO "warehouse_inventories" ("warehouse_id","variant_id") VALUES ($1,$2)', [warehouseId, randomUUID()]))
      .rejects.toMatchObject({ code: '23503' });
    await expect(dataSource.query('DELETE FROM "warehouses" WHERE "id"=$1', [warehouseId])).rejects.toMatchObject({ code: '23503' });
    await expect(dataSource.query('DELETE FROM "product_variants" WHERE "id"=$1', [fixture.variantId]))
      .rejects.toMatchObject({ code: 'P0001' });
    await dataSource.query(`INSERT INTO "inventory_movements" ("warehouse_id","variant_id","movement_type","quantity_delta","quantity_before","quantity_after")
      VALUES ($1,$2,'receipt',1,0,1)`, [warehouseId, fixture.variantId]);
    await expect(dataSource.query(`INSERT INTO "inventory_movements" ("warehouse_id","variant_id","movement_type","quantity_delta","quantity_before","quantity_after")
      VALUES ($1,$2,'receipt',2,0,1)`, [warehouseId, fixture.variantId])).rejects.toMatchObject({ code: '23514' });
    await expect(dataSource.query('UPDATE "inventory_movements" SET "reason"=\'tamper\' WHERE "warehouse_id"=$1', [warehouseId]))
      .rejects.toThrow(/append-only/);
    await expect(dataSource.query('DELETE FROM "inventory_movements" WHERE "warehouse_id"=$1', [warehouseId]))
      .rejects.toThrow(/append-only/);
    await expect(dataSource.query('TRUNCATE "inventory_movements"')).rejects.toThrow(/append-only/);
  });

  it('serializes parallel adjustments and rolls back an adjustment that would make stock negative', async () => {
    const fixture = await createCatalogFixture();
    await dataSource.query('UPDATE "product_variants" SET "inventory_source"=\'warehouse\' WHERE "id"=$1', [fixture.variantId]);
    const warehouseId = await createWarehouse(fixture.sellerId);
    const service = new InventoryService(dataSource);
    const results = await Promise.all([
      service.adjustInventory(fixture.userId, warehouseId, { variantId: fixture.variantId, quantityDelta: 5, reason: 'receipt one', idempotencyKey: 'adjust-pg-0001' }),
      service.adjustInventory(fixture.userId, warehouseId, { variantId: fixture.variantId, quantityDelta: 7, reason: 'receipt two', idempotencyKey: 'adjust-pg-0002' }),
    ]);
    const observedBalances = results.map((row) => row.quantity).sort((a, b) => a - b);
    expect([[5, 12], [7, 12]]).toContainEqual(observedBalances);
    await expect(service.adjustInventory(fixture.userId, warehouseId, { variantId: fixture.variantId, quantityDelta: -99, reason: 'too much', idempotencyKey: 'adjust-pg-0003' }))
      .rejects.toBeInstanceOf(ConflictException);
    const balances = await dataSource.query('SELECT "on_hand_quantity" FROM "warehouse_inventories" WHERE "warehouse_id"=$1 AND "variant_id"=$2', [warehouseId, fixture.variantId]) as Array<{ on_hand_quantity: number }>;
    const ledger = await dataSource.query('SELECT "quantity_before"+"quantity_delta"="quantity_after" AS valid FROM "inventory_movements" WHERE "warehouse_id"=$1', [warehouseId]) as Array<{ valid: boolean }>;
    expect(balances).toEqual([{ on_hand_quantity: 12 }]);
    expect(ledger).toHaveLength(2);
    expect(ledger.every((row) => row.valid)).toBe(true);
  });

  it('keeps paired transfer entries atomic and preserves stock on parallel opposite moves', async () => {
    const fixture = await createCatalogFixture();
    await dataSource.query('UPDATE "product_variants" SET "inventory_source"=\'warehouse\' WHERE "id"=$1', [fixture.variantId]);
    const a = await createWarehouse(fixture.sellerId, 'Transfer A');
    const b = await createWarehouse(fixture.sellerId, 'Transfer B');
    const service = new InventoryService(dataSource);
    await service.adjustInventory(fixture.userId, a, { variantId: fixture.variantId, quantityDelta: 10, reason: 'opening', idempotencyKey: 'transfer-seed-0002' });
    await service.adjustInventory(fixture.userId, b, { variantId: fixture.variantId, quantityDelta: 10, reason: 'opening', idempotencyKey: 'transfer-seed-0003' });
    await dataSource.query(`CREATE FUNCTION "reject_test_transfer_destination"() RETURNS trigger AS $$
      BEGIN IF NEW."warehouse_id" = '${b}'::uuid THEN RAISE EXCEPTION 'test transfer destination failure'; END IF; RETURN NEW; END;
      $$ LANGUAGE plpgsql`);
    await dataSource.query(`CREATE TRIGGER "TRG_test_transfer_destination" BEFORE UPDATE ON "warehouse_inventories"
      FOR EACH ROW EXECUTE FUNCTION "reject_test_transfer_destination"()`);
    try {
      await expect(service.transferInventory(fixture.userId, a, {
        destinationWarehouseId: b, variantId: fixture.variantId, quantity: 3, reason: 'rollback test', idempotencyKey: 'transfer-fail-0001',
      })).rejects.toThrow(/test transfer destination failure/);
    } finally {
      await dataSource.query('DROP TRIGGER IF EXISTS "TRG_test_transfer_destination" ON "warehouse_inventories"');
      await dataSource.query('DROP FUNCTION IF EXISTS "reject_test_transfer_destination"()');
    }
    const afterFailure = await dataSource.query('SELECT "warehouse_id","on_hand_quantity" FROM "warehouse_inventories" WHERE "warehouse_id"=ANY($1::uuid[])', [[a, b]]) as Array<{ warehouse_id: string; on_hand_quantity: number }>;
    expect(afterFailure).toHaveLength(2);
    expect(afterFailure.reduce((sum, row) => sum + row.on_hand_quantity, 0)).toBe(20);
    const failedMovementCount = await dataSource.query(`SELECT count(*)::int AS count FROM "inventory_movements" WHERE "idempotency_key" IN ('transfer-out:transfer-fail-0001','transfer-in:transfer-fail-0001')`) as Array<{ count: number }>;
    expect(failedMovementCount[0].count).toBe(0);

    const readDeadlocks = async () => {
      await dataSource.query('SELECT pg_stat_clear_snapshot()');
      const rows = await dataSource.query('SELECT deadlocks FROM pg_stat_database WHERE datname=current_database()') as Array<{ deadlocks: number | string }>;
      if (!rows[0]) throw new Error('PostgreSQL deadlock statistics are unavailable');
      return Number(rows[0].deadlocks);
    };
    const deadlocksBefore = await readDeadlocks();
    const results = await Promise.all([
      service.transferInventory(fixture.userId, a, { destinationWarehouseId: b, variantId: fixture.variantId, quantity: 6, reason: 'A to B', idempotencyKey: 'transfer-race-a-0001' }),
      service.transferInventory(fixture.userId, b, { destinationWarehouseId: a, variantId: fixture.variantId, quantity: 6, reason: 'B to A', idempotencyKey: 'transfer-race-b-0001' }),
    ]);
    expect(results).toHaveLength(2);
    const deadlocksAfter = await readDeadlocks();
    expect(deadlocksAfter - deadlocksBefore).toBe(0);
    const balanceRows = await dataSource.query('SELECT "warehouse_id","on_hand_quantity" FROM "warehouse_inventories" WHERE "warehouse_id"=ANY($1::uuid[])', [[a, b]]) as Array<{ warehouse_id: string; on_hand_quantity: number }>;
    expect(balanceRows.reduce((sum, row) => sum + row.on_hand_quantity, 0)).toBe(20);
    const movements = await dataSource.query('SELECT "movement_type","quantity_before","quantity_delta","quantity_after","transfer_id" FROM "inventory_movements" WHERE "transfer_id"=ANY($1::uuid[])', [results.map((row) => row.transferId)]) as Array<{ movement_type: string; quantity_before: number; quantity_delta: number; quantity_after: number; transfer_id: string }>;
    expect(movements).toHaveLength(4);
    expect(movements.every((row) => row.quantity_before + row.quantity_delta === row.quantity_after)).toBe(true);
    for (const transferId of results.map((row) => row.transferId)) {
      expect(movements.filter((row) => row.transfer_id === transferId).map((row) => row.movement_type).sort())
        .toEqual(['transfer_in', 'transfer_out']);
    }
    const repeated = await Promise.all([
      service.transferInventory(fixture.userId, a, { destinationWarehouseId: b, variantId: fixture.variantId, quantity: 2, reason: 'same request', idempotencyKey: 'transfer-same-0001' }),
      service.transferInventory(fixture.userId, a, { destinationWarehouseId: b, variantId: fixture.variantId, quantity: 2, reason: 'same request', idempotencyKey: 'transfer-same-0001' }),
    ]);
    expect(repeated[0].transferId).toBe(repeated[1].transferId);
    const repeatedLedger = await dataSource.query('SELECT count(*)::int AS count FROM "inventory_movements" WHERE "transfer_id"=$1', [repeated[0].transferId]) as Array<{ count: number }>;
    expect(repeatedLedger[0].count).toBe(2);
  });

  it('rejects a transfer from a warehouse with no stock', async () => {
    const fixture = await createCatalogFixture();
    await dataSource.query('UPDATE "product_variants" SET "inventory_source"=\'warehouse\' WHERE "id"=$1', [fixture.variantId]);
    const fundedWarehouse = await createWarehouse(fixture.sellerId, 'Funded Transfer Warehouse');
    const emptyWarehouse = await createWarehouse(fixture.sellerId, 'Empty Transfer Warehouse');
    const service = new InventoryService(dataSource);
    await service.adjustInventory(fixture.userId, fundedWarehouse, {
      variantId: fixture.variantId, quantityDelta: 3, reason: 'opening', idempotencyKey: 'transfer-seed-empty-test',
    });

    await expect(service.transferInventory(fixture.userId, emptyWarehouse, {
      destinationWarehouseId: fundedWarehouse, variantId: fixture.variantId, quantity: 1,
      reason: 'empty source', idempotencyKey: 'transfer-empty-source-0001',
    })).rejects.toBeInstanceOf(ConflictException);

    const balances = await dataSource.query(
      'SELECT "warehouse_id","on_hand_quantity" FROM "warehouse_inventories" WHERE "warehouse_id"=ANY($1::uuid[])',
      [[fundedWarehouse, emptyWarehouse]],
    ) as Array<{ warehouse_id: string; on_hand_quantity: number }>;
    expect(balances).toEqual([{ warehouse_id: fundedWarehouse, on_hand_quantity: 3 }]);
    const movements = await dataSource.query(
      'SELECT count(*)::int AS count FROM "inventory_movements" WHERE "idempotency_key" IN ($1,$2)',
      ['transfer-out:transfer-empty-source-0001', 'transfer-in:transfer-empty-source-0001'],
    ) as Array<{ count: number }>;
    expect(movements[0].count).toBe(0);
  });

  it('scopes legacy stock preview, rejects stale confirmations, rolls back stale batches, and replays opening balances', async () => {
    const own = await createCatalogFixture();
    const foreign = await createCatalogFixture();
    await dataSource.query('UPDATE "product_variants" SET "stock"=17 WHERE "id"=$1', [own.variantId]);
    await dataSource.query('UPDATE "product_variants" SET "stock"=23 WHERE "id"=$1', [foreign.variantId]);
    const warehouseId = await createWarehouse(own.sellerId);
    const service = new InventoryService(dataSource);
    const preview = await service.previewLegacyStock(own.userId);
    expect(preview.variants.map((row: { variantId: string }) => row.variantId)).toContain(own.variantId);
    expect(preview.variants.map((row: { variantId: string }) => row.variantId)).not.toContain(foreign.variantId);
    const ownConfirmation = preview.variants
      .filter((row: { variantId: string }) => row.variantId === own.variantId)
      .map((row: { variantId: string; legacyStock: number }) => ({ variantId: row.variantId, legacyStock: Number(row.legacyStock) }));
    await expect(service.migrateLegacyStock(foreign.userId, warehouseId, [{ variantId: foreign.variantId, legacyStock: 23 }]))
      .rejects.toBeInstanceOf(NotFoundException);

    await dataSource.query('UPDATE "product_variants" SET "stock"=18 WHERE "id"=$1', [own.variantId]);
    await expect(service.migrateLegacyStock(own.userId, warehouseId, ownConfirmation))
      .rejects.toBeInstanceOf(ConflictException);
    await dataSource.query('UPDATE "product_variants" SET "stock"=17 WHERE "id"=$1', [own.variantId]);

    const addedVariantId = 'ffffffff-ffff-4fff-bfff-ffffffffffff';
    await createVariant(own.productId, addedVariantId, 29);
    await expect(service.migrateLegacyStock(own.userId, warehouseId, ownConfirmation))
      .rejects.toBeInstanceOf(ConflictException);

    const currentPreview = await service.previewLegacyStock(own.userId);
    const confirmedVariants = currentPreview.variants.map((row: { variantId: string; legacyStock: number }) => ({
      variantId: row.variantId,
      legacyStock: Number(row.legacyStock),
    }));
    const staleBatch = confirmedVariants.map((variant: { variantId: string; legacyStock: number }, index: number) => ({
      ...variant,
      legacyStock: index === confirmedVariants.length - 1 ? variant.legacyStock + 1 : variant.legacyStock,
    }));
    await expect(service.migrateLegacyStock(own.userId, warehouseId, staleBatch))
      .rejects.toBeInstanceOf(ConflictException);
    const rolledBackBalances = await dataSource.query(
      'SELECT count(*)::int AS count FROM "warehouse_inventories" WHERE "warehouse_id"=$1 AND "variant_id"=ANY($2::uuid[])',
      [warehouseId, confirmedVariants.map((variant: { variantId: string }) => variant.variantId)],
    ) as Array<{ count: number }>;
    const rolledBackOpenings = await dataSource.query(
      `SELECT count(*)::int AS count FROM "inventory_movements"
       WHERE "variant_id"=ANY($1::uuid[]) AND "movement_type"='opening_balance'`,
      [confirmedVariants.map((variant: { variantId: string }) => variant.variantId)],
    ) as Array<{ count: number }>;
    expect(rolledBackBalances[0].count).toBe(0);
    expect(rolledBackOpenings[0].count).toBe(0);

    const results = await Promise.all([
      service.migrateLegacyStock(own.userId, warehouseId, confirmedVariants),
      service.migrateLegacyStock(own.userId, warehouseId, confirmedVariants),
    ]);
    expect(results.every((row) => row.migratedCount === 2)).toBe(true);
    await expect(service.migrateLegacyStock(own.userId, warehouseId, confirmedVariants))
      .resolves.toMatchObject({ migratedCount: 2, variants: expect.arrayContaining([{ variantId: own.variantId, openingQuantity: 17, replayed: true }]) });
    await expect(service.migrateLegacyStock(own.userId, warehouseId, confirmedVariants.map((variant: { variantId: string; legacyStock: number }) => ({
      ...variant,
      legacyStock: variant.variantId === own.variantId ? variant.legacyStock + 1 : variant.legacyStock,
    })))).rejects.toBeInstanceOf(ConflictException);
    const balance = await dataSource.query('SELECT "variant_id","on_hand_quantity" FROM "warehouse_inventories" WHERE "warehouse_id"=$1 AND "variant_id"=ANY($2::uuid[]) ORDER BY "variant_id"', [warehouseId, confirmedVariants.map((variant: { variantId: string }) => variant.variantId)]) as Array<{ variant_id: string; on_hand_quantity: number }>;
    const openings = await dataSource.query(`SELECT count(*)::int AS count FROM "inventory_movements" WHERE "variant_id"=ANY($1::uuid[]) AND "movement_type"='opening_balance'`, [confirmedVariants.map((variant: { variantId: string }) => variant.variantId)]) as Array<{ count: number }>;
    const sources = await dataSource.query('SELECT "id","inventory_source" FROM "product_variants" WHERE "id"=ANY($1::uuid[])', [[own.variantId, addedVariantId, foreign.variantId]]) as Array<{ id: string; inventory_source: string }>;
    expect(balance).toEqual([
      { variant_id: own.variantId, on_hand_quantity: 17 },
      { variant_id: addedVariantId, on_hand_quantity: 29 },
    ].sort((a, b) => a.variant_id.localeCompare(b.variant_id)));
    expect(openings[0].count).toBe(2);
    expect(sources.find((row) => row.id === own.variantId)?.inventory_source).toBe('warehouse');
    expect(sources.find((row) => row.id === addedVariantId)?.inventory_source).toBe('warehouse');
    expect(sources.find((row) => row.id === foreign.variantId)?.inventory_source).toBe('legacy');
  });

  it('serializes legacy migration before a concurrent product and legacy variant creation', async () => {
    const fixture = await createCatalogFixture({ stock: 10 });
    await dataSource.query(
      'UPDATE "seller_profiles" SET "product_limit"=10,"product_limit_unlimited"=false WHERE "id"=$1',
      [fixture.sellerId],
    );
    const existingProducts = await dataSource.query(
      'SELECT count(*)::int AS count FROM "products" WHERE "seller_id"=$1 AND "status"<>\'archived\'',
      [fixture.sellerId],
    ) as Array<{ count: number }>;
    expect(existingProducts[0].count).toBe(1);
    expect(existingProducts[0].count).toBeLessThan(10);
    const warehouseId = await createWarehouse(fixture.sellerId);
    const inventory = new InventoryService(dataSource);
    const confirmation = [{ variantId: fixture.variantId, legacyStock: 10 }];
    const warehouseLock = dataSource.createQueryRunner();
    let warehouseLockConnected = false;
    let migrationError: unknown;
    let creationError: unknown;
    let migrationSettled = false;
    let creationSettled = false;
    let migrationResult: Awaited<ReturnType<InventoryService['migrateLegacyStock']>> | undefined;
    let creationResult: { productId: string; variantId: string } | undefined;
    let migration: Promise<void> | undefined;
    let creation: Promise<void> | undefined;
    let testFailed = false;
    let testError: unknown;
    let cleanupError: unknown;

    const readLockWaiters = async () => await dataSource.query(
      `SELECT activity.pid, activity.wait_event_type, activity.wait_event, activity.query,
              pg_blocking_pids(activity.pid) AS blocking_pids
       FROM pg_stat_activity activity
       WHERE activity.datname=current_database()
         AND activity.pid<>pg_backend_pid()
         AND activity.wait_event_type='Lock'
       ORDER BY activity.pid`,
    ) as Array<{
      pid: number; wait_event_type: string | null; wait_event: string | null;
      query: string | null; blocking_pids: number[];
    }>;

    const waitForBlockedBackend = async (blockerPid: number, operation: string) => {
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        if (migrationError) throw migrationError;
        if (creationError) throw creationError;
        if (migrationSettled) throw new Error(`Migration settled before PostgreSQL reported ${operation}`);
        if (creationSettled) throw new Error(`Product creation settled before PostgreSQL reported ${operation}`);
        const waiters = await readLockWaiters();
        const blocked = waiters.find((waiter) => waiter.blocking_pids.includes(blockerPid));
        if (blocked) return blocked;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      const waiters = await readLockWaiters();
      throw new Error(
        `Timed out waiting for ${operation}; expected blocker pid=${blockerPid}; ` +
        `migrationSettled=${migrationSettled}; creationSettled=${creationSettled}; ` +
        `migrationError=${String(migrationError)}; creationError=${String(creationError)}; ` +
        `lock waiters=${JSON.stringify(waiters.map(({ pid, blocking_pids, wait_event_type, wait_event, query }) => ({
          blockerPids: blocking_pids, blockedPid: pid, waitEventType: wait_event_type, waitEvent: wait_event, query,
        })))}`,
      );
    };

    try {
      await warehouseLock.connect();
      warehouseLockConnected = true;
      await warehouseLock.startTransaction();
      await warehouseLock.query('SELECT "id" FROM "warehouses" WHERE "id"=$1 FOR UPDATE', [warehouseId]);
      const holderRows = await warehouseLock.query('SELECT pg_backend_pid() AS pid') as Array<{ pid: number }>;
      const warehouseHolderPid = Number(holderRows[0]?.pid);
      migration = inventory.migrateLegacyStock(fixture.userId, warehouseId, confirmation)
        .then((value) => { migrationResult = value; }, (error: unknown) => { migrationError = error; })
        .finally(() => { migrationSettled = true; });
      const migrationWaiter = await waitForBlockedBackend(warehouseHolderPid, 'migration waiting on warehouse row lock');

      const products = new ProductsService(dataSource, {} as never);
      creation = products.createProduct(fixture.userId, {
        categoryId: fixture.categoryId,
        name: 'Concurrent Legacy Product',
        priceUzs: 1750,
        stock: 4,
      }).then((product) => { creationResult = { productId: product.id, variantId: product.variants[0].id }; },
        (error: unknown) => { creationError = error; })
        .finally(() => { creationSettled = true; });
      await waitForBlockedBackend(migrationWaiter.pid, 'product creation waiting on migration seller row lock');
      expect(migrationSettled).toBe(false);
      expect(creationSettled).toBe(false);

      await warehouseLock.commitTransaction();
      await migration;
      expect(migrationError).toBeUndefined();
      expect(migrationResult).toMatchObject({ migratedCount: 1 });
      await creation;
      expect(creationError).toBeUndefined();
      expect(creationResult).toBeDefined();

      const preview = await inventory.previewLegacyStock(fixture.userId);
      expect(preview.variants).toContainEqual(expect.objectContaining({
        variantId: creationResult!.variantId,
        legacyStock: 4,
      }));
      await expect(inventory.migrateLegacyStock(fixture.userId, warehouseId, confirmation))
        .rejects.toBeInstanceOf(ConflictException);
    } catch (error) {
      testFailed = true;
      testError = error;
    } finally {
      try {
        if (warehouseLock.isTransactionActive) await warehouseLock.rollbackTransaction();
      } catch (error) {
        cleanupError = error;
      }
      if (warehouseLockConnected && !warehouseLock.isReleased) {
        try {
          await warehouseLock.release();
        } catch (error) {
          cleanupError ??= error;
        }
      }
      await Promise.allSettled([...(migration ? [migration] : []), ...(creation ? [creation] : [])]);
    }
    if (testFailed) throw testError;
    if (cleanupError) throw cleanupError;
  });

  it('reads warehouse stock instead of legacy stock in Cart and public Product detail', async () => {
    const fixture = await createCatalogFixture({ stock: 90 });
    await dataSource.query('UPDATE "product_variants" SET "inventory_source"=\'warehouse\' WHERE "id"=$1', [fixture.variantId]);
    const warehouseId = await createWarehouse(fixture.sellerId);
    await dataSource.query('INSERT INTO "warehouse_inventories" ("warehouse_id","variant_id","on_hand_quantity") VALUES ($1,$2,4)', [warehouseId, fixture.variantId]);
    const cart = new CartService(dataSource);
    await expect(cart.addItem(fixture.userId, fixture.variantId, 5)).rejects.toBeInstanceOf(ConflictException);
    const cartResponse = await cart.addItem(fixture.userId, fixture.variantId, 4);
    expect(cartResponse.items[0]).toMatchObject({ quantity: 4, available: true });

    const product = Object.assign(new Product(), {
      id: fixture.productId, sellerId: fixture.sellerId, categoryId: fixture.categoryId, name: 'Cart Test Product',
      description: null, status: 'approved', variants: [Object.assign(new ProductVariant(), {
        id: fixture.variantId, product: { id: fixture.productId }, name: 'Test Variant', sku: 'PG-VARIANT', priceUzs: 1750,
        stock: 90, inventorySource: 'warehouse', sellerWarehouseCode: 'private-value', manufacturerBarcode: null, isDefault: true, isArchived: false,
      })],
    });
    const builder = {
      innerJoin: vi.fn().mockReturnThis(), leftJoinAndSelect: vi.fn().mockReturnThis(), where: vi.fn().mockReturnThis(),
      andWhere: vi.fn().mockReturnThis(), getOne: vi.fn().mockResolvedValue(product),
    };
    const originalGetRepository = dataSource.getRepository.bind(dataSource);
    vi.spyOn(dataSource, 'getRepository').mockImplementation(((target: unknown) => target === Product
      ? { createQueryBuilder: () => builder }
      : originalGetRepository(target as never)) as never);
    try {
      const detail = await new ProductsService(dataSource, { validateRequired: vi.fn() } as never).findPublicProduct(fixture.productId);
      expect(detail.variants[0].stock).toBe(4);
      expect(detail.variants[0]).not.toHaveProperty('sellerWarehouseCode');
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('aggregates stock across warehouses above int32 without changing the public response types', async () => {
    const fixture = await createCatalogFixture({ stock: 1 });
    await dataSource.query('UPDATE "product_variants" SET "inventory_source"=\'warehouse\' WHERE "id"=$1', [fixture.variantId]);
    const firstWarehouse = await createWarehouse(fixture.sellerId, 'Aggregate warehouse one');
    const secondWarehouse = await createWarehouse(fixture.sellerId, 'Aggregate warehouse two');
    await dataSource.query(`INSERT INTO "warehouse_inventories" ("warehouse_id","variant_id","on_hand_quantity")
      VALUES ($1,$3,1500000000),($2,$3,1500000000)`, [firstWarehouse, secondWarehouse, fixture.variantId]);

    const products = new ProductsService(dataSource, { validateRequired: vi.fn() } as never);
    const detail = await products.findPublicProduct(fixture.productId);
    const listing = await products.listPublicProducts(new ListProductsQueryDto());

    expect(detail.variants[0]?.stock).toBe(3_000_000_000);
    expect(typeof detail.variants[0]?.stock).toBe('number');
    expect(listing.data.find((item) => item.id === fixture.productId)?.inStock).toBe(true);
  });
});
