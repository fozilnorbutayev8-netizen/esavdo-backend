import { randomInt, randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InventoryService } from '../src/modules/inventory/inventory.service.js';
import { initializeCartTestDatabase } from './cart-test-data-source.js';

describe('Inventory PostgreSQL operations', () => {
  let dataSource: DataSource;
  let service: InventoryService;

  beforeAll(async () => {
    dataSource = await initializeCartTestDatabase();
    service = new InventoryService(dataSource);
  }, 60_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  async function seed() {
    const [userId, sellerId, categoryId, productId, variantId, warehouseA, warehouseB] =
      Array.from({ length: 7 }, () => randomUUID());
    const phone = `+99890${randomInt(1_000_000, 9_999_999)}`;
    await dataSource.query('INSERT INTO users (id, phone, "isActive") VALUES ($1,$2,true)', [userId, phone]);
    await dataSource.query(`INSERT INTO seller_profiles (id,user_id,business_name,approval_status,seller_status)
      VALUES ($1,$2,'Inventory Test','approved','active')`, [sellerId, userId]);
    await dataSource.query('INSERT INTO categories (id,is_active) VALUES ($1,true)', [categoryId]);
    await dataSource.query(`INSERT INTO products (id,seller_id,category_id,name,status)
      VALUES ($1,$2,$3,'Inventory Test','approved')`, [productId, sellerId, categoryId]);
    await dataSource.query(`INSERT INTO product_variants (id,product_id,name,sku,price_uzs,stock,inventory_source)
      VALUES ($1,$2,'Test',$3,100,5,'warehouse')`, [variantId, productId, `I-${variantId}`]);
    await dataSource.query(`INSERT INTO warehouses (id,seller_id,name,address,latitude,longitude)
      VALUES ($1,$3,'A','Test',41,69),($2,$3,'B','Test',41,69)`, [warehouseA, warehouseB, sellerId]);
    await dataSource.query(`INSERT INTO warehouse_inventories (warehouse_id,variant_id,on_hand_quantity)
      VALUES ($1,$2,5)`, [warehouseA, variantId]);
    return { userId, variantId, warehouseA, warehouseB };
  }

  it('replays a depleted adjustment without writing a second movement', async () => {
    const { userId, variantId, warehouseA } = await seed();
    const input = { variantId, quantityDelta: -5, reason: 'Count correction', idempotencyKey: randomUUID() };
    const first = await service.adjustInventory(userId, warehouseA, input);
    expect(first).toMatchObject({ quantity: 0 });
    await expect(service.adjustInventory(userId, warehouseA, input)).resolves.toMatchObject({ quantity: 0, replayed: true });
    await expect(service.adjustInventory(userId, warehouseA, { ...input, reason: 'Different' })).rejects.toThrow(ConflictException);
    const rows = await dataSource.query('SELECT count(*)::int AS count FROM inventory_movements WHERE variant_id=$1', [variantId]);
    expect(rows[0].count).toBe(1);
  });

  it('replays a transfer after warehouse deactivation without duplicating movements', async () => {
    const { userId, variantId, warehouseA, warehouseB } = await seed();
    const input = { destinationWarehouseId: warehouseB, variantId, quantity: 3, reason: 'Rebalance', idempotencyKey: randomUUID() };
    const first = await service.transferInventory(userId, warehouseA, input);
    await dataSource.query('UPDATE warehouses SET is_active=false WHERE id=$1', [warehouseB]);
    await expect(service.transferInventory(userId, warehouseA, input)).resolves.toMatchObject({ transferId: first.transferId, replayed: true });
    const rows = await dataSource.query('SELECT count(*)::int AS count FROM inventory_movements WHERE variant_id=$1', [variantId]);
    expect(rows[0].count).toBe(2);
  });
});
