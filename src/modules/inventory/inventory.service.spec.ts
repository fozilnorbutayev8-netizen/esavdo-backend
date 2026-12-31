import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { InventoryService, haversineKm } from './inventory.service.js';

const warehouseA = '123e4567-e89b-42d3-a456-426614174000';
const warehouseB = '123e4567-e89b-42d3-a456-426614174001';
const variantId = '123e4567-e89b-42d3-a456-426614174002';
const productId = '123e4567-e89b-42d3-a456-426614174003';

function inventoryQueries(handler: (sql: string, params: unknown[]) => Promise<unknown[]>) {
  return vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.startsWith('SELECT coalesce(sum(remaining_quantity),0)')) return [{ reserved: '0', isolation: 'read committed' }];
    if (sql.includes('SELECT p.id AS product_id')) return [{ product_id: productId, category_id: 'category-1', seller_id: 'seller-1' }];
    if (sql.includes('WITH RECURSIVE category_chain')) return [{ id: 'category-1' }];
    if (sql.includes('SELECT id, parent_id, is_active FROM categories')) return [{ id: 'category-1', parent_id: null, is_active: true }];
    if (sql.includes('SELECT id,category_id,seller_id FROM products')) return [{ id: productId, category_id: 'category-1', seller_id: 'seller-1' }];
    if (sql.includes('SELECT id FROM seller_profiles WHERE user_id=')) return [{ id: 'seller-1' }];
    if (sql.includes('SELECT DISTINCT p.category_id FROM products')) return [{ category_id: 'category-1' }];
    return handler(sql, params);
  });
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
    const variant = { id: variantId, product_id: productId, stock: 7, inventory_source: 'legacy', seller_id: 'seller-1' };
    let opening: { warehouse_id: string; variant_id: string; quantity_delta: number; quantity_before: number; quantity_after: number; movement_type: string; source_reference: string; idempotency_key: string } | undefined;
    let onHand = 0;
    const warehouse = { id: warehouseA, seller_id: 'seller-1', name: 'Main', address: 'Address', latitude: '41', longitude: '69', is_active: true, priority: 100, created_at: new Date(), updated_at: new Date() };
    const query = inventoryQueries(async (sql: string, params: unknown[]) => {
      if (sql.includes('FROM "warehouses" w')) return [warehouse];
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
    const query = vi.fn(async (sql: string) => sql.includes('SELECT id FROM seller_profiles') ? [{ id: 'seller-1' }] : []);
    const manager = { query, getRepository: vi.fn(() => repository) };
    const service = new InventoryService({
      transaction: vi.fn(async (callback: (value: typeof manager) => unknown) => callback(manager)),
    } as never);

    await expect(service.migrateLegacyStock('seller-user-1', warehouseA, [{ variantId, legacyStock: 7 }]))
      .rejects.toThrow(ForbiddenException);

    expect(findOneBy).toHaveBeenCalledOnce();
    expect(findOneBy).toHaveBeenCalledWith({ id: 'seller-1' });
    expect(query.mock.calls.some(([sql]) => sql.includes('FROM "warehouses" w'))).toBe(false);
    expect(query.mock.calls.some(([sql]) => sql.includes('INSERT INTO "inventory_movements"'))).toBe(false);
    expect(query.mock.calls.some(([sql]) => sql.includes('UPDATE "product_variants"'))).toBe(false);
  });

  it('uses one transaction and paired ledger entries for a warehouse transfer', async () => {
    const warehouseRows = new Map([
      [warehouseA, { id: warehouseA, seller_id: 'seller-1', name: 'A', address: 'A', latitude: '41', longitude: '69', is_active: true, priority: 1, created_at: new Date(), updated_at: new Date() }],
      [warehouseB, { id: warehouseB, seller_id: 'seller-1', name: 'B', address: 'B', latitude: '42', longitude: '70', is_active: true, priority: 2, created_at: new Date(), updated_at: new Date() }],
    ]);
    const query = inventoryQueries(async (sql: string, params: unknown[]) => {
      if (sql.includes('FROM "warehouses" w')) return [warehouseRows.get(String(params[0]))].filter(Boolean);
      if (sql.includes('SELECT p."id" FROM "products"')) return [{ id: 'p' }];
      if (sql.includes('SELECT "id","product_id","stock","inventory_source" FROM "product_variants"')) return [{ id: variantId, product_id: productId, stock: 0, inventory_source: 'warehouse' }];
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

  it('replays a negative adjustment after it depleted the balance', async () => {
    let balance = 5;
    let movement: Record<string, unknown> | undefined;
    const query = vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.startsWith('SELECT coalesce(sum(remaining_quantity),0)')) return [{ reserved: '0', isolation: 'read committed' }];
      if (sql.includes('FROM "warehouses" w')) return [{ id: warehouseA, seller_id: 'seller-1', is_active: true }];
      if (sql.startsWith('SELECT 1 FROM "inventory_movements"')) return movement ? [{ found: 1 }] : [];
      if (sql.includes('SELECT "id","warehouse_id","variant_id","movement_type"')) return movement ? [movement] : [];
      if (sql.includes('SELECT p.id AS product_id')) return [{ product_id: productId, category_id: 'category-1', seller_id: 'seller-1' }];
      if (sql.includes('WITH RECURSIVE category_chain')) return [{ id: 'category-1', parent_id: null, is_active: true }];
      if (sql.includes('SELECT id, parent_id, is_active FROM categories')) return [{ id: 'category-1', parent_id: null, is_active: true }];
      if (sql.includes('SELECT id,category_id,seller_id FROM products')) return [{ id: productId, category_id: 'category-1', seller_id: 'seller-1' }];
      if (sql.includes('SELECT "id","product_id","stock","inventory_source"')) return [{ id: variantId, product_id: productId, stock: 5, inventory_source: 'warehouse' }];
      if (sql.includes('SELECT "id","on_hand_quantity" FROM "warehouse_inventories"')) return [{ id: 'balance-1', on_hand_quantity: balance }];
      if (sql.startsWith('UPDATE "warehouse_inventories"')) { balance = Number(params[0]); return []; }
      if (sql.includes('INSERT INTO "inventory_movements"')) {
        movement = {
          id: 'movement-1', warehouse_id: params[0], variant_id: params[1], movement_type: params[2],
          quantity_delta: params[3], quantity_after: params[5], source_reference: params[8],
        };
        return [{ id: 'movement-1' }];
      }
      return [];
    });
    const manager = {
      query,
      getRepository: vi.fn(() => ({ findOne: vi.fn().mockResolvedValue({ id: 'seller-1', userId: 'seller-user-1', approvalStatus: 'approved', sellerStatus: 'active', archivedAt: null }) })),
    };
    const service = new InventoryService({ manager, query, transaction: vi.fn(async (callback: (value: typeof manager) => unknown) => callback(manager)) } as never);
    const input = { variantId, quantityDelta: -5, reason: 'stock correction', idempotencyKey: 'adjust-negative-001' };
    await expect(service.adjustInventory('seller-user-1', warehouseA, input)).resolves.toMatchObject({ quantity: 0 });
    await expect(service.adjustInventory('seller-user-1', warehouseA, input)).resolves.toMatchObject({ quantity: 0, replayed: true });
    expect(balance).toBe(0);
    expect(query.mock.calls.filter(([sql]) => sql.startsWith('UPDATE "warehouse_inventories"'))).toHaveLength(1);
  });

  it('replays adjustment across UUID casing and creates only one ledger row', async () => {
    const sourceReference = 'adjustment:' + createHash('sha256')
      .update(JSON.stringify([warehouseA, variantId, 3, 'received stock'])).digest('hex');
    let insertAttempts = 0;
    let ledgerRowsCreated = 0;
    const managerQuery = inventoryQueries(async (sql: string) => {
      if (sql.includes('SELECT 1 FROM "inventory_movements"')) return ledgerRowsCreated ? [{ found: 1 }] : [];
      if (sql.includes('SELECT "id","warehouse_id","variant_id","movement_type"')) return [{
        id: 'movement-1', warehouse_id: warehouseA, variant_id: variantId,
        movement_type: 'manual_adjustment_in', quantity_delta: 3, quantity_after: 8, source_reference: sourceReference,
      }];
      if (sql.includes('FROM "warehouses" w')) return [{ id: warehouseA, seller_id: 'seller-1', is_active: true }];
      if (sql.includes('SELECT p."id" FROM "products"')) return [{ id: productId }];
      if (sql.includes('SELECT "id","product_id","stock","inventory_source" FROM "product_variants"')) return [{ id: variantId, product_id: productId, stock: 5, inventory_source: 'warehouse' }];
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

    expect(insertAttempts).toBe(1);
    expect(ledgerRowsCreated).toBe(1);
    expect(dataSourceQuery).not.toHaveBeenCalled();
  });

  it('replays a completed transfer after warehouse deactivation using the transaction manager', async () => {
    const sourceReference = 'transfer:' + createHash('sha256')
      .update(JSON.stringify([warehouseA, warehouseB, variantId, 2, 'transfer replay'])).digest('hex');
    const transferId = '123e4567-e89b-42d3-a456-426614174004';
    const managerQuery = inventoryQueries(async (sql: string, params: unknown[]) => {
      if (sql.includes('FROM "warehouses" w')) {
        const id = String(params[0]);
        return [{ id, seller_id: 'seller-1', name: id, address: id, latitude: '41', longitude: '69', is_active: false, priority: 1, created_at: new Date(), updated_at: new Date() }];
      }
      if (sql.includes('SELECT p."id" FROM "products"')) return [{ id: productId }];
      if (sql.includes('SELECT "id","product_id","stock","inventory_source" FROM "product_variants"')) return [{ id: variantId, product_id: productId, stock: 0, inventory_source: 'warehouse' }];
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
    const query = inventoryQueries(async (sql: string) => {
      if (sql.includes('FROM "warehouses" w')) return [{ id: warehouseA, seller_id: 'seller-1', name: 'Main', address: 'Address', latitude: '41', longitude: '69', is_active: true, priority: 100, created_at: new Date(), updated_at: new Date() }];
      if (sql.includes('SELECT p."id" FROM "products"')) return [{ id: productId }];
      if (sql.includes('SELECT "id","product_id","stock","inventory_source" FROM "product_variants"')) return [{ id: variantId, product_id: productId, stock: 5, inventory_source: 'warehouse' }];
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
  });

  it('does not decrement a balance or write a movement when an adjustment would make stock negative', async () => {
    const query = inventoryQueries(async (sql: string) => {
      if (sql.includes('FROM "warehouses" w')) return [{ id: warehouseA, seller_id: 'seller-1', is_active: true }];
      if (sql.includes('SELECT p."id" FROM "products"')) return [{ id: productId }];
      if (sql.includes('SELECT "id","product_id","stock","inventory_source" FROM "product_variants"')) return [{ id: variantId, product_id: productId, stock: 5, inventory_source: 'warehouse' }];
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
});
