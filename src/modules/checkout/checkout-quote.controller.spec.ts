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
import { CheckoutQuoteController } from './checkout-quote.controller.js';
import { CheckoutQuoteService } from './checkout-quote.service.js';

const buyer = '00000000-0000-4000-8000-000000000001';
const nonBuyer = '00000000-0000-4000-8000-000000000002';
const address = '00000000-0000-4000-8000-000000000003';
const quote = '00000000-0000-4000-8000-000000000004';
const jwt = new JwtService({ secret: 'quote-test-secret-with-at-least-32-bytes' });
const authorization = (sub: string) => 'Bearer ' + jwt.sign({ sub, sid: TEST_SESSION_ID }, { expiresIn: '1h' });

describe('CheckoutQuoteController', () => {
  let app: INestApplication<App>;
  const service = { create: vi.fn(async () => ({ id: quote })), getOwned: vi.fn(async () => ({ id: quote })) };
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [CheckoutQuoteController],
      providers: [JwtAuthGuard, createTestCurrentUserLoaderProvider(), RolesGuard,
        { provide: Reflector, useValue: new Reflector() }, { provide: JwtService, useValue: jwt },
        { provide: RolesService, useValue: { userHasAnyRole: vi.fn(async (id: string) => id === buyer) } },
        { provide: CheckoutQuoteService, useValue: service }],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });
  afterAll(async () => app.close());
  it('requires a buyer token and rejects client-supplied prices', async () => {
    await request(app.getHttpServer()).post('/checkout/quotes').send({ addressId: address }).expect(401);
    await request(app.getHttpServer()).post('/checkout/quotes').set('Authorization', authorization(nonBuyer))
      .send({ addressId: address }).expect(403);
    await request(app.getHttpServer()).post('/checkout/quotes').set('Authorization', authorization(buyer))
      .send({ addressId: address, price: 1 }).expect(400);
    await request(app.getHttpServer()).post('/checkout/quotes').set('Authorization', authorization(buyer))
      .send({ addressId: 'invalid' }).expect(400);
  });
  it('passes the authenticated buyer and validates the quote identifier', async () => {
    await request(app.getHttpServer()).post('/checkout/quotes').set('Authorization', authorization(buyer))
      .send({ addressId: address, promoCodes: ['SAVE'] }).expect(201);
    expect(service.create).toHaveBeenCalledWith(buyer, address, ['SAVE'], undefined);
    await request(app.getHttpServer()).get('/checkout/quotes/' + quote)
      .set('Authorization', authorization(buyer)).expect(200);
    expect(service.getOwned).toHaveBeenCalledWith(buyer, quote);
    await request(app.getHttpServer()).get('/checkout/quotes/invalid')
      .set('Authorization', authorization(buyer)).expect(400);
  });
});
