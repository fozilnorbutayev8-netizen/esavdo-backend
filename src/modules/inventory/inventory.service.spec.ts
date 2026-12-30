import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { InventoryService, haversineKm } from './inventory.service.js';

const warehouseA = '123e4567-e89b-42d3-a456-426614174000';
const warehouseB = '123e4567-e89b-42d3-a456-426614174001';
const variantId = '123e4567-e89b-42d3-a456-426614174002';
const productId = '123e4567-e89b-42d3-a456-426614174003';
const categoryId = '123e4567-e89b-42d3-a456-426614174004';

type MockVariant = {
  id: string;
  product_id: string;
  stock: number;
  inventory_source: 'legacy' | 'warehouse';
};

function mockVariantLockQueries(
  sql: string,
  variant: MockVariant,
  sellerId = 'seller-1',
): unknown[] | undefined {
  if (sql.includes('FROM products p JOIN product_variants v')) {
    return [{ product_id: variant.product_id, category_id: categoryId, seller_id: sellerId }];
  }
  if (sql.includes('WITH RECURSIVE category_chain')) return [{ id: categoryId }];
  if (sql.includes('FROM categories') && sql.includes('ORDER BY id FOR UPDATE')) {
    return [{ id: categoryId, parent_id: null, is_active: true }];
  }
  if (sql.includes('SELECT id,category_id,seller_id FROM products WHERE id=$1 FOR UPDATE')) {
    return [{ id: variant.product_id, category_id: categoryId, seller_id: sellerId }];
  }
  if (sql.includes('SELECT "id","product_id","stock","inventory_source" FROM "product_variants" WHERE "id"=$1 FOR UPDATE')) {
    return [{ ...variant }];
  }
  return undefined;
}

describe('InventoryService', () => {
  it('calculates Haversine distance and returns zero for identical coordinates', () => {
    expect(haversineKm(41.3111, 69.2797, 41.3111, 69.2797)).toBe(0);
    expect(haversineKm(0, 0, 0, 1)).toBeGreaterThan(111);
    expect(haversineKm(0, 0, 0, 1)).toBeLessThan(112);
  });

  it('chooses the nearest warehouse that can satisfy the entire line, with priority and UUID tie breaks', async () => {
    const query = vi.fn(async (_sql: string, params: unknown[]) => {
      expect(params).toEqual(['variant-1', 4]);
      return [
        { warehouseId: 'b', name: 'priority second', latitude: 0, longitude: 1, priority: 0, quantity: 5 },
        { warehouseId: 'c', name: 'priority first', latitude: 0, longitude: 1, priority: 0, quantity: 4 },
        { warehouseId: 'a', name: 'nearer', latitude: 0, longitude: 0.1, priority: 99, quantity: 4 },
      ];
    });
    const service = new InventoryService({ query } as never);
    const selected = await service.selectWarehouses([{ variantId: 'variant-1', quantity: 4 }], 0, 0);
    expect(selected[0].warehouseId).toBe('a');

    const tied = new InventoryService({ query: vi.fn(async () => [
      { warehouseId: 'b', name: 'b', latitude: 0, longitude: 1, priority: 4, quantity: 4 },
      { warehouseId: 'c', name: 'c', latitude: 0, longitude: 1, priority: 1, quantity: 4 },
      { warehouseId: 'a', name: 'a', latitude: 0, longitude: 1, priority: 1, quantity: 4 },
    ]) } as never);
    await expect(tied.selectWarehouses([{ variantId: 'variant-1', quantity: 4 }], 0, 0))
      .resolves.toMatchObject([{ warehouseId: 'a' }]);
  });

  it('never splits one variant line and fails if no single active warehouse can fulfill it', async () => {
    const query = vi.fn(async () => [
      { warehouseId: 'a', name: 'a', latitude: 41, longitude: 69, priority: 0, quantity: 3 },
      { warehouseId: 'b', name: 'b', latitude: 42, longitude: 70, priority: 0, quantity: 3 },
    ]);
    const service = new InventoryService({ query } as never);
    await expect(service.selectWarehouses([{ variantId: 'variant-1', quantity: 5 }], 41, 69))
      .rejects.toThrow(ConflictException);
  });

  it('rejects missing/invalid buyer coordinates instead of inventing a distance', async () => {
    const query = vi.fn();
    const service = new InventoryService({ query } as never);
    await expect(service.selectWarehouses([{ variantId: 'variant-1', quantity: 1 }], Number.NaN, 10))
      .rejects.toThrow(BadRequestException);
    expect(query).not.toHaveBeenCalled();
  });

  it('rejects duplicate lines instead of making multiple assignments for one variant', async () => {
    const service = new InventoryService({ query: vi.fn() } as never);
    await expect(service.selectWarehouses([
      { variantId: 'v', quantity: 1 }, { variantId: 'v', quantity: 2 },
    ], 0, 0)).rejects.toThrow(BadRequestException);
  });

  it('scopes inventory lookup to the authenticated seller and hides a foreign warehouse', async () => {
    const seller = {
      id: 'seller-profile-1',
      userId: 'seller-user-1', approvalStatus: 'approved', sellerStatus: 'active', archivedAt: null,
    };
    const manager = { getRepository: vi.fn(() => ({ findOne: vi.fn().mockResolvedValue(seller) })) };
    const query = vi.fn().mockResolvedValue([]);
    const service = new InventoryService({ manager, query } as never);
    await expect(service.listSellerInventory('seller-user-1', 'foreign-warehouse', { page: 1, limit: 20 }))
      .rejects.toThrow(NotFoundException);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('w."seller_id"=$2'), ['foreign-warehouse', 'seller-profile-1']);
  });

  it('moves a seller-confirmed legacy balance once and replays the same confirmation without adding stock again', async () => {
    const variant: MockVariant & { seller_id: string } = {
      id: variantId, product_id: productId, stock: 7, inventory_source: 'legacy', seller_id: 'seller-1',
    };
    let opening: { warehouse_id: string; variant_id: string; quantity_delta: number; quantity_before: number; quantity_after: number; movement_type: string; source_reference: string; idempotency_key: string } | undefined;
    let onHand = 0;
    const warehouse = { id: warehouseA, seller_id: 'seller-1', name: 'Main', address: 'Address', latitude: '41', longitude: '69', is_active: true, is_primary: true, priority: 100, created_at: new Date(), updated_at: new Date() };
    const query = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('SELECT id FROM seller_profiles WHERE user_id=$1 FOR UPDATE')) return [{ id: 'seller-1' }];
      if (sql.includes('FROM "warehouses" w')) return [warehouse];
      if (sql.includes('SELECT DISTINCT p.category_id')) return [{ category_id: categoryId }];
      const variantLockRows = mockVariantLockQueries(sql, variant);
      if (variantLockRows) return variantLockRows;
      if (sql.includes('SELECT p."id" FROM "products"')) return [{ id: productId }];
      if (sql.includes('SELECT v."id", v."product_id", v."stock", v."inventory_source"')) return [{ id: variant.id, product_id: variant.product_id, stock: variant.stock, inventory_source: variant.inventory_source }];
      if (sql.includes('SELECT "warehouse_id","variant_id","quantity_delta"')) return opening ? [opening] : [];
      if (sql.includes('SELECT "id","on_hand_quantity" FROM "warehouse_inventories"')) return [{ id: 'balance-1', on_hand_quantity: onHand }];
      if (sql.includes('SELECT COALESCE(SUM("quantity_delta"::numeric)')) return [{ ledger_sum: onHand }];
      if (sql.includes('INSERT INTO "inventory_movements"')) {
        opening = {
          warehouse_id: String(params[0]), variant_id: String(params[1]), quantity_delta: Number(params[3]),
          quantity_before: Number(params[4]), quantity_after: Number(params[5]), movement_type: String(params[2]),
          source_reference: String(params[8]), idempotency_key: String(params[9]),
        };
        return [{ id: 'movement-1' }];
      }
      if (sql.includes('UPDATE "warehouse_inventories"')) onHand = Number(params[0]);
      if (sql.includes('UPDATE "product_variants" SET "inventory_source"')) variant.inventory_source = 'warehouse';
      return [];
    });
    const manager = {
      query,
      getRepository: vi.fn(() => ({ findOneBy: vi.fn().mockResolvedValue({ id: 'seller-1', userId: 'seller-user-1', approvalStatus: 'approved', sellerStatus: 'active', archivedAt: null }) })),
    };
    const dataSource = { manager, transaction: vi.fn(async (callback: (value: typeof manager) => unknown) => callback(manager)) };
    const service = new InventoryService(dataSource as never);
    await expect(service.migrateLegacyStock('seller-user-1', warehouseA, [{ variantId, legacyStock: 8 }]))
      .rejects.toThrow(ConflictException);
    expect(query.mock.calls.some(([sql]) => sql.includes('INSERT INTO "inventory_movements"'))).toBe(false);
    expect(query.mock.calls.some(([sql]) => sql.includes('UPDATE "warehouse_inventories"'))).toBe(false);

    await expect(service.migrateLegacyStock('seller-user-1', warehouseA, [{ variantId, legacyStock: 7 }]))
      .resolves.toMatchObject({ migratedCount: 1, variants: [{ variantId, openingQuantity: 7 }] });
    expect(query).toHaveBeenCalledWith(expect.stringContaining('UPDATE "warehouse_inventories"'), [7, 'balance-1']);
    await expect(service.migrateLegacyStock('seller-user-1', warehouseA.toUpperCase(), [{ variantId: variantId.toUpperCase(), legacyStock: 7 }]))
      .resolves.toMatchObject({ migratedCount: 1, variants: [{ variantId, openingQuantity: 7, replayed: true }] });
    await expect(service.migrateLegacyStock('seller-user-1', warehouseA, [{ variantId, legacyStock: 8 }]))
      .rejects.toThrow(ConflictException);
    expect(query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO "inventory_movements"'))).toHaveLength(1);
  });

  it.each([
    ['inactive', { sellerStatus: 'blocked' }],
    ['unapproved', { approvalStatus: 'pending' }],
    ['archived', { archivedAt: new Date() }],
  ])('rejects a seller that becomes %s before the locked validation', async (_state, changedFields) => {
    const initiallyActiveSeller = {
      id: 'seller-1', userId: 'seller-user-1', approvalStatus: 'approved', sellerStatus: 'active', archivedAt: null,
    };
    const lockedSeller = { ...initiallyActiveSeller, ...changedFields };
    const findOneBy = vi.fn().mockResolvedValue(lockedSeller);
    const repository = { findOneBy };
    const query = vi.fn(async (sql: string, _params: unknown[] = []) => {
      if (sql.includes('SELECT id FROM seller_profiles WHERE user_id=$1 FOR UPDATE')) return [{ id: 'seller-1' }];
      return [];
    });
    const manager = { query, getRepository: vi.fn(() => repository) };
    const service = new InventoryService({
      transaction: vi.fn(async (callback: (value: typeof manager) => unknown) => callback(manager)),
    } as never);

    await expect(service.migrateLegacyStock('seller-user-1', warehouseA, [{ variantId, legacyStock: 7 }]))
      .rejects.toThrow(ForbiddenException);

    expect(query).toHaveBeenCalledTimes(2);
    expect(query).toHaveBeenNthCalledWith(
      1,
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [`legacy-opening:${variantId}`],
    );
    expect(query).toHaveBeenNthCalledWith(
      2,
      'SELECT id FROM seller_profiles WHERE user_id=$1 FOR UPDATE',
      ['seller-user-1'],
    );
    expect(findOneBy).toHaveBeenCalledExactlyOnceWith({ id: 'seller-1' });
    expect(query.mock.calls.some(([sql]) => sql.includes('FROM "warehouses" w'))).toBe(false);
    expect(query.mock.calls.some(([sql]) => sql.includes('INSERT INTO "inventory_movements"'))).toBe(false);
    expect(query.mock.calls.some(([sql]) => sql.includes('UPDATE "product_variants"'))).toBe(false);
  });

  it('uses one transaction and paired ledger entries for a warehouse transfer', async () => {
    const warehouseRows = new Map([
      [warehouseA, { id: warehouseA, seller_id: 'seller-1', name: 'A', address: 'A', latitude: '41', longitude: '69', is_active: true, is_primary: false, priority: 1, created_at: new Date(), updated_at: new Date() }],
      [warehouseB, { id: warehouseB, seller_id: 'seller-1', name: 'B', address: 'B', latitude: '42', longitude: '70', is_active: true, is_primary: false, priority: 2, created_at: new Date(), updated_at: new Date() }],
    ]);
    const query = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM "warehouses" w')) return [warehouseRows.get(String(params[0]))].filter(Boolean);
      const variantLockRows = mockVariantLockQueries(sql, { id: variantId, product_id: productId, stock: 0, inventory_source: 'warehouse' });
      if (variantLockRows) return variantLockRows;
      if (sql.includes('SELECT "id","warehouse_id","on_hand_quantity"')) return [
        { id: 'balance-a', warehouse_id: warehouseA, on_hand_quantity: 8 },
        { id: 'balance-b', warehouse_id: warehouseB, on_hand_quantity: 2 },
      ];
      if (sql.includes('INSERT INTO "inventory_movements"')) return [{ id: `movement-${String(params[2])}` }];
      return [];
    });
    const manager = {
      query,
      getRepository: vi.fn(() => ({ findOne: vi.fn().mockResolvedValue({ id: 'seller-1', userId: 'seller-user-1', approvalStatus: 'approved', sellerStatus: 'active', archivedAt: null }) })),
    };
    const transaction = vi.fn(async (callback: (value: typeof manager) => unknown) => callback(manager));
    const service = new InventoryService({ manager, query, transaction } as never);
    await expect(service.transferInventory('seller-user-1', warehouseA, {
      destinationWarehouseId: warehouseB, variantId, quantity: 3,
      reason: 'count correction', idempotencyKey: 'transfer-0001',
    })).resolves.toMatchObject({ sourceWarehouseId: warehouseA, destinationWarehouseId: warehouseB, quantity: 3 });
    expect(transaction).toHaveBeenCalledOnce();
    expect(query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO "inventory_movements"'))).toHaveLength(2);
    expect(query.mock.calls.filter(([sql]) => sql.includes('FROM "warehouses" w') && sql.includes('FOR UPDATE OF w')).map(([, params]) => params?.[0]))
      .toEqual([warehouseA, warehouseB].sort());
    expect(query.mock.calls.some(([sql]) => sql.includes('ORDER BY "warehouse_id" FOR UPDATE'))).toBe(true);
  });

  it('rejects a self-transfer when destination UUID casing differs', async () => {
    const transaction = vi.fn();
    const service = new InventoryService({ transaction } as never);
    await expect(service.transferInventory('seller-user-1', warehouseA, {
      destinationWarehouseId: warehouseA.toUpperCase(), variantId, quantity: 1,
      reason: 'count correction', idempotencyKey: 'transfer-same-0001',
    })).rejects.toThrow(BadRequestException);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects missing DTOs and invalid UUIDs before starting DB work', async () => {
    const transaction = vi.fn();
    const query = vi.fn();
    const service = new InventoryService({ transaction, query } as never);

    await expect(service.adjustInventory('seller-user-1', warehouseA, undefined as never)).rejects.toThrow(BadRequestException);
    await expect(service.transferInventory('seller-user-1', warehouseA, undefined as never)).rejects.toThrow(BadRequestException);
    await expect(service.adjustInventory('seller-user-1', undefined as never, {
      variantId, quantityDelta: 1, reason: 'adjustment', idempotencyKey: 'adjust-invalid-01',
    })).rejects.toThrow(BadRequestException);
    await expect(service.adjustInventory('seller-user-1', warehouseA, {
      variantId: undefined as never, quantityDelta: 1, reason: 'adjustment', idempotencyKey: 'adjust-invalid-02',
    })).rejects.toThrow(BadRequestException);
    await expect(service.transferInventory('seller-user-1', warehouseA, {
      destinationWarehouseId: undefined as never, variantId, quantity: 1,
      reason: 'transfer', idempotencyKey: 'transfer-invalid-01',
    })).rejects.toThrow(BadRequestException);
    await expect(service.transferInventory('seller-user-1', warehouseA, {
      destinationWarehouseId: warehouseB, variantId: undefined as never, quantity: 1,
      reason: 'transfer', idempotencyKey: 'transfer-invalid-02',
    })).rejects.toThrow(BadRequestException);
    await expect(service.migrateLegacyStock('seller-user-1', warehouseA, [{ variantId: 'invalid-uuid', legacyStock: 0 }]))
      .rejects.toThrow(BadRequestException);

    expect(transaction).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });

  it('replays adjustment across UUID casing and creates only one ledger row', async () => {
    const sourceReference = 'adjustment:' + createHash('sha256')
      .update(JSON.stringify([warehouseA, variantId, 3, 'received stock'])).digest('hex');
    let insertAttempts = 0;
    let ledgerRowsCreated = 0;
    const managerQuery = vi.fn(async (sql: string) => {
      if (sql.includes('FROM "warehouses" w')) return [{ id: warehouseA, seller_id: 'seller-1', is_active: true, is_primary: true }];
      const variantLockRows = mockVariantLockQueries(sql, { id: variantId, product_id: productId, stock: 5, inventory_source: 'warehouse' });
      if (variantLockRows) return variantLockRows;
      if (sql.includes('SELECT "id","on_hand_quantity" FROM "warehouse_inventories"')) return [{ id: 'balance-1', on_hand_quantity: 5 }];
      if (sql.includes('INSERT INTO "inventory_movements"')) {
        insertAttempts++;
        if (insertAttempts === 1) {
          ledgerRowsCreated++;
          return [{ id: 'movement-1' }];
        }
        return [];
      }
      return [];
    });
    const manager = {
      query: managerQuery,
      getRepository: vi.fn(() => ({ findOne: vi.fn().mockResolvedValue({ id: 'seller-1', userId: 'seller-user-1', approvalStatus: 'approved', sellerStatus: 'active', archivedAt: null }) })),
    };
    const dataSourceQuery = vi.fn(async () => [{
      id: 'movement-1', warehouse_id: warehouseA, variant_id: variantId,
      movement_type: 'manual_adjustment_in', quantity_delta: 3, quantity_after: 8, source_reference: sourceReference,
    }]);
    const service = new InventoryService({
      manager, query: dataSourceQuery,
      transaction: vi.fn(async (callback: (value: typeof manager) => unknown) => callback(manager)),
    } as never);

    await service.adjustInventory('seller-user-1', warehouseA, {
      variantId, quantityDelta: 3, reason: 'received stock', idempotencyKey: 'adjust-replay-001',
    });
    await expect(service.adjustInventory('seller-user-1', warehouseA.toUpperCase(), {
      variantId: variantId.toUpperCase(), quantityDelta: 3, reason: 'received stock', idempotencyKey: 'adjust-replay-001',
    })).resolves.toMatchObject({ replayed: true, warehouseId: warehouseA, variantId });

    expect(insertAttempts).toBe(2);
    expect(ledgerRowsCreated).toBe(1);
    expect(dataSourceQuery).toHaveBeenCalledOnce();
  });

  it('resolves transfer replay through the transaction manager, not DataSource.query', async () => {
    const sourceReference = 'transfer:' + createHash('sha256')
      .update(JSON.stringify([warehouseA, warehouseB, variantId, 2, 'transfer replay'])).digest('hex');
    const transferId = '123e4567-e89b-42d3-a456-426614174004';
    const managerQuery = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM "warehouses" w')) {
        const id = String(params[0]);
        return [{ id, seller_id: 'seller-1', name: id, address: id, latitude: '41', longitude: '69', is_active: true, is_primary: false, priority: 1, created_at: new Date(), updated_at: new Date() }];
      }
      const variantLockRows = mockVariantLockQueries(sql, { id: variantId, product_id: productId, stock: 0, inventory_source: 'warehouse' });
      if (variantLockRows) return variantLockRows;
      if (sql.includes('SELECT 1 FROM "inventory_movements"')) return [{ found: 1 }];
      if (sql.includes('SELECT "transfer_id","source_reference"')) return [
        { transfer_id: transferId, source_reference: sourceReference, warehouse_id: warehouseA, variant_id: variantId, movement_type: 'transfer_out', quantity_delta: -2 },
        { transfer_id: transferId, source_reference: sourceReference, warehouse_id: warehouseB, variant_id: variantId, movement_type: 'transfer_in', quantity_delta: 2 },
      ];
      return [];
    });
    const manager = {
      query: managerQuery,
      getRepository: vi.fn(() => ({ findOne: vi.fn().mockResolvedValue({ id: 'seller-1', userId: 'seller-user-1', approvalStatus: 'approved', sellerStatus: 'active', archivedAt: null }) })),
    };
    const dataSourceQuery = vi.fn();
    const service = new InventoryService({
      manager, query: dataSourceQuery,
      transaction: vi.fn(async (callback: (value: typeof manager) => unknown) => callback(manager)),
    } as never);

    await expect(service.transferInventory('seller-user-1', warehouseA.toUpperCase(), {
      destinationWarehouseId: warehouseB.toUpperCase(), variantId: variantId.toUpperCase(),
      quantity: 2, reason: 'transfer replay', idempotencyKey: 'transfer-replay-001',
    })).resolves.toEqual({ transferId, replayed: true });
    expect(managerQuery).toHaveBeenCalledWith(
      expect.stringContaining('SELECT "transfer_id","source_reference"'),
      ['transfer-out:transfer-replay-001', 'transfer-in:transfer-replay-001'],
    );
    expect(dataSourceQuery).not.toHaveBeenCalled();
  });

  it('applies manual stock changes with a required reason and ledger row in one transaction', async () => {
    const query = vi.fn(async (sql: string, _params: unknown[] = []) => {
      if (sql.includes('FROM "warehouses" w')) return [{ id: warehouseA, seller_id: 'seller-1', name: 'Main', address: 'Address', latitude: '41', longitude: '69', is_active: true, is_primary: true, priority: 100, created_at: new Date(), updated_at: new Date() }];
      const variantLockRows = mockVariantLockQueries(sql, { id: variantId, product_id: productId, stock: 5, inventory_source: 'warehouse' });
      if (variantLockRows) return variantLockRows;
      if (sql.includes('SELECT "id","on_hand_quantity" FROM "warehouse_inventories"')) return [{ id: 'balance-1', on_hand_quantity: 5 }];
      if (sql.includes('INSERT INTO "inventory_movements"')) return [{ id: 'movement-1' }];
      return [];
    });
    const manager = {
      query,
      getRepository: vi.fn(() => ({ findOne: vi.fn().mockResolvedValue({ id: 'seller-1', userId: 'seller-user-1', approvalStatus: 'approved', sellerStatus: 'active', archivedAt: null }) })),
    };
    const transaction = vi.fn(async (callback: (value: typeof manager) => unknown) => callback(manager));
    const service = new InventoryService({ manager, query, transaction } as never);
    await expect(service.adjustInventory('seller-user-1', warehouseA, {
      variantId, quantityDelta: 3, reason: 'received stock', idempotencyKey: 'adjust-0001',
    })).resolves.toMatchObject({ warehouseId: warehouseA, variantId, quantity: 8, movementId: 'movement-1' });
    expect(transaction).toHaveBeenCalledOnce();
    expect(query).toHaveBeenCalledWith(expect.stringContaining('UPDATE "warehouse_inventories"'), [8, 'balance-1']);
    expect(query.mock.calls.find(([sql]) => sql.includes('INSERT INTO "inventory_movements"'))?.[1]).toContain('manual_adjustment_in');
    expect(query.mock.calls.find(([sql]) => sql.includes('INSERT INTO "inventory_movements"'))?.[1]).toContain('received stock');

    const statements = query.mock.calls.map(([sql]) => String(sql));
    const categoryDiscoveries = statements
      .map((sql, index) => sql.includes('WITH RECURSIVE category_chain') ? index : -1)
      .filter((index) => index >= 0);
    const lockOrder = [
      query.mock.calls.findIndex(([sql, params]) =>
        String(sql).includes('pg_advisory_xact_lock') && params?.[0] === 'adjust:adjust-0001'),
      statements.findIndex((sql) => sql.includes('FROM "warehouses" w') && sql.includes('FOR UPDATE OF w')),
      statements.findIndex((sql) => sql.includes('FROM products p JOIN product_variants v')),
      categoryDiscoveries[0] ?? -1,
      statements.findIndex((sql) => sql.includes('FROM categories') && sql.includes('ORDER BY id FOR UPDATE')),
      categoryDiscoveries[1] ?? -1,
      statements.findIndex((sql) => sql.includes('SELECT id,category_id,seller_id FROM products WHERE id=$1 FOR UPDATE')),
      statements.findIndex((sql) => sql.includes('FROM "product_variants" WHERE "id"=$1 FOR UPDATE')),
      statements.findIndex((sql) => sql.includes('INSERT INTO "warehouse_inventories"')),
      statements.findIndex((sql) => sql.includes('FROM "warehouse_inventories" WHERE "warehouse_id"=$1 AND "variant_id"=$2 FOR UPDATE')),
      statements.findIndex((sql) => sql.includes('INSERT INTO "inventory_movements"')),
    ];
    expect(categoryDiscoveries).toHaveLength(2);
    expect(lockOrder.every((index) => index >= 0)).toBe(true);
    expect(lockOrder).toEqual([...lockOrder].sort((a, b) => a - b));
  });

  it('does not decrement a balance or write a movement when an adjustment would make stock negative', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM "warehouses" w')) return [{ id: warehouseA, seller_id: 'seller-1', is_active: true, is_primary: true }];
      const variantLockRows = mockVariantLockQueries(sql, { id: variantId, product_id: productId, stock: 5, inventory_source: 'warehouse' });
      if (variantLockRows) return variantLockRows;
      if (sql.includes('SELECT "id","on_hand_quantity" FROM "warehouse_inventories"')) return [{ id: 'balance-1', on_hand_quantity: 2 }];
      return [];
    });
    const manager = {
      query,
      getRepository: vi.fn(() => ({ findOne: vi.fn().mockResolvedValue({ id: 'seller-1', userId: 'seller-user-1', approvalStatus: 'approved', sellerStatus: 'active', archivedAt: null }) })),
    };
    const service = new InventoryService({ manager, query, transaction: vi.fn(async (callback: (value: typeof manager) => unknown) => callback(manager)) } as never);
    await expect(service.adjustInventory('seller-user-1', warehouseA, {
      variantId, quantityDelta: -3, reason: 'inventory correction', idempotencyKey: 'adjust-0002',
    })).rejects.toThrow(ConflictException);
    expect(query.mock.calls.some(([sql]) => sql.includes('UPDATE "warehouse_inventories"'))).toBe(false);
    expect(query.mock.calls.some(([sql]) => sql.includes('INSERT INTO "inventory_movements"'))).toBe(false);
  });

  it('requires the active primary Warehouse for legacy stock preview and resolves it by default', async () => {
    const seller = { id: 'seller-1', approvalStatus: 'approved', sellerStatus: 'active', archivedAt: null };
    const manager = { getRepository: vi.fn(() => ({ findOne: vi.fn().mockResolvedValue(seller) })) };
    const query = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM "warehouses"') && sql.includes('is_primary')) {
        return params[1] === null
          ? [{ id: warehouseA, is_active: true, is_primary: true }]
          : [{ id: warehouseB, is_active: true, is_primary: false }];
      }
      return [];
    });
    const service = new InventoryService({ manager, query } as never);

    await expect(service.previewLegacyStock('seller-user-1')).resolves.toMatchObject({ warehouseId: warehouseA, variants: [] });
    await expect(service.previewLegacyStock('seller-user-1', warehouseB)).rejects.toThrow(ConflictException);
  });

  it('allows an empty cutover only with an active primary and no legacy variants, atomically setting the seller flag', async () => {
    const seller = {
      id: 'seller-1', userId: 'seller-user-1', approvalStatus: 'approved', sellerStatus: 'active',
      archivedAt: null, inventoryCutoverCompleted: false,
    };
    const warehouse = {
      id: warehouseA, seller_id: seller.id, name: 'Main', address: 'Address', latitude: '41', longitude: '69',
      is_active: true, is_primary: true, priority: 100, created_at: new Date(), updated_at: new Date(),
    };
    let cutoverCompleted = false;
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT id FROM seller_profiles WHERE user_id=$1 FOR UPDATE')) return [{ id: seller.id }];
      if (sql.includes('FROM "warehouses" w') && sql.includes('FOR UPDATE OF w')) return [warehouse];
      if (sql.includes('SELECT DISTINCT p.category_id')) return [];
      if (sql.includes('SELECT p."id" FROM "products"')) return [];
      if (sql.includes('SELECT v."id", v."product_id", v."stock", v."inventory_source"')) return [];
      if (sql.includes('UPDATE "seller_profiles" SET "inventory_cutover_completed"=true')) cutoverCompleted = true;
      return [];
    });
    const manager = {
      query,
      getRepository: vi.fn(() => ({ findOneBy: vi.fn().mockResolvedValue(seller) })),
    };
    const transaction = vi.fn(async (callback: (tx: typeof manager) => unknown) => callback(manager));
    const service = new InventoryService({ transaction } as never);

    await expect(service.migrateLegacyStock('seller-user-1', warehouseA, [])).resolves.toMatchObject({
      warehouseId: warehouseA, migratedCount: 0, cutoverCompleted: true, variants: [],
    });
    expect(transaction).toHaveBeenCalledOnce();
    expect(cutoverCompleted).toBe(true);
    expect(query.mock.calls.findIndex(([sql]) => sql.includes('SELECT id FROM seller_profiles WHERE user_id=$1 FOR UPDATE')))
      .toBeLessThan(query.mock.calls.findIndex(([sql]) => sql.includes('FOR UPDATE OF w')));
  });

  it('switches primary Warehouse after SellerProfile then sorted Warehouse locks', async () => {
    const oldPrimary = {
      id: warehouseB, seller_id: 'seller-1', name: 'Old', address: 'Old', latitude: '41', longitude: '69',
      is_active: true, is_primary: true, priority: 1, created_at: new Date(), updated_at: new Date(),
    };
    const nextPrimary = {
      ...oldPrimary, id: warehouseA, name: 'Next', is_primary: false,
    };
    const nextUpdated = { ...nextPrimary, is_primary: true };
    const query = vi.fn(async (sql: string, _params: unknown[] = []) => {
      if (sql.includes('SELECT seller_id FROM warehouses')) return [{ seller_id: 'seller-1' }];
      if (sql.includes('FROM "seller_profiles"') && sql.includes('FOR UPDATE')) return [{ id: 'seller-1' }];
      if (sql.includes('ORDER BY w."id" FOR UPDATE OF w')) return [nextPrimary, oldPrimary].sort((a, b) => a.id.localeCompare(b.id));
      if (sql.includes('SET "is_primary"=false')) return [];
      if (sql.includes('"is_active"=COALESCE($2')) return [];
      if (sql.includes('FROM "warehouses" w WHERE w."id"=$1')) return [nextUpdated];
      return [];
    });
    const manager = { query };
    const service = new InventoryService({
      transaction: vi.fn(async (callback: (tx: typeof manager) => unknown) => callback(manager)),
    } as never);

    await expect(service.adminUpdateWarehouse(warehouseA, { isPrimary: true, isActive: true }))
      .resolves.toMatchObject({ id: warehouseA, isPrimary: true, isActive: true });
    const lockSellerIndex = query.mock.calls.findIndex(([sql]) => sql.includes('FROM "seller_profiles"') && sql.includes('FOR UPDATE'));
    const lockWarehousesIndex = query.mock.calls.findIndex(([sql]) => sql.includes('ORDER BY w."id" FOR UPDATE OF w'));
    const demoteIndex = query.mock.calls.findIndex(([sql]) => sql.includes('SET "is_primary"=false'));
    const promoteIndex = query.mock.calls.findIndex(([sql]) => String(sql).includes('"is_active"=COALESCE($2'));
    const resultReadIndex = query.mock.calls.findIndex(([sql]) => sql.includes('FROM "warehouses" w WHERE w."id"=$1'));
    expect(lockSellerIndex).toBeLessThan(lockWarehousesIndex);
    expect(lockWarehousesIndex).toBeLessThan(demoteIndex);
    expect(demoteIndex).toBeLessThan(promoteIndex);
    expect(promoteIndex).toBeLessThan(resultReadIndex);
    expect(query.mock.calls[demoteIndex][1]).toEqual([warehouseB]);
  });
});
