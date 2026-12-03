import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestCurrentUserLoaderProvider, TEST_SESSION_ID } from '../../../test/support/test-current-user-loader.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { RolesGuard } from '../roles/roles.guard.js';
import { RolesService } from '../roles/roles.service.js';
import { CartController } from './cart.controller.js';
import { CartService } from './cart.service.js';

const SECRET = 'cart-controller-test-secret-with-enough-entropy';
const BUYER_A = '00000000-0000-4000-8000-000000000001';
const BUYER_B = '00000000-0000-4000-8000-000000000002';
const NON_BUYER = '00000000-0000-4000-8000-000000000003';
const VARIANT = '00000000-0000-4000-8000-000000000004';

describe('CartController (HTTP)', () => {
  let app: INestApplication<App>;
  let jwt: JwtService;
  let service: {
    getCart: ReturnType<typeof vi.fn>;
    addItem: ReturnType<typeof vi.fn>;
    updateItem: ReturnType<typeof vi.fn>;
    removeItem: ReturnType<typeof vi.fn>;
    clearCart: ReturnType<typeof vi.fn>;
  };

  const authorization = (userId: string) => `Bearer ${jwt.sign({ sub: userId, sid: TEST_SESSION_ID })}`;
  const emptyCart = {
    currency: 'UZS', itemCount: 0, totalQuantity: 0, subtotalUzs: '0', canCheckout: false, items: [],
  };

  beforeEach(async () => {
    jwt = new JwtService({ secret: SECRET, signOptions: { expiresIn: '1d' } });
    service = {
      getCart: vi.fn(async (userId: string) => ({ ...emptyCart, ownerForTest: userId })),
      addItem: vi.fn(async (_userId: string, _variantId: string, _quantity: number) => emptyCart),
      updateItem: vi.fn(async () => emptyCart),
      removeItem: vi.fn(async () => undefined),
      clearCart: vi.fn(async () => undefined),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [CartController],
      providers: [
        JwtAuthGuard,
        createTestCurrentUserLoaderProvider(),
        RolesGuard,
        { provide: Reflector, useValue: new Reflector() },
        { provide: JwtService, useValue: jwt },
        { provide: RolesService, useValue: {
          userHasAnyRole: vi.fn(async (userId: string, required: string[]) => userId !== NON_BUYER && required.includes('buyer')),
        } },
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

  it('requires a valid JWT and buyer role', async () => {
    await request(app.getHttpServer()).get('/cart').expect(401);
    await request(app.getHttpServer()).get('/cart').set('Authorization', authorization(NON_BUYER)).expect(403);
    expect(service.getCart).not.toHaveBeenCalled();
  });

  it('isolates carts by principal derived from the verified JWT', async () => {
    await request(app.getHttpServer()).get('/cart').set('Authorization', authorization(BUYER_A)).expect(200)
      .expect((response) => expect(response.body.ownerForTest).toBe(BUYER_A));
    await request(app.getHttpServer()).get('/cart').set('Authorization', authorization(BUYER_B)).expect(200)
      .expect((response) => expect(response.body.ownerForTest).toBe(BUYER_B));
    expect(service.getCart).toHaveBeenNthCalledWith(1, BUYER_A);
    expect(service.getCart).toHaveBeenNthCalledWith(2, BUYER_B);
  });

  it('supports add and patch with validated input and without client price/user/cart identity', async () => {
    await request(app.getHttpServer()).post('/cart/items').set('Authorization', authorization(BUYER_A))
      .send({ variantId: VARIANT, quantity: 2 }).expect(201);
    await request(app.getHttpServer()).patch(`/cart/items/${VARIANT}`).set('Authorization', authorization(BUYER_A))
      .send({ quantity: 3 }).expect(200);
    await request(app.getHttpServer()).post('/cart/items').set('Authorization', authorization(BUYER_A))
      .send({ variantId: VARIANT, quantity: 1, priceUzs: 1, userId: BUYER_B, cartId: 'foreign-cart' }).expect(400);
    await request(app.getHttpServer()).post('/cart/items').set('Authorization', authorization(BUYER_A))
      .send({ variantId: 'bad-id', quantity: 1 }).expect(400);
    await request(app.getHttpServer()).patch('/cart/items/not-a-uuid').set('Authorization', authorization(BUYER_A))
      .send({ quantity: 1 }).expect(400);
    expect(service.addItem).toHaveBeenCalledWith(BUYER_A, VARIANT, 2);
    expect(service.updateItem).toHaveBeenCalledWith(BUYER_A, VARIANT, 3);
    expect(service.addItem).toHaveBeenCalledTimes(1);
  });

  it('returns the unavailable item metadata returned by the service', async () => {
    service.getCart.mockResolvedValue({
      currency: 'UZS', itemCount: 1, totalQuantity: 1, subtotalUzs: '0', canCheckout: false,
      items: [{ variantId: VARIANT, product: { id: 'p', name: 'X' }, variant: { id: VARIANT, name: 'Y' }, quantity: 1, unitPriceUzs: 100, lineTotalUzs: '100', available: false, unavailableReason: 'category_unavailable' }],
    });
    await request(app.getHttpServer()).get('/cart').set('Authorization', authorization(BUYER_A)).expect(200)
      .expect((response) => expect(response.body.items[0]).toMatchObject({ available: false, unavailableReason: 'category_unavailable' }));
  });

  it('deletes one item or clears the cart with idempotent 204 responses', async () => {
    await request(app.getHttpServer()).delete(`/cart/items/${VARIANT}`).set('Authorization', authorization(BUYER_A)).expect(204);
    await request(app.getHttpServer()).delete('/cart').set('Authorization', authorization(BUYER_A)).expect(204);
    expect(service.removeItem).toHaveBeenCalledWith(BUYER_A, VARIANT);
    expect(service.clearCart).toHaveBeenCalledWith(BUYER_A);
  });
});
