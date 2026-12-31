import { randomUUID } from 'node:crypto';
import type { QueryRunner } from 'typeorm';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AddCheckoutScopedTargets1796250000000 } from '../src/database/migrations/1796250000000-AddCheckoutScopedTargets.js';
import { initializeCartTestDatabase } from './cart-test-data-source.js';

describe('Checkout M1 PostgreSQL targets', () => {
  let dataSource: DataSource;
  const migration = new AddCheckoutScopedTargets1796250000000();

  beforeAll(async () => {
    dataSource = await initializeCartTestDatabase();
  }, 60_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  async function isolate(runner: QueryRunner) {
    const schema = 'm1_' + randomUUID().replaceAll('-', '');
    await runner.query('CREATE SCHEMA "' + schema + '"');
    await runner.query('SET LOCAL search_path TO "' + schema + '", public');
    await runner.query('CREATE TABLE products (id uuid PRIMARY KEY,seller_id uuid NOT NULL)');
    await runner.query('CREATE TABLE product_variants (id uuid PRIMARY KEY,product_id uuid NOT NULL)');
    await runner.query('CREATE TABLE warehouses (id uuid PRIMARY KEY,seller_id uuid NOT NULL)');
    await runner.query('CREATE TABLE warehouse_inventories (warehouse_id uuid,variant_id uuid, UNIQUE (warehouse_id,variant_id))');
  }

  it('provides exact FK targets and refuses to drop a referenced target', async () => {
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await isolate(runner);
      await migration.up(runner);
      await runner.query(`CREATE TABLE "checkout_m1_fk_probe" (
        product_id uuid, seller_id uuid, variant_id uuid, warehouse_id uuid,
        FOREIGN KEY (product_id, seller_id) REFERENCES products(id, seller_id),
        FOREIGN KEY (variant_id, product_id) REFERENCES product_variants(id, product_id),
        FOREIGN KEY (warehouse_id, seller_id) REFERENCES warehouses(id, seller_id),
        FOREIGN KEY (warehouse_id, variant_id) REFERENCES warehouse_inventories(warehouse_id, variant_id)
      )`);
      await runner.query('SAVEPOINT before_m1_down');
      await expect(migration.down(runner)).rejects.toThrow();
      await runner.query('ROLLBACK TO SAVEPOINT before_m1_down');
      await runner.query('DROP TABLE "checkout_m1_fk_probe"');
      await migration.down(runner);
      const rows = await runner.query(
        `SELECT conname FROM pg_constraint WHERE conname = ANY($1::text[]) AND conrelid IN ('products'::regclass,'product_variants'::regclass,'warehouses'::regclass)`,
        [['UQ_products_id_seller_id', 'UQ_product_variants_id_product_id', 'UQ_warehouses_id_seller_id']],
      );
      expect(rows).toEqual([]);
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
    }
  });

  it('preserves an equivalent pre-existing unique target on rollback', async () => {
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await isolate(runner);
      await runner.query('ALTER TABLE products ADD CONSTRAINT "UQ_m1_existing_probe" UNIQUE (id, seller_id)');
      await migration.up(runner);
      await migration.down(runner);
      const rows = await runner.query(
        "SELECT conname FROM pg_constraint WHERE conrelid = 'products'::regclass AND conname = 'UQ_m1_existing_probe'",
      );
      expect(rows).toHaveLength(1);
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
    }
  });
});
