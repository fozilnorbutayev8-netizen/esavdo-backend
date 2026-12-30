import { ConflictException, NotFoundException } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { CartService } from './cart.service.js';

const USER_A = '00000000-0000-4000-8000-000000000001';
const USER_B = '00000000-0000-4000-8000-000000000002';
const VARIANT_A = '00000000-0000-4000-8000-000000000003';
const VARIANT_B = '00000000-0000-4000-8000-000000000004';

function setup(options: { stock?: number; productStatus?: string; sellerStatus?: string; categoryActive?: boolean; archived?: boolean } = {}) {
  const carts = new Map<string, string>();
  const items = new Map<string, { id: string; userId: string; variantId: string; quantity: number }>();
  let itemCounter = 0;
  let failOnLock = false;
  let failOnResponse = false;
  let variantMissing = false;
  const variantFor = (variantId: string) => ({
    id: variantId,
    variant_name: variantId === VARIANT_A ? 'Blue' : 'Red',
    price_uzs: 1250,
    stock: options.stock ?? 10,
    is_archived: options.archived ?? false,
    product_id: `product-${variantId}`,
    product_name: 'Shirt',
    product_status: options.productStatus ?? 'approved',
    category_id: `category-${variantId}`,
    approval_status: 'approved',
    seller_status: options.sellerStatus ?? 'active',
    archived_at: null,
  });
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes('INSERT INTO "carts"')) {
      const userId = String(params[0]);
      if (!carts.has(userId)) carts.set(userId, `cart-${userId}`);
      return [];
    }
    if (sql.includes('FROM "carts"') && sql.includes('FOR UPDATE')) {
      if (failOnLock) throw new Error('lock failure');
      const userId = String(params[0]);
      const id = carts.get(userId);
      return id ? [{ id }] : [];
    }
    if (sql.includes('FROM "carts"') && sql.includes('WHERE "user_id"')) {
      const id = carts.get(String(params[0]));
      return id ? [{ id }] : [];
    }
    if (sql.includes('SELECT variant."id" AS variant_id')) {
      if (variantMissing) return [];
      const variantId = String(params[0]);
      return [{
        variant_id: variantId,
        product_id: `product-${variantId}`,
        seller_id: `seller-${variantId}`,
        category_id: `category-${variantId}`,
      }];
    }
    if (sql.includes('FROM "seller_profiles"') && sql.includes('FOR UPDATE')) {
      return [{ id: String(params[0]) }];
    }
    if (sql.includes('WITH RECURSIVE category_chain')) {
      return (params[0] as string[]).map((id) => ({ id }));
    }
    if (sql.includes('FROM categories') && sql.includes('ORDER BY id FOR UPDATE')) {
      return (params[0] as string[]).map((id) => ({
        id, parent_id: null, is_active: options.categoryActive ?? true,
      }));
    }
    if (sql.includes('FROM "products"') && sql.includes('FOR UPDATE')) {
      return [{
        id: String(params[0]),
        seller_id: `seller-${String(params[0]).replace('product-', '')}`,
        category_id: `category-${String(params[0]).replace('product-', '')}`,
      }];
    }
    if (sql.includes('FROM "product_variants"') && sql.includes('FOR UPDATE')) {
      return variantMissing ? [] : [{ id: String(params[0]) }];
    }
    if (sql.includes('FROM "product_variants" variant')) {
      if (variantMissing) return [];
      return [variantFor(String(params[0]))];
    }
    if (sql.includes('FROM "cart_items"') && sql.includes('FOR UPDATE')) {
      const cartId = String(params[0]);
      if (params.length === 1) {
        return [...items.values()]
          .filter((item) => item.userId === cartId)
          .map((item) => ({ id: item.id, quantity: item.quantity }));
      }
      const variantId = String(params[1]);
      const row = [...items.values()].find((item) => item.userId === cartId && item.variantId === variantId);
      return row ? [{ id: row.id, quantity: row.quantity }] : [];
    }
    if (sql.includes('count(*)::integer')) {
      const cartId = String(params[0]);
      return [{ count: [...items.values()].filter((item) => item.userId === cartId).length }];
    }
    if (sql.includes('INSERT INTO "cart_items"')) {
      const [cartId, variantId, quantity] = params as [string, string, number];
      items.set(`${cartId}:${variantId}`, { id: `item-${++itemCounter}`, userId: cartId, variantId, quantity });
      return [];
    }
    if (sql.includes('UPDATE "cart_items" SET')) {
      const [quantity, id] = params as [number, string];
      const row = [...items.values()].find((item) => item.id === id);
      if (row) row.quantity = quantity;
      return [];
    }
    if (sql.includes('DELETE FROM "cart_items"')) {
      const cartId = String(params[0]);
      if (Array.isArray(params[0])) {
        const ids = new Set(params[0].map(String));
        for (const [key, row] of items) if (ids.has(row.id)) items.delete(key);
      } else if (params.length === 1) {
        for (const [key, row] of items) if (row.userId === cartId) items.delete(key);
      } else {
        items.delete(`${cartId}:${String(params[1])}`);
      }
      return [];
    }
    if (sql.includes('FROM "cart_items" ci')) {
      if (failOnResponse) throw new Error('cart response query failed');
      const cartId = String(params[0]);
      return [...items.values()].filter((item) => item.userId === cartId).map((item) => ({
        ...variantFor(item.variantId), cart_item_id: item.id, quantity: item.quantity,
      }));
    }
    if (sql.includes('WITH RECURSIVE category_ancestors')) {
      return (params[0] as string[]).map((id) => ({ root_id: id, all_active: options.categoryActive ?? true }));
    }
    return [];
  });
  const manager = { query } as unknown as EntityManager;
  const transaction = vi.fn(async <T>(work: (manager: EntityManager) => Promise<T>) => {
    const previousCarts = new Map(carts);
    const previousItems = new Map([...items].map(([key, value]) => [key, { ...value }]));
    try {
      return await work(manager);
    } catch (error) {
      carts.clear();
      for (const entry of previousCarts) carts.set(...entry);
      items.clear();
      for (const entry of previousItems) items.set(...entry);
      throw error;
    }
  });
  const readQuery = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes('FROM "carts"')) {
      const id = carts.get(String(params[0]));
      return id ? [{ id }] : [];
    }
    return query(sql, params);
  });
  const service = new CartService({ transaction, query: readQuery } as unknown as DataSource);
  return {
    service, transaction, query, readQuery, carts, items,
    setFailOnLock(value: boolean) { failOnLock = value; },
    setFailOnResponse(value: boolean) { failOnResponse = value; },
    setVariantMissing(value: boolean) { variantMissing = value; },
  };
}

function seedCartItem(f: ReturnType<typeof setup>, quantity: number, variantId = VARIANT_A): void {
  const cartId = `cart-${USER_A}`;
  f.carts.set(USER_A, cartId);
  f.items.set(`${cartId}:${variantId}`, {
    id: 'stored-item', userId: cartId, variantId, quantity,
  });
}

describe('CartService', () => {
  it('returns a read-only empty cart when one has not been created', async () => {
    const f = setup();
    await expect(f.service.getCart(USER_A)).resolves.toEqual({
      currency: 'UZS', itemCount: 0, totalQuantity: 0, subtotalUzs: '0', canCheckout: false, items: [],
    });
    expect(f.carts.size).toBe(0);
    expect(f.readQuery).toHaveBeenCalledOnce();
  });

  it('creates a cart transactionally and merges repeated additions using database price', async () => {
    const f = setup();
    const first = await f.service.addItem(USER_A, VARIANT_A, 2);
    const second = await f.service.addItem(USER_A, VARIANT_A, 3);
    expect(f.transaction).toHaveBeenCalledTimes(2);
    expect(f.query.mock.calls.some(([sql]) => String(sql).includes('FOR UPDATE'))).toBe(true);
    expect(second.items).toHaveLength(1);
    expect(second.items[0]).toMatchObject({ quantity: 5, unitPriceUzs: 1250, lineTotalUzs: '6250', available: true });
    expect(second.subtotalUzs).toBe('6250');
    expect(first.items[0].quantity).toBe(2);
  });

  it('keeps carts isolated by authenticated owner', async () => {
    const f = setup();
    await f.service.addItem(USER_A, VARIANT_A, 1);
    await f.service.addItem(USER_B, VARIANT_B, 2);
    expect((await f.service.getCart(USER_A)).items.map((item) => item.variantId)).toEqual([VARIANT_A]);
    expect((await f.service.getCart(USER_B)).items.map((item) => item.variantId)).toEqual([VARIANT_B]);
  });

  it('enforces the 99 quantity ceiling both for DTO-level values and merged additions', async () => {
    const f = setup({ stock: 200 });
    await f.service.addItem(USER_A, VARIANT_A, 99);
    await expect(f.service.addItem(USER_A, VARIANT_A, 1)).rejects.toBeInstanceOf(ConflictException);
  });

  it('allows 100 distinct variants but rejects the 101st while holding the cart lock', async () => {
    const f = setup({ stock: 1000 });
    for (let index = 0; index < 100; index += 1) {
      await f.service.addItem(USER_A, `00000000-0000-4000-8000-${String(index + 100).padStart(12, '0')}`, 1);
    }
    await expect(f.service.addItem(USER_A, VARIANT_A, 1)).rejects.toBeInstanceOf(ConflictException);
    expect(f.items.size).toBe(100);
  });

  it('checks current stock without reserving or decrementing it', async () => {
    const f = setup({ stock: 2 });
    await expect(f.service.addItem(USER_A, VARIANT_A, 3)).rejects.toBeInstanceOf(ConflictException);
    expect(f.items.size).toBe(0);
    expect(f.query.mock.calls.some(([sql]) => String(sql).includes('UPDATE "product_variants"'))).toBe(false);
  });

  it('rejects an unknown variant and a quantity update above current stock', async () => {
    const missing = setup();
    missing.setVariantMissing(true);
    await expect(missing.service.addItem(USER_A, VARIANT_A, 1)).rejects.toBeInstanceOf(NotFoundException);
    const insufficient = setup({ stock: 1 });
    await insufficient.service.addItem(USER_A, VARIANT_A, 1);
    await expect(insufficient.service.updateItem(USER_A, VARIANT_A, 2)).rejects.toBeInstanceOf(ConflictException);
  });

  it.each([
    [{ productStatus: 'suspended' }, 'suspended Product'],
    [{ sellerStatus: 'blocked' }, 'unavailable Seller'],
    [{ categoryActive: false }, 'inactive Category'],
    [{ archived: true }, 'archived Variant'],
    [{ stock: 1 }, 'insufficient stock'],
  ] as const)('rejects increasing an item with $1', async (options) => {
    const f = setup(options);
    seedCartItem(f, 1);

    const error = await f.service.updateItem(USER_A, VARIANT_A, 2).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getStatus()).toBe(409);
    expect(f.items.get(`cart-${USER_A}:${VARIANT_A}`)?.quantity).toBe(1);
  });

  it('allows reducing an unavailable item even when the reduced quantity still exceeds stock', async () => {
    const f = setup({ stock: 2, productStatus: 'suspended' });
    seedCartItem(f, 4);

    const response = await f.service.updateItem(USER_A, VARIANT_A, 3);

    expect(response.items[0]).toMatchObject({
      quantity: 3, available: false, unavailableReason: 'product_unavailable',
    });
    expect(f.items.get(`cart-${USER_A}:${VARIANT_A}`)?.quantity).toBe(3);
  });

  it('allows reducing an item that remains above current stock and reports it unavailable', async () => {
    const f = setup({ stock: 2 });
    seedCartItem(f, 4);

    const response = await f.service.updateItem(USER_A, VARIANT_A, 3);

    expect(response.items[0]).toMatchObject({
      quantity: 3, available: false, unavailableReason: 'insufficient_stock',
    });
    expect(f.items.get(`cart-${USER_A}:${VARIANT_A}`)?.quantity).toBe(3);
  });

  it('allows reducing an available item and keeps it available', async () => {
    const f = setup({ stock: 10 });
    seedCartItem(f, 3);

    const response = await f.service.updateItem(USER_A, VARIANT_A, 2);

    expect(response.items[0]).toMatchObject({ quantity: 2, available: true });
    expect(f.items.get(`cart-${USER_A}:${VARIANT_A}`)?.quantity).toBe(2);
  });

  it('accepts an unavailable item no-op and returns its current availability', async () => {
    const f = setup({ archived: true });
    seedCartItem(f, 2);

    const response = await f.service.updateItem(USER_A, VARIANT_A, 2);

    expect(response.items[0]).toMatchObject({
      quantity: 2, available: false, unavailableReason: 'variant_unavailable',
    });
    expect(f.items.get(`cart-${USER_A}:${VARIANT_A}`)?.quantity).toBe(2);
  });

  it('allows deleting an unavailable item', async () => {
    const f = setup({ productStatus: 'suspended' });
    seedCartItem(f, 2);

    await expect(f.service.removeItem(USER_A, VARIANT_A)).resolves.toBeUndefined();

    expect(f.items.has(`cart-${USER_A}:${VARIANT_A}`)).toBe(false);
  });

  it.each([
    [{ productStatus: 'suspended' }, 'product_unavailable'],
    [{ sellerStatus: 'blocked' }, 'seller_unavailable'],
    [{ categoryActive: false }, 'category_unavailable'],
    [{ archived: true }, 'variant_unavailable'],
    [{ stock: 0 }, 'insufficient_stock'],
  ] as const)('retains unavailable items and excludes their price from subtotal', async (options, unavailableReason) => {
    const f = setup(options);
    await f.service.addItem(USER_A, VARIANT_A, 1).catch(() => undefined);
    // Insert directly to model an item that became unavailable after it was added.
    f.carts.set(USER_A, `cart-${USER_A}`);
    f.items.set(`${`cart-${USER_A}`}:${VARIANT_A}`, { id: 'stored-item', userId: `cart-${USER_A}`, variantId: VARIANT_A, quantity: 1 });
    const cart = await f.service.getCart(USER_A);
    expect(cart.items[0]).toMatchObject({ available: false, unavailableReason });
    expect(cart.subtotalUzs).toBe('0');
    expect(cart.canCheckout).toBe(false);
  });

  it('updates absolute quantity, returns 404 for missing item, and deletes idempotently', async () => {
    const f = setup();
    await expect(f.service.updateItem(USER_A, VARIANT_A, 2)).rejects.toBeInstanceOf(NotFoundException);
    await f.service.addItem(USER_A, VARIANT_A, 2);
    expect((await f.service.updateItem(USER_A, VARIANT_A, 4)).items[0].quantity).toBe(4);
    await f.service.removeItem(USER_A, VARIANT_A);
    await f.service.removeItem(USER_A, VARIANT_A);
    expect((await f.service.getCart(USER_A)).itemCount).toBe(0);
  });

  it('clears only cart items and is idempotent', async () => {
    const f = setup();
    await f.service.addItem(USER_A, VARIANT_A, 1);
    await f.service.addItem(USER_A, VARIANT_B, 1);
    await f.service.clearCart(USER_A);
    await f.service.clearCart(USER_A);
    expect(f.carts.has(USER_A)).toBe(true);
    expect((await f.service.getCart(USER_A)).items).toEqual([]);
  });

  it('propagates lock and transaction failures without writing cart items', async () => {
    const f = setup();
    f.setFailOnLock(true);
    await expect(f.service.addItem(USER_A, VARIANT_A, 1)).rejects.toThrow('lock failure');
    expect(f.items.size).toBe(0);
    expect(f.transaction).toHaveBeenCalledOnce();
  });

  it('rolls cart creation and item writes back when a later transactional read fails', async () => {
    const f = setup();
    f.setFailOnResponse(true);
    await expect(f.service.addItem(USER_A, VARIANT_A, 1)).rejects.toThrow('cart response query failed');
    expect(f.carts.has(USER_A)).toBe(false);
    expect(f.items.size).toBe(0);
  });

  it('uses a recursive category ancestry query so inactive parents make products unavailable', async () => {
    const f = setup({ categoryActive: false });
    f.carts.set(USER_A, `cart-${USER_A}`);
    f.items.set(`${`cart-${USER_A}`}:${VARIANT_A}`, { id: 'stored-item', userId: `cart-${USER_A}`, variantId: VARIANT_A, quantity: 1 });
    const cart = await f.service.getCart(USER_A);
    expect(cart.items[0].unavailableReason).toBe('category_unavailable');
    expect(f.readQuery.mock.calls.length).toBeGreaterThan(1);
    expect(f.query.mock.calls.some(([sql]) => String(sql).includes('WITH RECURSIVE category_ancestors'))).toBe(true);
  });
});
