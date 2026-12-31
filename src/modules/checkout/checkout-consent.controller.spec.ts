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
import { CheckoutConsentController } from './checkout-consent.controller.js';
import { CheckoutConsentService } from './checkout-consent.service.js';

const buyer = '00000000-0000-4000-8000-000000000001';
const nonBuyer = '00000000-0000-4000-8000-000000000002';
const quote = '00000000-0000-4000-8000-000000000003';
const item = '00000000-0000-4000-8000-000000000004';
const shipment = '00000000-0000-4000-8000-000000000005';
const consent = '00000000-0000-4000-8000-000000000006';
const body = { quoteId: quote, quoteHash: 'a'.repeat(64), accept: true, selectedCartItemIds: [item],
  acceptedShipmentPlan: [{ quoteShipmentId: shipment, deliveryFee: '5000' }] };
const jwt = new JwtService({ secret: 'consent-test-secret-with-at-least-32-bytes' });
const authorization = (sub: string) => 'Bearer ' + jwt.sign({ sub, sid: TEST_SESSION_ID }, { expiresIn: '1h' });

describe('CheckoutConsentController', () => {
  let app: INestApplication<App>;
  const service = { create: vi.fn(async () => ({ id: consent })), getOwned: vi.fn(async () => ({ id: consent })) };
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [CheckoutConsentController],
      providers: [JwtAuthGuard, createTestCurrentUserLoaderProvider(), RolesGuard,
        { provide: Reflector, useValue: new Reflector() }, { provide: JwtService, useValue: jwt },
        { provide: RolesService, useValue: { userHasAnyRole: vi.fn(async (id: string) => id === buyer) } },
        { provide: CheckoutConsentService, useValue: service }],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });
  afterAll(async () => app.close());
  it('requires a buyer and explicit, well-formed acceptance', async () => {
    await request(app.getHttpServer()).post('/checkout/consents').send(body).expect(401);
    await request(app.getHttpServer()).post('/checkout/consents').set('Authorization', authorization(nonBuyer)).send(body).expect(403);
    for (const invalid of [
      { ...body, accept: false }, { ...body, selectedCartItemIds: [] },
      { ...body, quoteHash: 'invalid' }, { ...body, price: '1' },
      { ...body, acceptedShipmentPlan: [{ quoteShipmentId: shipment, deliveryFee: 5000 }] },
      { ...body, acceptedShipmentPlan: [{ quoteShipmentId: shipment, deliveryFee: '5000', extra: true }] },
    ]) {
      await request(app.getHttpServer()).post('/checkout/consents').set('Authorization', authorization(buyer)).send(invalid).expect(400);
    }
    expect(service.create).not.toHaveBeenCalled();
  });
  it('uses the authenticated buyer for creation and lookup', async () => {
    await request(app.getHttpServer()).post('/checkout/consents').set('Authorization', authorization(buyer)).send(body).expect(201);
    expect(service.create).toHaveBeenCalledWith(buyer,body);
    await request(app.getHttpServer()).get('/checkout/consents/' + consent).set('Authorization', authorization(buyer)).expect(200);
    expect(service.getOwned).toHaveBeenCalledWith(buyer,consent);
    await request(app.getHttpServer()).get('/checkout/consents/invalid').set('Authorization', authorization(buyer)).expect(400);
  });
});
