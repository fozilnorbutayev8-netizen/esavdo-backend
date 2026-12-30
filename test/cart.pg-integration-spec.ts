import { randomInt, randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { ConflictException, NotFoundException, ValidationPipe, type INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { DataSource } from 'typeorm';
import type { QueryRunner } from 'typeorm';
import { CartController } from '../src/modules/cart/cart.controller.js';
import { CartService } from '../src/modules/cart/cart.service.js';
import { InventoryService } from '../src/modules/inventory/inventory.service.js';
import { SellerProfile } from '../src/modules/sellers/seller-profile.entity.js';
import { SellersService } from '../src/modules/sellers/sellers.service.js';
import { Product } from '../src/products/product.entity.js';
import { ProductVariant } from '../src/products/product-variant.entity.js';
import { ListProductsQueryDto } from '../src/products/dto/list-products-query.dto.js';
import { ProductsService } from '../src/products/products.service.js';
import { ProductRevisionsService } from '../src/products/product-revisions.service.js';
import { CategoriesService } from '../src/products/categories/categories.service.js';
import { CategoryAttributesService } from '../src/products/categories/category-attributes.service.js';
import { ProductAttributeValuesService } from '../src/products/product-attribute-values.service.js';
import { CurrentUserLoader } from '../src/modules/auth/current-user-loader.service.js';
import { JwtAuthGuard } from '../src/modules/auth/jwt-auth.guard.js';
import { RolesGuard } from '../src/modules/roles/roles.guard.js';
import { RolesService } from '../src/modules/roles/roles.service.js';
import { CreateCarts1796230000000 } from '../src/database/migrations/1796230000000-CreateCarts.js';
import { AddWarehousePrimaryAndSellerInventoryCutover1798444481000 } from '../src/database/migrations/1798444481000-AddWarehousePrimaryAndSellerInventoryCutover.js';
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

interface LockWaiter {
  pid: number;
  wait_event_type: string | null;
  query: string | null;
  blocking_pids: number[];
}

type TrackedOutcome<T> = { value: T; error?: never } | { error: unknown; value?: never };

function track<T>(operation: Promise<T>) {
  let settled = false;
  const outcome: Promise<TrackedOutcome<T>> = operation.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  ).finally(() => { settled = true; });
  return { outcome, isSettled: () => settled };
}

async function trackedValue<T>(task: ReturnType<typeof track<T>>): Promise<T> {
  const result = await task.outcome;
  if ('error' in result) throw result.error;
  return result.value;
}

function expectPostgresError(outcome: TrackedOutcome<unknown>, code: string): void {
  if (!('error' in outcome)) throw new Error(`Expected PostgreSQL error ${code}, but the operation succeeded`);
  expect(outcome.error).toMatchObject({ code });
}

describe('Cart, Catalog, and Inventory PostgreSQL integration', () => {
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

  async function createWarehouse(sellerId: string, name = 'Cart PG Warehouse', isPrimary = false): Promise<string> {
    const id = randomUUID();
    await dataSource.query(`INSERT INTO "warehouses" ("id","seller_id","name","address","latitude","longitude","is_primary")
      VALUES ($1,$2,$3,'Integration test address',41.3111,69.2797,$4)`, [id, sellerId, name, isPrimary]);
    return id;
  }

  async function createUserOnly(): Promise<string> {
    const userId = randomUUID();
    const phone = `+99890${String(randomInt(1_000_000, 9_999_999))}`;
    await dataSource.query(
      'INSERT INTO "users" ("id", "phone", "isActive") VALUES ($1, $2, true)',
      [userId, phone],
    );
    return userId;
  }

  async function assertInventoryLedgerMatchesBalances(variantId: string, warehouseIds: string[]) {
    const rows = await dataSource.query(`
      SELECT wi."warehouse_id", wi."on_hand_quantity",
        COALESCE(sum(m."quantity_delta"), 0) AS "ledger_quantity"
      FROM "warehouse_inventories" wi
      LEFT JOIN "inventory_movements" m USING ("warehouse_id", "variant_id")
      WHERE wi."variant_id"=$1 AND wi."warehouse_id"=ANY($2::uuid[])
      GROUP BY wi."warehouse_id", wi."on_hand_quantity"
      ORDER BY wi."warehouse_id"
    `, [variantId, warehouseIds]) as Array<{
      warehouse_id: string;
      on_hand_quantity: number;
      ledger_quantity: number | string;
    }>;
    expect(rows.every((row) => row.on_hand_quantity >= 0)).toBe(true);
    expect(rows.every((row) => row.on_hand_quantity === Number(row.ledger_quantity))).toBe(true);
    return rows;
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

  function productRevisionsService() {
    return new ProductRevisionsService(dataSource, new ProductAttributeValuesService(dataSource, new CategoryAttributesService(dataSource)));
  }

  async function createVariantArchiveRevision(fixture: CatalogFixture): Promise<{
    service: ProductRevisionsService;
    revisionId: string;
  }> {
    const siblingVariantId = await createVariant(fixture.productId);
    await dataSource.query('UPDATE "product_variants" SET "is_default"=true WHERE "id"=$1', [fixture.variantId]);
    const service = productRevisionsService();
    const revision = await service.create(fixture.userId, fixture.productId, {
      variants: [
        { id: fixture.variantId, name: 'Test Variant', isDefault: true, isArchived: true },
        { id: siblingVariantId, name: 'Sibling Variant', isDefault: false, isArchived: false },
      ],
    });
    return { service, revisionId: String(revision.id) };
  }

  async function createNewVariantRevision(fixture: CatalogFixture, stock = 0): Promise<{
    service: ProductRevisionsService;
    revisionId: string;
  }> {
    await dataSource.query(
      'UPDATE "seller_profiles" SET "variant_limit"=10 WHERE "id"=$1', [fixture.sellerId],
    );
    const service = productRevisionsService();
    const revision = await service.create(fixture.userId, fixture.productId, {
      variants: [
        { id: fixture.variantId, name: 'Test Variant', isDefault: true, isArchived: false },
        { name: 'Revision Variant', priceUzs: 2200, stock, isDefault: false, isArchived: false },
      ],
    });
    return { service, revisionId: String(revision.id) };
  }

  async function completeLegacyCutover(fixture: CatalogFixture): Promise<string> {
    const inventory = new InventoryService(dataSource);
    const warehouse = await inventory.createWarehouse(fixture.userId, {
      name: 'Revision cutover warehouse',
      address: 'Integration test address',
      latitude: 41.3111,
      longitude: 69.2797,
    });
    await inventory.adminUpdateWarehouse(warehouse.id, { isActive: true, isPrimary: true });
    const preview = await inventory.previewLegacyStock(fixture.userId, warehouse.id);
    await inventory.migrateLegacyStock(fixture.userId, warehouse.id, preview.variants.map((row) => ({
      variantId: String(row.variantId),
      legacyStock: Number(row.legacyStock),
    })));
    return warehouse.id;
  }

  async function holdRowLock(table: 'products' | 'categories' | 'product_variants' | 'seller_profiles', id: string): Promise<{ runner: QueryRunner; pid: number }> {
    const runner = dataSource.createQueryRunner();
    let connected = false;
    try {
      await runner.connect();
      connected = true;
      await runner.startTransaction();
      const rows = await runner.query(`SELECT "id" FROM "${table}" WHERE "id"=$1 FOR UPDATE`, [id]) as Array<{ id: string }>;
      if (!rows.length) throw new Error(`Cannot acquire test blocker row in ${table}`);
      const backend = await runner.query('SELECT pg_backend_pid() AS pid') as Array<{ pid: number }>;
      return { runner, pid: Number(backend[0]?.pid) };
    } catch (error) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      if (connected && !runner.isReleased) await runner.release();
      throw error;
    }
  }

  async function readLockWaiters(): Promise<LockWaiter[]> {
    return await dataSource.query(`
      SELECT activity.pid, activity.wait_event_type, activity.query,
        pg_blocking_pids(activity.pid) AS blocking_pids
      FROM pg_stat_activity activity
      WHERE activity.datname=current_database()
        AND activity.pid<>pg_backend_pid()
        AND activity.wait_event_type='Lock'
      ORDER BY activity.pid
    `) as LockWaiter[];
  }

  async function waitForBlockedBackend(
    blockerPid: number,
    operation: string,
    isSettled: () => boolean,
  ): Promise<LockWaiter> {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      if (isSettled()) throw new Error(`${operation} settled before PostgreSQL reported its lock wait`);
      const waiters = await readLockWaiters();
      const waiter = waiters.find((entry) => entry.blocking_pids.some((pid) => Number(pid) === blockerPid));
      if (waiter) return waiter;
      await new Promise((resolveWait) => setTimeout(resolveWait, 25));
    }
    throw new Error(`Timed out waiting for PostgreSQL lock wait: ${operation}`);
  }

  async function runLockOrderedRace<TFirst, TSecond>(input: {
    blockerTable: 'products' | 'categories' | 'product_variants';
    blockerId: string;
    firstOperation: () => Promise<TFirst>;
    firstWaitQuery: string;
    secondOperation: () => Promise<TSecond>;
    secondWaitQuery: string;
  }): Promise<{ first: TFirst; second: TSecond }> {
    const blocker = await holdRowLock(input.blockerTable, input.blockerId);
    const pending: Promise<unknown>[] = [];
    try {
      const firstTask = track(input.firstOperation());
      pending.push(firstTask.outcome);
      const firstWaiter = await waitForBlockedBackend(blocker.pid, 'first operation', firstTask.isSettled);
      expect(firstWaiter.wait_event_type).toBe('Lock');
      expect(firstWaiter.query?.toLowerCase()).toContain(input.firstWaitQuery.toLowerCase());

      const secondTask = track(input.secondOperation());
      pending.push(secondTask.outcome);
      const secondWaiter = await waitForBlockedBackend(firstWaiter.pid, 'second operation waiting behind the first', secondTask.isSettled);
      expect(secondWaiter.wait_event_type).toBe('Lock');
      expect(secondWaiter.query?.toLowerCase()).toContain(input.secondWaitQuery.toLowerCase());
      expect(secondWaiter.blocking_pids.map(Number)).toContain(firstWaiter.pid);

      await blocker.runner.commitTransaction();
      const [first, second] = await Promise.all([trackedValue(firstTask), trackedValue(secondTask)]);
      return { first, second };
    } finally {
      if (blocker.runner.isTransactionActive) await blocker.runner.rollbackTransaction();
      await Promise.allSettled(pending);
      if (!blocker.runner.isReleased) await blocker.runner.release();
    }
  }

  async function createInventoryUpdateBarrier(warehouseId: string, variantId: string) {
    const lockKey = randomInt(1, 2_000_000_000);
    const suffix = randomUUID().replaceAll('-', '');
    const functionName = `test_inventory_update_barrier_${suffix}`;
    const triggerName = `test_inventory_update_barrier_${suffix}`;
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    const backend = await runner.query('SELECT pg_backend_pid() AS pid') as Array<{ pid: number }>;
    await runner.query('SELECT pg_advisory_xact_lock($1, $2)', [31_701, lockKey]);
    try {
      await dataSource.query(`CREATE FUNCTION "${functionName}"() RETURNS trigger AS $$
        BEGIN
          PERFORM pg_advisory_xact_lock(TG_ARGV[0]::integer, TG_ARGV[1]::integer);
          RETURN NEW;
        END;
        $$ LANGUAGE plpgsql`);
      await dataSource.query(`CREATE TRIGGER "${triggerName}" AFTER UPDATE ON "warehouse_inventories"
        FOR EACH ROW WHEN (NEW."warehouse_id"='${warehouseId}'::uuid AND NEW."variant_id"='${variantId}'::uuid)
        EXECUTE FUNCTION "${functionName}"('31701','${lockKey}')`);
    } catch (error) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      if (!runner.isReleased) await runner.release();
      await dataSource.query(`DROP TRIGGER IF EXISTS "${triggerName}" ON "warehouse_inventories"`);
      await dataSource.query(`DROP FUNCTION IF EXISTS "${functionName}"()`);
      throw error;
    }
    return {
      runner,
      pid: Number(backend[0]?.pid),
      cleanup: async () => {
        await dataSource.query(`DROP TRIGGER IF EXISTS "${triggerName}" ON "warehouse_inventories"`);
        await dataSource.query(`DROP FUNCTION IF EXISTS "${functionName}"()`);
      },
    };
  }

  async function assertInventoryBalanceLockedBy(
    blockerPid: number,
    warehouseId: string,
    variantId: string,
  ): Promise<void> {
    const probe = dataSource.createQueryRunner();
    let connected = false;
    let probePid = 0;
    let queryTask: ReturnType<typeof track<unknown>> | undefined;
    try {
      await probe.connect();
      connected = true;
      await probe.startTransaction();
      const backend = await probe.query('SELECT pg_backend_pid() AS pid') as Array<{ pid: number }>;
      probePid = Number(backend[0]?.pid);
      queryTask = track(probe.query(
        'SELECT "id" FROM "warehouse_inventories" WHERE "warehouse_id"=$1 AND "variant_id"=$2 FOR UPDATE',
        [warehouseId, variantId],
      ));
      const waiter = await waitForBlockedBackend(blockerPid, 'inventory balance lock probe', queryTask.isSettled);
      expect(waiter.wait_event_type).toBe('Lock');
      expect(waiter.query?.toLowerCase()).toContain('from "warehouse_inventories"');
      expect(waiter.query?.toLowerCase()).toContain('for update');
      const cancelled = await dataSource.query('SELECT pg_cancel_backend($1) AS cancelled', [probePid]) as Array<{ cancelled: boolean }>;
      expect(cancelled[0]?.cancelled).toBe(true);
      const outcome = await queryTask.outcome;
      expect('error' in outcome).toBe(true);
    } finally {
      if (connected && probe.isTransactionActive) await probe.rollbackTransaction();
      if (connected && !probe.isReleased) await probe.release();
    }
  }

  async function runInventoryBalanceRace<TFirst, TSecond>(input: {
    warehouseId: string;
    variantId: string;
    firstOperation: () => Promise<TFirst>;
    secondOperation: () => Promise<TSecond>;
    secondWaitQuery: string;
  }): Promise<{ first: TrackedOutcome<TFirst>; second: TrackedOutcome<TSecond> }> {
    const barrier = await createInventoryUpdateBarrier(input.warehouseId, input.variantId);
    const pending: Promise<unknown>[] = [];
    try {
      const firstTask = track(input.firstOperation());
      pending.push(firstTask.outcome);
      const firstWaiter = await waitForBlockedBackend(barrier.pid, 'first inventory writer at the balance barrier', firstTask.isSettled);
      expect(firstWaiter.wait_event_type).toBe('Lock');
      expect(firstWaiter.query?.toLowerCase()).toContain('update "warehouse_inventories"');
      await assertInventoryBalanceLockedBy(firstWaiter.pid, input.warehouseId, input.variantId);

      const secondTask = track(input.secondOperation());
      pending.push(secondTask.outcome);
      const secondWaiter = await waitForBlockedBackend(firstWaiter.pid, 'second inventory writer waiting behind the first', secondTask.isSettled);
      expect(secondWaiter.wait_event_type).toBe('Lock');
      expect(secondWaiter.query?.toLowerCase()).toContain(input.secondWaitQuery.toLowerCase());
      expect(secondWaiter.blocking_pids.map(Number)).toContain(firstWaiter.pid);

      await barrier.runner.commitTransaction();
      return { first: await firstTask.outcome, second: await secondTask.outcome };
    } finally {
      if (barrier.runner.isTransactionActive) await barrier.runner.rollbackTransaction();
      await Promise.allSettled(pending);
      await barrier.cleanup();
      if (!barrier.runner.isReleased) await barrier.runner.release();
    }
  }

  async function runAdvisoryLockRace<TFirst, TSecond>(input: {
    lockKey: string;
    firstOperation: () => Promise<TFirst>;
    secondOperation: () => Promise<TSecond>;
  }): Promise<{ first: TrackedOutcome<TFirst>; second: TrackedOutcome<TSecond> }> {
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    const backend = await runner.query('SELECT pg_backend_pid() AS pid') as Array<{ pid: number }>;
    const blockerPid = Number(backend[0]?.pid);
    await runner.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [input.lockKey]);
    const pending: Promise<unknown>[] = [];
    try {
      const firstTask = track(input.firstOperation());
      pending.push(firstTask.outcome);
      const firstWaiter = await waitForBlockedBackend(blockerPid, 'first idempotent inventory writer', firstTask.isSettled);
      expect(firstWaiter.wait_event_type).toBe('Lock');
      expect(firstWaiter.query?.toLowerCase()).toContain('pg_advisory_xact_lock');

      const secondTask = track(input.secondOperation());
      pending.push(secondTask.outcome);
      const secondWaiter = await waitForBlockedBackend(firstWaiter.pid, 'duplicate inventory writer waiting for the first', secondTask.isSettled);
      expect(secondWaiter.wait_event_type).toBe('Lock');
      expect(secondWaiter.query?.toLowerCase()).toContain('pg_advisory_xact_lock');
      expect(secondWaiter.blocking_pids.map(Number)).toContain(firstWaiter.pid);

      await runner.commitTransaction();
      return { first: await firstTask.outcome, second: await secondTask.outcome };
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await Promise.allSettled(pending);
      if (!runner.isReleased) await runner.release();
    }
  }

  async function createCartMutationBarrier(variantId: string) {
    const lockKey = randomInt(1, 2_000_000_000);
    const suffix = randomUUID().replaceAll('-', '');
    const functionName = `test_cart_mutation_barrier_${suffix}`;
    const triggerName = `test_cart_mutation_barrier_${suffix}`;
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    const backend = await runner.query('SELECT pg_backend_pid() AS pid') as Array<{ pid: number }>;
    await runner.query('SELECT pg_advisory_xact_lock($1, $2)', [31_703, lockKey]);
    try {
      await dataSource.query(`CREATE FUNCTION "${functionName}"() RETURNS trigger AS $$
        BEGIN
          PERFORM pg_advisory_xact_lock(TG_ARGV[0]::integer, TG_ARGV[1]::integer);
          RETURN NEW;
        END;
        $$ LANGUAGE plpgsql`);
      await dataSource.query(`CREATE TRIGGER "${triggerName}" AFTER INSERT OR UPDATE ON "cart_items"
        FOR EACH ROW WHEN (NEW."variant_id"='${variantId}'::uuid)
        EXECUTE FUNCTION "${functionName}"('31703','${lockKey}')`);
    } catch (error) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      if (!runner.isReleased) await runner.release();
      await dataSource.query(`DROP TRIGGER IF EXISTS "${triggerName}" ON "cart_items"`);
      await dataSource.query(`DROP FUNCTION IF EXISTS "${functionName}"()`);
      throw error;
    }
    return {
      runner,
      pid: Number(backend[0]?.pid),
      cleanup: async () => {
        await dataSource.query(`DROP TRIGGER IF EXISTS "${triggerName}" ON "cart_items"`);
        await dataSource.query(`DROP FUNCTION IF EXISTS "${functionName}"()`);
      },
    };
  }

  async function assertCatalogRowLockedBy(
    blockerPid: number,
    table: 'products' | 'product_variants',
    id: string,
  ): Promise<void> {
    const probe = dataSource.createQueryRunner();
    let connected = false;
    let probePid = 0;
    let queryTask: ReturnType<typeof track<unknown>> | undefined;
    try {
      await probe.connect();
      connected = true;
      await probe.startTransaction();
      const backend = await probe.query('SELECT pg_backend_pid() AS pid') as Array<{ pid: number }>;
      probePid = Number(backend[0]?.pid);
      queryTask = track(probe.query(`SELECT "id" FROM "${table}" WHERE "id"=$1 FOR UPDATE`, [id]));
      const waiter = await waitForBlockedBackend(blockerPid, `${table} lock probe`, queryTask.isSettled);
      expect(waiter.wait_event_type).toBe('Lock');
      expect(waiter.query?.toLowerCase()).toContain(`from "${table}"`);
      expect(waiter.query?.toLowerCase()).toContain('for update');
      const cancelled = await dataSource.query('SELECT pg_cancel_backend($1) AS cancelled', [probePid]) as Array<{ cancelled: boolean }>;
      expect(cancelled[0]?.cancelled).toBe(true);
      const outcome = await queryTask.outcome;
      expect('error' in outcome).toBe(true);
    } finally {
      if (connected && probe.isTransactionActive) await probe.rollbackTransaction();
      if (connected && !probe.isReleased) await probe.release();
    }
  }

  async function runCartMutationFirstDeleteRace<TMutation, TDelete, TGet>(input: {
    targetTable: 'products' | 'product_variants';
    targetId: string;
    variantId: string;
    mutationOperation: () => Promise<TMutation>;
    mutationQuery: 'insert into "cart_items"' | 'update "cart_items"';
    deleteOperation: () => Promise<TDelete>;
    deleteQuery: string;
    getOperation: () => Promise<TGet>;
  }): Promise<{ mutation: TrackedOutcome<TMutation>; deletion: TrackedOutcome<TDelete>; duringGet: TGet }> {
    const barrier = await createCartMutationBarrier(input.variantId);
    const deadlocksBefore = await deadlockCount();
    const pending: Promise<unknown>[] = [];
    try {
      const mutationTask = track(input.mutationOperation());
      pending.push(mutationTask.outcome);
      const mutationWaiter = await waitForBlockedBackend(barrier.pid, 'Cart mutation at its test barrier', mutationTask.isSettled);
      expect(mutationWaiter.wait_event_type).toBe('Lock');
      expect(mutationWaiter.query?.toLowerCase()).toContain(input.mutationQuery);
      await assertCatalogRowLockedBy(mutationWaiter.pid, input.targetTable, input.targetId);

      const deleteTask = track(input.deleteOperation());
      pending.push(deleteTask.outcome);
      const deleteWaiter = await waitForBlockedBackend(mutationWaiter.pid, 'direct hard-delete waiting behind Cart', deleteTask.isSettled);
      expect(deleteWaiter.wait_event_type).toBe('Lock');
      expect(deleteWaiter.query?.toLowerCase()).toContain(input.deleteQuery.toLowerCase());
      expect(deleteWaiter.blocking_pids.map(Number)).toContain(mutationWaiter.pid);

      const duringGet = await input.getOperation();
      await barrier.runner.commitTransaction();
      const mutation = await mutationTask.outcome;
      const deletion = await deleteTask.outcome;
      expect(await deadlockCount()).toBe(deadlocksBefore);
      return {
        mutation,
        deletion,
        duringGet,
      };
    } finally {
      if (barrier.runner.isTransactionActive) await barrier.runner.rollbackTransaction();
      await Promise.allSettled(pending);
      await barrier.cleanup();
      if (!barrier.runner.isReleased) await barrier.runner.release();
    }
  }

  async function runDeleteQueuedFirstRace<TDelete, TMutation, TGet>(input: {
    targetTable: 'products' | 'product_variants';
    targetId: string;
    deleteOperation: () => Promise<TDelete>;
    deleteQuery: string;
    mutationOperation: () => Promise<TMutation>;
    mutationQuery: string;
    getOperation: () => Promise<TGet>;
  }): Promise<{ deletion: TrackedOutcome<TDelete>; mutation: TrackedOutcome<TMutation>; duringGet: TGet }> {
    const blocker = await holdRowLock(input.targetTable, input.targetId);
    const deadlocksBefore = await deadlockCount();
    const pending: Promise<unknown>[] = [];
    try {
      const deleteTask = track(input.deleteOperation());
      pending.push(deleteTask.outcome);
      const deleteWaiter = await waitForBlockedBackend(blocker.pid, 'direct hard-delete queued on its target row', deleteTask.isSettled);
      expect(deleteWaiter.wait_event_type).toBe('Lock');
      expect(deleteWaiter.query?.toLowerCase()).toContain(input.deleteQuery.toLowerCase());

      const mutationTask = track(input.mutationOperation());
      pending.push(mutationTask.outcome);
      const mutationWaiter = await waitForBlockedBackend(deleteWaiter.pid, 'Cart write queued behind direct hard-delete', mutationTask.isSettled);
      expect(mutationWaiter.wait_event_type).toBe('Lock');
      expect(mutationWaiter.query?.toLowerCase()).toContain(input.mutationQuery.toLowerCase());
      expect(mutationWaiter.blocking_pids.map(Number)).toContain(deleteWaiter.pid);

      const duringGet = await input.getOperation();
      await blocker.runner.commitTransaction();
      const deletion = await deleteTask.outcome;
      const mutation = await mutationTask.outcome;
      expect(await deadlockCount()).toBe(deadlocksBefore);
      return {
        deletion,
        mutation,
        duringGet,
      };
    } finally {
      if (blocker.runner.isTransactionActive) await blocker.runner.rollbackTransaction();
      await Promise.allSettled(pending);
      if (!blocker.runner.isReleased) await blocker.runner.release();
    }
  }

  async function runGetWhileDeleteQueued<TDelete, TGet>(input: {
    targetTable: 'products' | 'product_variants';
    targetId: string;
    deleteOperation: () => Promise<TDelete>;
    deleteQuery: string;
    getOperation: () => Promise<TGet>;
  }): Promise<{ deletion: TrackedOutcome<TDelete>; get: TGet }> {
    const blocker = await holdRowLock(input.targetTable, input.targetId);
    const deadlocksBefore = await deadlockCount();
    const deleteTask = track(input.deleteOperation());
    try {
      const deleteWaiter = await waitForBlockedBackend(blocker.pid, 'direct hard-delete queued before Cart GET', deleteTask.isSettled);
      expect(deleteWaiter.wait_event_type).toBe('Lock');
      expect(deleteWaiter.query?.toLowerCase()).toContain(input.deleteQuery.toLowerCase());
      const get = await input.getOperation();
      await blocker.runner.commitTransaction();
      const deletion = await deleteTask.outcome;
      expect(await deadlockCount()).toBe(deadlocksBefore);
      return { deletion, get };
    } finally {
      if (blocker.runner.isTransactionActive) await blocker.runner.rollbackTransaction();
      await deleteTask.outcome;
      if (!blocker.runner.isReleased) await blocker.runner.release();
    }
  }

  it('applies migrations once, re-runs as a no-op, and Cart rollback leaves other schema intact', async () => {
    const firstRun = await dataSource.runMigrations({ transaction: 'all' });
    expect(firstRun).toEqual([]);
    await expect(dataSource.query(`SELECT to_regclass('public.carts') AS table_name`)).resolves.toEqual([{ table_name: 'carts' }]);

    // Run this before tests create warehouse or movement rows. The additive
    // primary/cutover migration and inventory migration both have data guards.
    await dataSource.undoLastMigration({ transaction: 'all' });
    await dataSource.undoLastMigration({ transaction: 'all' });
    await dataSource.undoLastMigration({ transaction: 'all' });
    const tables = await dataSource.query(`
      SELECT to_regclass('public.carts') AS carts,
        to_regclass('public.cart_items') AS cart_items,
        to_regclass('public.users') AS users,
        to_regclass('public.product_variants') AS product_variants,
        to_regclass('public.warehouses') AS warehouses
    `) as Array<Record<string, string | null>>;
    expect(tables[0]).toEqual({ carts: null, cart_items: null, users: 'users', product_variants: 'product_variants', warehouses: null });

    const rerun = await dataSource.runMigrations({ transaction: 'all' });
    expect(rerun.map((migration) => migration.name)).toEqual([
      CreateCarts1796230000000.name,
      'CreateWarehousesAndInventory1796240000000',
      AddWarehousePrimaryAndSellerInventoryCutover1798444481000.name,
    ]);
  });

  it('defaults existing/new cutover and primary flags to false and enforces only one active primary per seller', async () => {
    const first = await createCatalogFixture();
    const second = await createCatalogFixture();
    const flags = await dataSource.query(
      'SELECT "inventory_cutover_completed" FROM "seller_profiles" WHERE "id"=ANY($1::uuid[]) ORDER BY "id"',
      [[first.sellerId, second.sellerId]],
    ) as Array<{ inventory_cutover_completed: boolean }>;
    expect(flags).toEqual([{ inventory_cutover_completed: false }, { inventory_cutover_completed: false }]);
    const inventory = new InventoryService(dataSource);
    await expect(inventory.previewLegacyStock(first.userId)).rejects.toBeInstanceOf(ConflictException);

    const primary = await createWarehouse(first.sellerId, 'Active primary', true);
    await expect(inventory.previewLegacyStock(first.userId)).resolves.toMatchObject({ warehouseId: primary });
    const inactivePrimary = randomUUID();
    await dataSource.query(`INSERT INTO "warehouses" ("id","seller_id","name","address","latitude","longitude","is_active","is_primary")
      VALUES ($1,$2,'Inactive primary','Address',41,69,false,true)`, [inactivePrimary, first.sellerId]);
    await expect(dataSource.query(`INSERT INTO "warehouses" ("seller_id","name","address","latitude","longitude","is_primary")
      VALUES ($1,'Duplicate primary','Address',41,69,true)`, [first.sellerId])).rejects.toMatchObject({ code: '23505' });
    const otherSellerPrimary = await createWarehouse(second.sellerId, 'Other seller primary', true);
    const warehouseFlags = await dataSource.query(
      'SELECT "id","is_primary","is_active" FROM "warehouses" WHERE "id"=ANY($1::uuid[]) ORDER BY "id"',
      [[primary, inactivePrimary, otherSellerPrimary]],
    ) as Array<{ id: string; is_primary: boolean; is_active: boolean }>;
    expect(warehouseFlags).toEqual([
      { id: primary, is_primary: true, is_active: true },
      { id: inactivePrimary, is_primary: true, is_active: false },
      { id: otherSellerPrimary, is_primary: true, is_active: true },
    ].sort((a, b) => a.id.localeCompare(b.id)));
  });

  it('completes an empty cutover only after an active primary Warehouse is present', async () => {
    const fixture = await createCatalogFixture();
    const primary = await createWarehouse(fixture.sellerId, 'Empty cutover primary', true);
    await dataSource.query('UPDATE "product_variants" SET "inventory_source"=\'warehouse\' WHERE "id"=$1', [fixture.variantId]);

    const inventory = new InventoryService(dataSource);
    await expect(inventory.migrateLegacyStock(fixture.userId, primary, [])).resolves.toMatchObject({
      warehouseId: primary, migratedCount: 0, cutoverCompleted: true, variants: [],
    });
    const profile = await dataSource.query(
      'SELECT "inventory_cutover_completed" FROM "seller_profiles" WHERE "id"=$1',
      [fixture.sellerId],
    ) as Array<{ inventory_cutover_completed: boolean }>;
    expect(profile).toEqual([{ inventory_cutover_completed: true }]);
    const movements = await dataSource.query(
      'SELECT count(*)::int AS count FROM "inventory_movements" WHERE "warehouse_id"=$1',
      [primary],
    ) as Array<{ count: number }>;
    expect(movements[0].count).toBe(0);
  });

  it('refuses additive Warehouse/cutover rollback after primary and completed cutover data exist', async () => {
    const fixture = await createCatalogFixture();
    const primary = await createWarehouse(fixture.sellerId, 'Rollback guarded primary', true);
    await dataSource.query('UPDATE "product_variants" SET "inventory_source"=\'warehouse\' WHERE "id"=$1', [fixture.variantId]);
    await new InventoryService(dataSource).migrateLegacyStock(fixture.userId, primary, []);

    await expect(dataSource.undoLastMigration({ transaction: 'all' }))
      .rejects.toThrow(/Cannot roll back warehouse primary\/cutover columns/);
    const retained = await dataSource.query(`SELECT s."inventory_cutover_completed",w."is_primary",
      to_regclass('public."UQ_warehouses_active_primary_per_seller"') AS "primary_index"
      FROM "seller_profiles" s JOIN "warehouses" w ON w."seller_id"=s."id"
      WHERE s."id"=$1 AND w."id"=$2`, [fixture.sellerId, primary]) as Array<{
        inventory_cutover_completed: boolean; is_primary: boolean; primary_index: string | null;
      }>;
    expect(retained).toEqual([{ inventory_cutover_completed: true, is_primary: true, primary_index: '"UQ_warehouses_active_primary_per_seller"' }]);
  });

  it('creates one inactive primary Warehouse atomically with a seller application and updates it on rejected resubmission', async () => {
    const userId = await createUserOnly();
    const sellers = new SellersService(dataSource.getRepository(SellerProfile), dataSource);
    const application = {
      businessName: 'P1 Integration Seller',
      warehouse: { name: 'First warehouse', address: 'First address', latitude: 41.3111, longitude: 69.2797 },
    };
    const created = await sellers.applyForProfile(userId, application as never);
    const rows = await dataSource.query(`SELECT s."id" AS "seller_id",s."approval_status",s."inventory_cutover_completed",
      w."id" AS "warehouse_id",w."name",w."address",w."latitude",w."longitude",w."is_primary",w."is_active"
      FROM "seller_profiles" s JOIN "warehouses" w ON w."seller_id"=s."id" WHERE s."user_id"=$1`, [userId]) as Array<{
        seller_id: string; approval_status: string; inventory_cutover_completed: boolean;
        warehouse_id: string; name: string; address: string; latitude: string; longitude: string;
        is_primary: boolean; is_active: boolean;
      }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      seller_id: created.id,
      approval_status: 'pending',
      inventory_cutover_completed: false,
      name: 'First warehouse',
      address: 'First address',
      is_primary: true,
      is_active: false,
    });
    expect(Number(rows[0].latitude)).toBeCloseTo(41.3111, 4);
    expect(Number(rows[0].longitude)).toBeCloseTo(69.2797, 4);

    await dataSource.query('UPDATE "seller_profiles" SET "approval_status"=\'rejected\' WHERE "id"=$1', [created.id]);
    const resubmitted = await sellers.applyForProfile(userId, {
      businessName: 'Updated P1 Integration Seller',
      warehouse: { name: 'Updated warehouse', address: 'Updated address', latitude: 42, longitude: 70 },
    } as never);
    const updated = await dataSource.query('SELECT "id","seller_id","name","address","latitude","longitude","is_primary","is_active" FROM "warehouses" WHERE "seller_id"=$1', [created.id]) as Array<{
      id: string; seller_id: string; name: string; address: string; latitude: string; longitude: string;
      is_primary: boolean; is_active: boolean;
    }>;
    expect(resubmitted.businessName).toBe('Updated P1 Integration Seller');
    expect(updated).toHaveLength(1);
    expect(updated[0]).toMatchObject({
      id: rows[0].warehouse_id, seller_id: created.id, name: 'Updated warehouse', address: 'Updated address',
      is_primary: true, is_active: false,
    });
    expect(Number(updated[0].latitude)).toBe(42);
    expect(Number(updated[0].longitude)).toBe(70);
  });

  it('switches primary Warehouse under SellerProfile and sorted Warehouse locks', async () => {
    const fixture = await createCatalogFixture();
    const previous = await createWarehouse(fixture.sellerId, 'Previous primary', true);
    const next = await createWarehouse(fixture.sellerId, 'Next primary');
    await dataSource.query('UPDATE "warehouses" SET "is_primary"=true WHERE "id"=$1', [previous]);

    const inventory = new InventoryService(dataSource);
    await expect(inventory.adminUpdateWarehouse(next, { isPrimary: true, isActive: true }))
      .resolves.toMatchObject({ id: next, sellerId: fixture.sellerId, isPrimary: true, isActive: true });
    const rows = await dataSource.query(
      'SELECT "id","is_primary","is_active" FROM "warehouses" WHERE "id"=ANY($1::uuid[]) ORDER BY "id"',
      [[previous, next]],
    ) as Array<{ id: string; is_primary: boolean; is_active: boolean }>;
    expect(rows).toEqual([
      { id: previous, is_primary: false, is_active: true },
      { id: next, is_primary: true, is_active: true },
    ].sort((a, b) => a.id.localeCompare(b.id)));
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

  it('deterministically lets Cart POST finish before a waiting Variant price update', async () => {
    const fixture = await createCatalogFixture({ stock: 30 });
    const before = await deadlockCount();
    const result = await runLockOrderedRace({
      blockerTable: 'products',
      blockerId: fixture.productId,
      firstOperation: () => request(app.getHttpServer()).post('/cart/items').set(auth(fixture.userId))
        .send({ variantId: fixture.variantId, quantity: 1 }),
      firstWaitQuery: 'from "products"',
      secondOperation: () => productsService().updateVariantPrice(fixture.userId, fixture.productId, fixture.variantId, { priceUzs: 2500 }),
      secondWaitQuery: 'seller_profiles',
    });

    expect(result.first.status).toBe(201);
    expect(result.first.body.items[0]).toMatchObject({ quantity: 1, unitPriceUzs: 1750, available: true });
    expect(result.second).toMatchObject({ priceUzs: 2500 });
    const rows = await dataSource.query('SELECT price_uzs FROM "product_variants" WHERE id=$1', [fixture.variantId]) as Array<{ price_uzs: number }>;
    expect(Number(rows[0].price_uzs)).toBe(2500);
    expect(await cartRows(fixture.userId)).toEqual([{ variant_id: fixture.variantId, quantity: 1 }]);
    const cart = await request(app.getHttpServer()).get('/cart').set(auth(fixture.userId)).expect(200);
    expect(cart.body.items[0]).toMatchObject({ unitPriceUzs: 2500, available: true });
    expect(await deadlockCount()).toBe(before);
  });

  it('deterministically lets a Variant price update finish before a waiting Cart POST', async () => {
    const fixture = await createCatalogFixture({ stock: 30 });
    const before = await deadlockCount();
    const result = await runLockOrderedRace({
      blockerTable: 'categories',
      blockerId: fixture.categoryId,
      firstOperation: () => productsService().updateVariantPrice(fixture.userId, fixture.productId, fixture.variantId, { priceUzs: 2500 }),
      firstWaitQuery: 'from categories',
      secondOperation: () => request(app.getHttpServer()).post('/cart/items').set(auth(fixture.userId))
        .send({ variantId: fixture.variantId, quantity: 1 }),
      secondWaitQuery: 'seller_profiles',
    });

    expect(result.first).toMatchObject({ priceUzs: 2500 });
    expect(result.second.status).toBe(201);
    expect(result.second.body.items[0]).toMatchObject({ quantity: 1, unitPriceUzs: 2500, available: true });
    const rows = await dataSource.query('SELECT price_uzs FROM "product_variants" WHERE id=$1', [fixture.variantId]) as Array<{ price_uzs: number }>;
    expect(Number(rows[0].price_uzs)).toBe(2500);
    expect(await cartRows(fixture.userId)).toEqual([{ variant_id: fixture.variantId, quantity: 1 }]);
    const cart = await request(app.getHttpServer()).get('/cart').set(auth(fixture.userId)).expect(200);
    expect(cart.body.items[0]).toMatchObject({ unitPriceUzs: 2500, available: true });
    expect(await deadlockCount()).toBe(before);
  });

  it('deterministically lets Cart PATCH finish before an approved Variant archive revision', async () => {
    const fixture = await createCatalogFixture({ stock: 30 });
    const { service, revisionId } = await createVariantArchiveRevision(fixture);
    await request(app.getHttpServer()).post('/cart/items').set(auth(fixture.userId))
      .send({ variantId: fixture.variantId, quantity: 1 }).expect(201);
    const before = await deadlockCount();
    const result = await runLockOrderedRace({
      blockerTable: 'products',
      blockerId: fixture.productId,
      firstOperation: () => request(app.getHttpServer()).patch(`/cart/items/${fixture.variantId}`).set(auth(fixture.userId))
        .send({ quantity: 2 }),
      firstWaitQuery: 'from "products"',
      secondOperation: () => service.approveRevision(revisionId, fixture.userId),
      secondWaitQuery: 'seller_profiles',
    });

    expect(result.first.status).toBe(200);
    expect(result.first.body.items[0]).toMatchObject({ quantity: 2, available: true });
    expect(result.second).toMatchObject({ status: 'approved' });
    const archived = await dataSource.query('SELECT is_archived FROM "product_variants" WHERE id=$1', [fixture.variantId]) as Array<{ is_archived: boolean }>;
    expect(archived[0].is_archived).toBe(true);
    expect(await cartRows(fixture.userId)).toEqual([{ variant_id: fixture.variantId, quantity: 2 }]);
    const cart = await request(app.getHttpServer()).get('/cart').set(auth(fixture.userId)).expect(200);
    expect(cart.body.items[0]).toMatchObject({ quantity: 2, available: false, unavailableReason: 'variant_unavailable' });
    expect(await deadlockCount()).toBe(before);
  });

  it('deterministically lets a Variant archive revision finish before Cart PATCH', async () => {
    const fixture = await createCatalogFixture({ stock: 30 });
    const { service, revisionId } = await createVariantArchiveRevision(fixture);
    await request(app.getHttpServer()).post('/cart/items').set(auth(fixture.userId))
      .send({ variantId: fixture.variantId, quantity: 1 }).expect(201);
    const before = await deadlockCount();
    const result = await runLockOrderedRace({
      blockerTable: 'products',
      blockerId: fixture.productId,
      firstOperation: () => service.approveRevision(revisionId, fixture.userId),
      firstWaitQuery: 'from products',
      secondOperation: () => request(app.getHttpServer()).patch(`/cart/items/${fixture.variantId}`).set(auth(fixture.userId))
        .send({ quantity: 2 }),
      secondWaitQuery: 'seller_profiles',
    });

    expect(result.first).toMatchObject({ status: 'approved' });
    expect(result.second.status).toBe(409);
    const archived = await dataSource.query('SELECT is_archived FROM "product_variants" WHERE id=$1', [fixture.variantId]) as Array<{ is_archived: boolean }>;
    expect(archived[0].is_archived).toBe(true);
    expect(await cartRows(fixture.userId)).toEqual([{ variant_id: fixture.variantId, quantity: 1 }]);
    const cart = await request(app.getHttpServer()).get('/cart').set(auth(fixture.userId)).expect(200);
    expect(cart.body.items[0]).toMatchObject({ quantity: 1, available: false, unavailableReason: 'variant_unavailable' });
    expect(await deadlockCount()).toBe(before);
  });

  it('approves a pre-cutover revision after the real cutover without creating legacy stock', async () => {
    const fixture = await createCatalogFixture({ stock: 12 });
    const { service, revisionId } = await createNewVariantRevision(fixture);
    const stagedRows = await dataSource.query(
      'SELECT snapshot FROM "product_revisions" WHERE id=$1', [revisionId],
    ) as Array<{ snapshot: { variants: Array<{ id: string | null; inventorySource?: string; stock: number }> } }>;
    const stagedNewVariant = stagedRows[0]?.snapshot.variants.find((item) => item.id === null);
    expect(stagedNewVariant).toMatchObject({ inventorySource: 'legacy', stock: 0 });

    const warehouseId = await completeLegacyCutover(fixture);
    await expect(service.approveRevision(revisionId, fixture.userId)).resolves.toMatchObject({ status: 'approved' });

    const insertedRows = await dataSource.query(
      'SELECT id, inventory_source, stock FROM "product_variants" WHERE product_id=$1 AND id<>$2',
      [fixture.productId, fixture.variantId],
    ) as Array<{ id: string; inventory_source: string; stock: number }>;
    expect(insertedRows).toHaveLength(1);
    expect(insertedRows[0]).toMatchObject({ inventory_source: 'warehouse', stock: 0 });
    const balances = await dataSource.query(
      'SELECT count(*)::int AS count FROM "warehouse_inventories" WHERE warehouse_id=$1 AND variant_id=$2',
      [warehouseId, insertedRows[0]?.id],
    ) as Array<{ count: number }>;
    expect(balances[0]?.count).toBe(0);
    const sellerRows = await dataSource.query(
      'SELECT inventory_cutover_completed FROM "seller_profiles" WHERE id=$1', [fixture.sellerId],
    ) as Array<{ inventory_cutover_completed: boolean }>;
    expect(sellerRows[0]?.inventory_cutover_completed).toBe(true);
  });

  it('rejects a post-cutover revision with nonzero new-variant stock without applying any snapshot changes', async () => {
    const fixture = await createCatalogFixture({ stock: 12 });
    const { service, revisionId } = await createNewVariantRevision(fixture, 3);
    await completeLegacyCutover(fixture);

    await expect(service.approveRevision(revisionId, fixture.userId)).rejects.toBeInstanceOf(ConflictException);
    const revisionRows = await dataSource.query(
      'SELECT status FROM "product_revisions" WHERE id=$1', [revisionId],
    ) as Array<{ status: string }>;
    const productRows = await dataSource.query(
      'SELECT name FROM "products" WHERE id=$1', [fixture.productId],
    ) as Array<{ name: string }>;
    const variantRows = await dataSource.query(
      'SELECT count(*)::int AS count FROM "product_variants" WHERE product_id=$1', [fixture.productId],
    ) as Array<{ count: number }>;
    expect(revisionRows[0]?.status).toBe('pending_review');
    expect(productRows[0]?.name).toBe('Cart Test Product');
    expect(variantRows[0]?.count).toBe(1);
  });

  it('rechecks cutover after waiting for the SellerProfile lock during revision approval', async () => {
    const fixture = await createCatalogFixture({ stock: 12 });
    const { service, revisionId } = await createNewVariantRevision(fixture);
    const blocker = await holdRowLock('seller_profiles', fixture.sellerId);
    const pending: Promise<unknown>[] = [];
    try {
      const approval = track(service.approveRevision(revisionId, fixture.userId));
      pending.push(approval.outcome);
      const waiter = await waitForBlockedBackend(blocker.pid, 'revision approval at SellerProfile', approval.isSettled);
      expect(waiter.wait_event_type).toBe('Lock');
      expect(waiter.query?.toLowerCase()).toContain('from seller_profiles');

      await blocker.runner.query(
        'UPDATE "seller_profiles" SET "inventory_cutover_completed"=true WHERE "id"=$1',
        [fixture.sellerId],
      );
      await blocker.runner.commitTransaction();
      await expect(trackedValue(approval)).resolves.toMatchObject({ status: 'approved' });

      const insertedRows = await dataSource.query(
        'SELECT inventory_source, stock FROM "product_variants" WHERE product_id=$1 AND id<>$2',
        [fixture.productId, fixture.variantId],
      ) as Array<{ inventory_source: string; stock: number }>;
      expect(insertedRows).toEqual([{ inventory_source: 'warehouse', stock: 0 }]);
    } finally {
      if (blocker.runner.isTransactionActive) await blocker.runner.rollbackTransaction();
      await Promise.allSettled(pending);
      if (!blocker.runner.isReleased) await blocker.runner.release();
    }
  });

  it('deterministically lets Cart POST finish before Product suspend', async () => {
    const fixture = await createCatalogFixture({ stock: 30 });
    const revisions = productRevisionsService();
    const before = await deadlockCount();
    const result = await runLockOrderedRace({
      blockerTable: 'products',
      blockerId: fixture.productId,
      firstOperation: () => request(app.getHttpServer()).post('/cart/items').set(auth(fixture.userId))
        .send({ variantId: fixture.variantId, quantity: 1 }),
      firstWaitQuery: 'from "products"',
      secondOperation: () => revisions.suspendProduct(fixture.productId, fixture.userId),
      secondWaitQuery: 'seller_profiles',
    });

    expect(result.first.status).toBe(201);
    expect(result.first.body.items[0]).toMatchObject({ quantity: 1, available: true });
    expect(result.second).toMatchObject({ status: 'suspended' });
    const product = await dataSource.query('SELECT status FROM "products" WHERE id=$1', [fixture.productId]) as Array<{ status: string }>;
    expect(product[0].status).toBe('suspended');
    expect(await cartRows(fixture.userId)).toEqual([{ variant_id: fixture.variantId, quantity: 1 }]);
    const cart = await request(app.getHttpServer()).get('/cart').set(auth(fixture.userId)).expect(200);
    expect(cart.body.items[0]).toMatchObject({ quantity: 1, available: false, unavailableReason: 'product_unavailable' });
    expect(await deadlockCount()).toBe(before);
  });

  it('deterministically lets Product suspend finish before a waiting Cart POST', async () => {
    const fixture = await createCatalogFixture({ stock: 30 });
    const revisions = productRevisionsService();
    const before = await deadlockCount();
    const result = await runLockOrderedRace({
      blockerTable: 'products',
      blockerId: fixture.productId,
      firstOperation: () => revisions.suspendProduct(fixture.productId, fixture.userId),
      firstWaitQuery: 'from products',
      secondOperation: () => request(app.getHttpServer()).post('/cart/items').set(auth(fixture.userId))
        .send({ variantId: fixture.variantId, quantity: 1 }),
      secondWaitQuery: 'seller_profiles',
    });

    expect(result.first).toMatchObject({ status: 'suspended' });
    expect(result.second.status).toBe(409);
    const product = await dataSource.query('SELECT status FROM "products" WHERE id=$1', [fixture.productId]) as Array<{ status: string }>;
    expect(product[0].status).toBe('suspended');
    expect(await cartRows(fixture.userId)).toEqual([]);
    const cart = await request(app.getHttpServer()).get('/cart').set(auth(fixture.userId)).expect(200);
    expect(cart.body.items).toEqual([]);
    expect(await deadlockCount()).toBe(before);
  });

  it('deterministically lets Cart POST finish before a waiting Category deactivate', async () => {
    const fixture = await createCatalogFixture({ stock: 30 });
    const categories = new CategoriesService(dataSource);
    const before = await deadlockCount();
    const result = await runLockOrderedRace({
      blockerTable: 'products',
      blockerId: fixture.productId,
      firstOperation: () => request(app.getHttpServer()).post('/cart/items').set(auth(fixture.userId))
        .send({ variantId: fixture.variantId, quantity: 1 }),
      firstWaitQuery: 'from "products"',
      secondOperation: () => categories.archiveCategory(fixture.categoryId),
      secondWaitQuery: 'from categories',
    });

    expect(result.first.status).toBe(201);
    expect(result.first.body.items[0]).toMatchObject({ quantity: 1, available: true });
    expect(result.second).toBeUndefined();
    const category = await dataSource.query('SELECT is_active FROM "categories" WHERE id=$1', [fixture.categoryId]) as Array<{ is_active: boolean }>;
    expect(category[0].is_active).toBe(false);
    expect(await cartRows(fixture.userId)).toEqual([{ variant_id: fixture.variantId, quantity: 1 }]);
    const cart = await request(app.getHttpServer()).get('/cart').set(auth(fixture.userId)).expect(200);
    expect(cart.body.items[0]).toMatchObject({ quantity: 1, available: false, unavailableReason: 'category_unavailable' });
    expect(await deadlockCount()).toBe(before);
  });

  it('deterministically lets Category deactivate finish before a waiting Cart POST', async () => {
    const fixture = await createCatalogFixture({ stock: 30 });
    const categories = new CategoriesService(dataSource);
    const before = await deadlockCount();
    const result = await runLockOrderedRace({
      blockerTable: 'categories',
      blockerId: fixture.categoryId,
      firstOperation: () => categories.archiveCategory(fixture.categoryId),
      firstWaitQuery: 'from categories',
      secondOperation: () => request(app.getHttpServer()).post('/cart/items').set(auth(fixture.userId))
        .send({ variantId: fixture.variantId, quantity: 1 }),
      secondWaitQuery: 'from categories',
    });

    expect(result.first).toBeUndefined();
    expect(result.second.status).toBe(409);
    const category = await dataSource.query('SELECT is_active FROM "categories" WHERE id=$1', [fixture.categoryId]) as Array<{ is_active: boolean }>;
    expect(category[0].is_active).toBe(false);
    expect(await cartRows(fixture.userId)).toEqual([]);
    const cart = await request(app.getHttpServer()).get('/cart').set(auth(fixture.userId)).expect(200);
    expect(cart.body.items).toEqual([]);
    expect(await deadlockCount()).toBe(before);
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
    const results = await runLockOrderedRace({
      blockerTable: 'products',
      blockerId: fixture.productId,
      firstOperation: () => inventory.adjustInventory(fixture.userId, warehouseId, {
        variantId: fixture.variantId, quantityDelta: 2, reason: 'parallel adjustment', idempotencyKey: `adjust-${randomUUID()}`,
      }),
      firstWaitQuery: 'from products',
      secondOperation: () => productsService().updateVariantPrice(fixture.userId, fixture.productId, fixture.variantId, { priceUzs: 3100 }),
      secondWaitQuery: 'from categories',
    });
    expect(results.first.quantity).toBe(12);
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
    const results = await runInventoryBalanceRace({
      warehouseId: source,
      variantId: fixture.variantId,
      firstOperation: () => inventory.transferInventory(fixture.userId, source, {
        destinationWarehouseId: destination, variantId: fixture.variantId, quantity: 4, reason: 'parallel transfer', idempotencyKey: `transfer-${randomUUID()}`,
      }),
      secondOperation: () => inventory.adjustInventory(fixture.userId, source, {
        variantId: fixture.variantId, quantityDelta: 2, reason: 'parallel adjustment', idempotencyKey: `adjust-${randomUUID()}`,
      }),
      secondWaitQuery: 'from "warehouses" w',
    });
    expect('value' in results.first).toBe(true);
    expect('value' in results.second).toBe(true);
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

  const hardDeleteTargets = [
    { name: 'Product', table: 'products' as const, sqlState: '23503' },
    { name: 'ProductVariant', table: 'product_variants' as const, sqlState: 'P0001' },
  ] as const;
  const cartWrites = [
    { name: 'POST', query: 'insert into "cart_items"', duringQuantity: 0, finalQuantity: 1 },
    { name: 'PATCH', query: 'update "cart_items"', duringQuantity: 1, finalQuantity: 2 },
  ] as const;

  for (const target of hardDeleteTargets) {
    for (const write of cartWrites) {
      it(`DB constraint: Cart ${write.name} locks first, then direct ${target.name} hard-delete is rejected`, async () => {
        const fixture = await createCatalogFixture();
        const token = auth(fixture.userId);
        const targetId = target.table === 'products' ? fixture.productId : fixture.variantId;
        if (write.name === 'PATCH') {
          await request(app.getHttpServer()).post('/cart/items').set(token)
            .send({ variantId: fixture.variantId, quantity: 1 }).expect(201);
        }
        const mutationOperation = () => write.name === 'POST'
          ? request(app.getHttpServer()).post('/cart/items').set(token).send({ variantId: fixture.variantId, quantity: 1 })
          : request(app.getHttpServer()).patch(`/cart/items/${fixture.variantId}`).set(token).send({ quantity: 2 });
        const deleteOperation = () => dataSource.query(`DELETE FROM "${target.table}" WHERE "id"=$1`, [targetId]);
        const result = await runCartMutationFirstDeleteRace({
          targetTable: target.table,
          targetId,
          variantId: fixture.variantId,
          mutationOperation,
          mutationQuery: write.query,
          deleteOperation,
          deleteQuery: `DELETE FROM "${target.table}"`,
          getOperation: () => request(app.getHttpServer()).get('/cart').set(token),
        });

        expectPostgresError(result.deletion, target.sqlState);
        expect('value' in result.mutation).toBe(true);
        if (!('value' in result.mutation)) throw new Error('Expected Cart mutation to finish before the direct delete rejection');
        expect((result.mutation.value as { status: number }).status).toBe(write.name === 'POST' ? 201 : 200);
        expect((result.duringGet as { status: number }).status).toBe(200);
        const duringItems = (result.duringGet as { body: { items: Array<{ variantId: string; quantity: number }> } }).body.items;
        expect(duringItems.map((item) => item.quantity)).toEqual(write.name === 'POST' ? [] : [write.duringQuantity]);

        const targetRows = await dataSource.query(`SELECT count(*)::int AS count FROM "${target.table}" WHERE "id"=$1`, [targetId]) as Array<{ count: number }>;
        expect(targetRows[0].count).toBe(1);
        expect(await cartRows(fixture.userId)).toEqual([{ variant_id: fixture.variantId, quantity: write.finalQuantity }]);
        const finalGet = await request(app.getHttpServer()).get('/cart').set(token).expect(200);
        expect(finalGet.body.items).toHaveLength(1);
        expect(finalGet.body.items[0]).toMatchObject({ variantId: fixture.variantId, quantity: write.finalQuantity, available: true });
      });

      it(`DB constraint: direct ${target.name} hard-delete queues first, then Cart ${write.name} waits and succeeds`, async () => {
        const fixture = await createCatalogFixture();
        const token = auth(fixture.userId);
        const targetId = target.table === 'products' ? fixture.productId : fixture.variantId;
        if (write.name === 'PATCH') {
          await request(app.getHttpServer()).post('/cart/items').set(token)
            .send({ variantId: fixture.variantId, quantity: 1 }).expect(201);
        }
        const mutationOperation = () => write.name === 'POST'
          ? request(app.getHttpServer()).post('/cart/items').set(token).send({ variantId: fixture.variantId, quantity: 1 })
          : request(app.getHttpServer()).patch(`/cart/items/${fixture.variantId}`).set(token).send({ quantity: 2 });
        const deleteOperation = () => dataSource.query(`DELETE FROM "${target.table}" WHERE "id"=$1`, [targetId]);
        const result = await runDeleteQueuedFirstRace({
          targetTable: target.table,
          targetId,
          deleteOperation,
          deleteQuery: `DELETE FROM "${target.table}"`,
          mutationOperation,
          mutationQuery: `FROM "${target.table}"`,
          getOperation: () => request(app.getHttpServer()).get('/cart').set(token),
        });

        expectPostgresError(result.deletion, target.sqlState);
        expect('value' in result.mutation).toBe(true);
        if (!('value' in result.mutation)) throw new Error('Expected Cart mutation to continue after the direct delete rejection');
        expect((result.mutation.value as { status: number }).status).toBe(write.name === 'POST' ? 201 : 200);
        expect((result.duringGet as { status: number }).status).toBe(200);
        const duringItems = (result.duringGet as { body: { items: Array<{ variantId: string; quantity: number }> } }).body.items;
        expect(duringItems.map((item) => item.quantity)).toEqual(write.name === 'POST' ? [] : [write.duringQuantity]);

        const targetRows = await dataSource.query(`SELECT count(*)::int AS count FROM "${target.table}" WHERE "id"=$1`, [targetId]) as Array<{ count: number }>;
        expect(targetRows[0].count).toBe(1);
        expect(await cartRows(fixture.userId)).toEqual([{ variant_id: fixture.variantId, quantity: write.finalQuantity }]);
        const finalGet = await request(app.getHttpServer()).get('/cart').set(token).expect(200);
        expect(finalGet.body.items).toHaveLength(1);
        expect(finalGet.body.items[0]).toMatchObject({ variantId: fixture.variantId, quantity: write.finalQuantity, available: true });
      });
    }

    it(`DB constraint: Cart GET remains nonblocking while direct ${target.name} hard-delete is queued`, async () => {
      const fixture = await createCatalogFixture();
      const token = auth(fixture.userId);
      const targetId = target.table === 'products' ? fixture.productId : fixture.variantId;
      await request(app.getHttpServer()).post('/cart/items').set(token)
        .send({ variantId: fixture.variantId, quantity: 1 }).expect(201);
      const result = await runGetWhileDeleteQueued({
        targetTable: target.table,
        targetId,
        deleteOperation: () => dataSource.query(`DELETE FROM "${target.table}" WHERE "id"=$1`, [targetId]),
        deleteQuery: `DELETE FROM "${target.table}"`,
        getOperation: () => request(app.getHttpServer()).get('/cart').set(token),
      });
      expectPostgresError(result.deletion, target.sqlState);
      expect((result.get as { status: number }).status).toBe(200);
      expect((result.get as { body: { items: Array<{ variantId: string; quantity: number }> } }).body.items)
        .toEqual([expect.objectContaining({ variantId: fixture.variantId, quantity: 1, available: true })]);
      const targetRows = await dataSource.query(`SELECT count(*)::int AS count FROM "${target.table}" WHERE "id"=$1`, [targetId]) as Array<{ count: number }>;
      expect(targetRows[0].count).toBe(1);
      expect(await cartRows(fixture.userId)).toEqual([{ variant_id: fixture.variantId, quantity: 1 }]);
      const afterDelete = await request(app.getHttpServer()).get('/cart').set(token).expect(200);
      expect(afterDelete.body.items).toMatchObject([{ variantId: fixture.variantId, quantity: 1, available: true }]);
    });
  }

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
    const unchangedQuantity = await request(app.getHttpServer()).patch(`/cart/items/${activeFixture.variantId}`).set(auth(activeFixture.userId))
      .send({ quantity: 3 }).expect(200);
    expect(unchangedQuantity.body.items[0]).toMatchObject({
      quantity: 3, available: false, unavailableReason: 'insufficient_stock',
    });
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

  it('locks the balance row for parallel adjustments and preserves both ledger updates', async () => {
    const fixture = await createCatalogFixture();
    await dataSource.query('UPDATE "product_variants" SET "inventory_source"=\'warehouse\' WHERE "id"=$1', [fixture.variantId]);
    const warehouseId = await createWarehouse(fixture.sellerId);
    await dataSource.query('INSERT INTO "warehouse_inventories" ("warehouse_id","variant_id","on_hand_quantity") VALUES ($1,$2,0)', [warehouseId, fixture.variantId]);
    const service = new InventoryService(dataSource);
    const before = await deadlockCount();
    const results = await runInventoryBalanceRace({
      warehouseId,
      variantId: fixture.variantId,
      firstOperation: () => service.adjustInventory(fixture.userId, warehouseId, {
        variantId: fixture.variantId, quantityDelta: 5, reason: 'receipt one', idempotencyKey: `adjust-${randomUUID()}`,
      }),
      secondOperation: () => service.adjustInventory(fixture.userId, warehouseId, {
        variantId: fixture.variantId, quantityDelta: 7, reason: 'receipt two', idempotencyKey: `adjust-${randomUUID()}`,
      }),
      secondWaitQuery: 'from "warehouses" w',
    });
    expect('value' in results.first).toBe(true);
    expect('value' in results.second).toBe(true);
    if (!('value' in results.first) || !('value' in results.second)) throw new Error('Expected both Inventory adjustments to commit');
    expect(results.first.value.quantity).toBe(5);
    expect(results.second.value.quantity).toBe(12);
    expect(await deadlockCount()).toBe(before);
    await expect(service.adjustInventory(fixture.userId, warehouseId, { variantId: fixture.variantId, quantityDelta: -99, reason: 'too much', idempotencyKey: 'adjust-pg-0003' }))
      .rejects.toBeInstanceOf(ConflictException);
    const balances = await dataSource.query('SELECT "on_hand_quantity" FROM "warehouse_inventories" WHERE "warehouse_id"=$1 AND "variant_id"=$2', [warehouseId, fixture.variantId]) as Array<{ on_hand_quantity: number }>;
    const ledger = await dataSource.query('SELECT "quantity_before","quantity_delta","quantity_after" FROM "inventory_movements" WHERE "warehouse_id"=$1 ORDER BY "quantity_before"', [warehouseId]) as Array<{ quantity_before: number; quantity_delta: number; quantity_after: number }>;
    expect(balances).toEqual([{ on_hand_quantity: 12 }]);
    expect(ledger).toEqual([
      { quantity_before: 0, quantity_delta: 5, quantity_after: 5 },
      { quantity_before: 5, quantity_delta: 7, quantity_after: 12 },
    ]);
  });

  it('rejects a transfer-out after a concurrent adjustment would leave insufficient stock', async () => {
    const fixture = await createCatalogFixture();
    await dataSource.query('UPDATE "product_variants" SET "inventory_source"=\'warehouse\' WHERE "id"=$1', [fixture.variantId]);
    const source = await createWarehouse(fixture.sellerId, 'Adjustment first source');
    const destination = await createWarehouse(fixture.sellerId, 'Adjustment first destination');
    const service = new InventoryService(dataSource);
    await service.adjustInventory(fixture.userId, source, { variantId: fixture.variantId, quantityDelta: 10, reason: 'opening', idempotencyKey: `opening-${randomUUID()}` });
    await dataSource.query('INSERT INTO "warehouse_inventories" ("warehouse_id","variant_id","on_hand_quantity") VALUES ($1,$2,0)', [destination, fixture.variantId]);
    const before = await deadlockCount();
    const results = await runInventoryBalanceRace({
      warehouseId: source,
      variantId: fixture.variantId,
      firstOperation: () => service.adjustInventory(fixture.userId, source, {
        variantId: fixture.variantId, quantityDelta: -5, reason: 'first decrease', idempotencyKey: `adjust-${randomUUID()}`,
      }),
      secondOperation: () => service.transferInventory(fixture.userId, source, {
        destinationWarehouseId: destination, variantId: fixture.variantId, quantity: 7, reason: 'competing transfer', idempotencyKey: `transfer-${randomUUID()}`,
      }),
      secondWaitQuery: 'from "warehouses" w',
    });
    expect('value' in results.first).toBe(true);
    expect('error' in results.second).toBe(true);
    if ('error' in results.second) expect(results.second.error).toBeInstanceOf(ConflictException);
    expect(await deadlockCount()).toBe(before);
    const balances = await dataSource.query('SELECT "warehouse_id","on_hand_quantity" FROM "warehouse_inventories" WHERE "warehouse_id"=ANY($1::uuid[]) ORDER BY "warehouse_id"', [[source, destination]]) as Array<{ warehouse_id: string; on_hand_quantity: number }>;
    expect(balances).toHaveLength(2);
    const balancesByWarehouse = new Map(balances.map((row) => [row.warehouse_id, row.on_hand_quantity]));
    expect(balancesByWarehouse.get(source)).toBe(5);
    expect(balancesByWarehouse.get(destination)).toBe(0);
    const movements = await dataSource.query('SELECT "movement_type","warehouse_id","quantity_delta" FROM "inventory_movements" WHERE "warehouse_id"=ANY($1::uuid[]) ORDER BY "created_at","id"', [[source, destination]]) as Array<{ movement_type: string; warehouse_id: string; quantity_delta: number }>;
    expect(movements).toHaveLength(2);
    expect(movements.every((row) => row.warehouse_id === source)).toBe(true);
    expect(movements.map((row) => row.quantity_delta).sort((a, b) => a - b)).toEqual([-5, 10]);
    await assertInventoryLedgerMatchesBalances(fixture.variantId, [source, destination]);
  });

  it('rejects a concurrent adjustment after transfer-out consumes the available stock', async () => {
    const fixture = await createCatalogFixture();
    await dataSource.query('UPDATE "product_variants" SET "inventory_source"=\'warehouse\' WHERE "id"=$1', [fixture.variantId]);
    const source = await createWarehouse(fixture.sellerId, 'Transfer first source');
    const destination = await createWarehouse(fixture.sellerId, 'Transfer first destination');
    const service = new InventoryService(dataSource);
    await service.adjustInventory(fixture.userId, source, { variantId: fixture.variantId, quantityDelta: 10, reason: 'opening', idempotencyKey: `opening-${randomUUID()}` });
    await dataSource.query('INSERT INTO "warehouse_inventories" ("warehouse_id","variant_id","on_hand_quantity") VALUES ($1,$2,0)', [destination, fixture.variantId]);
    const before = await deadlockCount();
    const results = await runInventoryBalanceRace({
      warehouseId: source,
      variantId: fixture.variantId,
      firstOperation: () => service.transferInventory(fixture.userId, source, {
        destinationWarehouseId: destination, variantId: fixture.variantId, quantity: 7, reason: 'first transfer', idempotencyKey: `transfer-${randomUUID()}`,
      }),
      secondOperation: () => service.adjustInventory(fixture.userId, source, {
        variantId: fixture.variantId, quantityDelta: -5, reason: 'competing decrease', idempotencyKey: `adjust-${randomUUID()}`,
      }),
      secondWaitQuery: 'from "warehouses" w',
    });
    expect('value' in results.first).toBe(true);
    expect('error' in results.second).toBe(true);
    if ('error' in results.second) expect(results.second.error).toBeInstanceOf(ConflictException);
    expect(await deadlockCount()).toBe(before);
    const balances = await dataSource.query('SELECT "warehouse_id","on_hand_quantity" FROM "warehouse_inventories" WHERE "warehouse_id"=ANY($1::uuid[]) ORDER BY "warehouse_id"', [[source, destination]]) as Array<{ warehouse_id: string; on_hand_quantity: number }>;
    expect(balances).toHaveLength(2);
    const balancesByWarehouse = new Map(balances.map((row) => [row.warehouse_id, row.on_hand_quantity]));
    expect(balancesByWarehouse.get(source)).toBe(3);
    expect(balancesByWarehouse.get(destination)).toBe(7);
    const movements = await dataSource.query('SELECT "movement_type","warehouse_id","quantity_delta" FROM "inventory_movements" WHERE "warehouse_id"=ANY($1::uuid[]) ORDER BY "created_at","id"', [[source, destination]]) as Array<{ movement_type: string; warehouse_id: string; quantity_delta: number }>;
    expect(movements).toHaveLength(3);
    expect(movements.filter((row) => row.movement_type === 'transfer_out')).toEqual([
      { movement_type: 'transfer_out', warehouse_id: source, quantity_delta: -7 },
    ]);
    expect(movements.filter((row) => row.movement_type === 'transfer_in')).toEqual([
      { movement_type: 'transfer_in', warehouse_id: destination, quantity_delta: 7 },
    ]);
    await assertInventoryLedgerMatchesBalances(fixture.variantId, [source, destination]);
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
    const results = await runInventoryBalanceRace({
      warehouseId: a,
      variantId: fixture.variantId,
      firstOperation: () => service.transferInventory(fixture.userId, a, {
        destinationWarehouseId: b, variantId: fixture.variantId, quantity: 6, reason: 'A to B', idempotencyKey: `transfer-${randomUUID()}`,
      }),
      secondOperation: () => service.transferInventory(fixture.userId, b, {
        destinationWarehouseId: a, variantId: fixture.variantId, quantity: 6, reason: 'B to A', idempotencyKey: `transfer-${randomUUID()}`,
      }),
      secondWaitQuery: 'from "warehouses" w',
    });
    expect('value' in results.first).toBe(true);
    expect('value' in results.second).toBe(true);
    if (!('value' in results.first) || !('value' in results.second)) throw new Error('Expected both opposite transfers to commit');
    const deadlocksAfter = await readDeadlocks();
    expect(deadlocksAfter - deadlocksBefore).toBe(0);
    const balanceRows = await dataSource.query('SELECT "warehouse_id","on_hand_quantity" FROM "warehouse_inventories" WHERE "warehouse_id"=ANY($1::uuid[])', [[a, b]]) as Array<{ warehouse_id: string; on_hand_quantity: number }>;
    expect(balanceRows.reduce((sum, row) => sum + row.on_hand_quantity, 0)).toBe(20);
    await assertInventoryLedgerMatchesBalances(fixture.variantId, [a, b]);
    const transferIds = [results.first.value.transferId, results.second.value.transferId];
    const movements = await dataSource.query('SELECT "movement_type","quantity_before","quantity_delta","quantity_after","transfer_id" FROM "inventory_movements" WHERE "transfer_id"=ANY($1::uuid[])', [transferIds]) as Array<{ movement_type: string; quantity_before: number; quantity_delta: number; quantity_after: number; transfer_id: string }>;
    expect(movements).toHaveLength(4);
    expect(movements.every((row) => row.quantity_before + row.quantity_delta === row.quantity_after)).toBe(true);
    for (const transferId of transferIds) {
      expect(movements.filter((row) => row.transfer_id === transferId).map((row) => row.movement_type).sort())
        .toEqual(['transfer_in', 'transfer_out']);
    }
    const replayKey = `transfer-replay-${randomUUID()}`;
    const repeated = await runAdvisoryLockRace({
      lockKey: `inventory-transfer:${replayKey}`,
      firstOperation: () => service.transferInventory(fixture.userId, a, {
        destinationWarehouseId: b, variantId: fixture.variantId, quantity: 2, reason: 'same request', idempotencyKey: replayKey,
      }),
      secondOperation: () => service.transferInventory(fixture.userId, a, {
        destinationWarehouseId: b, variantId: fixture.variantId, quantity: 2, reason: 'same request', idempotencyKey: replayKey,
      }),
    });
    expect('value' in repeated.first).toBe(true);
    expect('value' in repeated.second).toBe(true);
    if (!('value' in repeated.first) || !('value' in repeated.second)) throw new Error('Expected duplicate transfer request to replay');
    expect(repeated.first.value.transferId).toBe(repeated.second.value.transferId);
    const repeatedLedger = await dataSource.query('SELECT count(*)::int AS count FROM "inventory_movements" WHERE "transfer_id"=$1', [repeated.first.value.transferId]) as Array<{ count: number }>;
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
    const warehouseId = await createWarehouse(own.sellerId, 'Cutover primary', true);
    const nonPrimaryWarehouseId = await createWarehouse(own.sellerId, 'Non-primary warehouse');
    const service = new InventoryService(dataSource);
    const preview = await service.previewLegacyStock(own.userId);
    await expect(service.previewLegacyStock(own.userId, nonPrimaryWarehouseId)).rejects.toBeInstanceOf(ConflictException);
    expect(preview.variants.map((row: { variantId: string }) => row.variantId)).toContain(own.variantId);
    expect(preview.variants.map((row: { variantId: string }) => row.variantId)).not.toContain(foreign.variantId);
    const ownConfirmation = preview.variants
      .filter((row: { variantId: string }) => row.variantId === own.variantId)
      .map((row: { variantId: string; legacyStock: number }) => ({ variantId: row.variantId, legacyStock: Number(row.legacyStock) }));
    await expect(service.migrateLegacyStock(own.userId, nonPrimaryWarehouseId, ownConfirmation))
      .rejects.toBeInstanceOf(ConflictException);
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
    expect(results.every((row) => row.cutoverCompleted)).toBe(true);
    const cutover = await dataSource.query(
      'SELECT "inventory_cutover_completed" FROM "seller_profiles" WHERE "id"=$1',
      [own.sellerId],
    ) as Array<{ inventory_cutover_completed: boolean }>;
    expect(cutover).toEqual([{ inventory_cutover_completed: true }]);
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
    const warehouseId = await createWarehouse(fixture.sellerId, 'Cutover primary', true);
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
