import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { CartController } from '../src/modules/cart/cart.controller.js';
import { CartService } from '../src/modules/cart/cart.service.js';
import { CurrentUserLoader } from '../src/modules/auth/current-user-loader.service.js';
import { JwtAuthGuard } from '../src/modules/auth/jwt-auth.guard.js';
import { RolesGuard } from '../src/modules/roles/roles.guard.js';
import { RolesService } from '../src/modules/roles/roles.service.js';

const SECRET = 'cart-e2e-test-secret-with-sufficient-entropy';
const BUYER_A = '00000000-0000-4000-8000-000000000001';
const BUYER_B = '00000000-0000-4000-8000-000000000002';
const NON_BUYER = '00000000-0000-4000-8000-000000000003';
const VARIANT = '00000000-0000-4000-8000-000000000004';
const SID = '99999999-9999-4999-8999-999999999999';

describe('Cart API (e2e)', () => {
  let app: INestApplication<App>;
  let jwt: JwtService;
  let service: {
    getCart: ReturnType<typeof vi.fn>;
    addItem: ReturnType<typeof vi.fn>;
    updateItem: ReturnType<typeof vi.fn>;
    removeItem: ReturnType<typeof vi.fn>;
    clearCart: ReturnType<typeof vi.fn>;
  };
  const carts = new Map<string, { currency: 'UZS'; itemCount: number; totalQuantity: number; subtotalUzs: string; canCheckout: boolean; items: unknown[] }>();
  const blank = () => ({ currency: 'UZS' as const, itemCount: 0, totalQuantity: 0, subtotalUzs: '0', canCheckout: false, items: [] as unknown[] });
  const auth = (userId: string) => `Bearer ${jwt.sign({ sub: userId, sid: SID })}`;

  beforeEach(async () => {
    carts.clear();
    jwt = new JwtService({ secret: SECRET, signOptions: { expiresIn: '1d' } });
    service = {
      getCart: vi.fn(async (userId: string) => carts.get(userId) ?? blank()),
      addItem: vi.fn(async (userId: string, variantId: string, quantity: number) => {
        const current = carts.get(userId) ?? blank();
        const previous = current.items.find((item) => (item as { variantId: string }).variantId === variantId) as { quantity: number } | undefined;
        const nextQuantity = (previous?.quantity ?? 0) + quantity;
        const item = { variantId, product: { id: 'product-id', name: 'Savat mahsuloti' }, variant: { id: variantId, name: 'Standart' }, quantity: nextQuantity, unitPriceUzs: 1250, lineTotalUzs: String(nextQuantity * 1250), available: true };
        const result = { currency: 'UZS' as const, itemCount: previous ? current.itemCount : current.itemCount + 1, totalQuantity: current.totalQuantity + quantity, subtotalUzs: String(BigInt(current.subtotalUzs) + BigInt(quantity * 1250)), canCheckout: true, items: previous ? current.items.map((old) => (old as { variantId: string }).variantId === variantId ? item : old) : [...current.items, item] };
        carts.set(userId, result);
        return result;
      }),
      updateItem: vi.fn(async (userId: string, variantId: string, quantity: number) => {
        const current = carts.get(userId) ?? blank();
        const old = current.items.find((item) => (item as { variantId: string }).variantId === variantId);
        if (!old) return Promise.reject(new Error('missing item'));
        const currentItem = old as { unitPriceUzs: number; [key: string]: unknown };
        const item = { ...currentItem, quantity, lineTotalUzs: String(quantity * currentItem.unitPriceUzs) };
        const result = { ...current, totalQuantity: current.items.reduce((sum, row) => sum + ((row as { variantId: string }).variantId === variantId ? quantity : (row as { quantity: number }).quantity), 0), subtotalUzs: String(current.items.reduce((sum, row) => sum + BigInt(String((row as { variantId: string }).variantId === variantId ? item.lineTotalUzs : (row as { lineTotalUzs: string }).lineTotalUzs)), 0n)), items: current.items.map((row) => (row as { variantId: string }).variantId === variantId ? item : row) };
        carts.set(userId, result);
        return result;
      }),
      removeItem: vi.fn(async (userId: string, variantId: string) => {
        const current = carts.get(userId) ?? blank();
        const items = current.items.filter((item) => (item as { variantId: string }).variantId !== variantId);
        carts.set(userId, { ...current, items, itemCount: items.length, totalQuantity: items.reduce((sum, item) => sum + (item as { quantity: number }).quantity, 0), subtotalUzs: String(items.reduce((sum, item) => sum + BigInt((item as { lineTotalUzs: string }).lineTotalUzs), 0n)), canCheckout: items.length > 0 && items.every((item) => (item as { available: boolean }).available) });
      }),
      clearCart: vi.fn(async (userId: string) => carts.set(userId, blank())),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [CartController],
      providers: [
        JwtAuthGuard,
        { provide: CurrentUserLoader, useValue: { loadActiveSessionUser: vi.fn(async (sub: string, sid: string) => ({ sub, sid, phone: '+998901234567' })) } },
        RolesGuard,
        { provide: Reflector, useValue: new Reflector() },
        { provide: JwtService, useValue: jwt },
        { provide: RolesService, useValue: { userHasAnyRole: vi.fn(async (userId: string, required: string[]) => userId !== NON_BUYER && required.includes('buyer')) } },
        { provide: CartService, useValue: service },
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

  it('authenticates buyer role and isolates two users carts', async () => {
    await request(app.getHttpServer()).get('/cart').expect(401);
    await request(app.getHttpServer()).get('/cart').set('Authorization', auth(NON_BUYER)).expect(403);
    await request(app.getHttpServer()).get('/cart').set('Authorization', auth(BUYER_A)).expect(200).expect({ currency: 'UZS', itemCount: 0, totalQuantity: 0, subtotalUzs: '0', canCheckout: false, items: [] });
    await request(app.getHttpServer()).get('/cart').set('Authorization', auth(BUYER_B)).expect(200).expect({ currency: 'UZS', itemCount: 0, totalQuantity: 0, subtotalUzs: '0', canCheckout: false, items: [] });
  });

  it('adds a variant, merges repeat additions, lists the DB-priced shape, updates, removes and clears', async () => {
    const authorization = auth(BUYER_A);
    await request(app.getHttpServer()).post('/cart/items').set('Authorization', authorization).send({ variantId: VARIANT, quantity: 2 }).expect(201);
    await request(app.getHttpServer()).post('/cart/items').set('Authorization', authorization).send({ variantId: VARIANT, quantity: 1 }).expect(201);
    const listed = await request(app.getHttpServer()).get('/cart').set('Authorization', authorization).expect(200);
    expect(listed.body).toMatchObject({ currency: 'UZS', itemCount: 1, totalQuantity: 3, subtotalUzs: '3750', canCheckout: true, items: [{ variantId: VARIANT, quantity: 3, unitPriceUzs: 1250, lineTotalUzs: '3750', available: true }] });
    await request(app.getHttpServer()).patch(`/cart/items/${VARIANT}`).set('Authorization', authorization).send({ quantity: 4 }).expect(200);
    expect(service.updateItem).toHaveBeenCalledWith(BUYER_A, VARIANT, 4);
    await request(app.getHttpServer()).delete(`/cart/items/${VARIANT}`).set('Authorization', authorization).expect(204);
    await request(app.getHttpServer()).delete('/cart').set('Authorization', authorization).expect(204);
  });

  it('rejects unknown body fields, invalid quantity, and invalid path UUID', async () => {
    const authorization = auth(BUYER_A);
    await request(app.getHttpServer()).post('/cart/items').set('Authorization', authorization).send({ variantId: VARIANT, quantity: 1, priceUzs: 10 }).expect(400);
    await request(app.getHttpServer()).post('/cart/items').set('Authorization', authorization).send({ variantId: VARIANT, quantity: 100 }).expect(400);
    await request(app.getHttpServer()).patch('/cart/items/nope').set('Authorization', authorization).send({ quantity: 1 }).expect(400);
    expect(service.addItem).not.toHaveBeenCalled();
  });

  it('keeps an unavailable cart item visible and returns its safe reason', async () => {
    const authorization = auth(BUYER_A);
    carts.set(BUYER_A, { currency: 'UZS', itemCount: 1, totalQuantity: 1, subtotalUzs: '0', canCheckout: false, items: [{ variantId: VARIANT, product: { id: 'p', name: 'Item' }, variant: { id: VARIANT, name: 'Option' }, quantity: 1, unitPriceUzs: 500, lineTotalUzs: '500', available: false, unavailableReason: 'category_unavailable' }] });
    await request(app.getHttpServer()).get('/cart').set('Authorization', authorization).expect(200)
      .expect((response) => expect(response.body.items[0]).toMatchObject({ available: false, unavailableReason: 'category_unavailable' }));
  });
});
