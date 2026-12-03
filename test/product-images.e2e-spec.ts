import { Body, BadRequestException, Controller, Post, ServiceUnavailableException, ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { request as httpRequest } from 'node:http';
import type { IncomingMessage, ClientRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { configureApiBodyParsers } from '../src/http/body-parsers.js';
import { JwtAuthGuard } from '../src/modules/auth/jwt-auth.guard.js';
import { SellerAccessGuard } from '../src/modules/sellers/seller-access.guard.js';
import { ProductImagesService } from '../src/products/product-images.service.js';
import { SellerProductImagesController } from '../src/products/product-images.controller.js';
import { ProductImageUploadAdmission } from '../src/products/product-image-upload-admission.js';

const userId = '00000000-0000-4000-8000-000000000001';
const productId = '00000000-0000-4000-8000-000000000002';
const imageId = '00000000-0000-4000-8000-000000000003';

@Controller('__test/body-parser')
class BodyParserProbeController {
  @Post('json')
  json(@Body() body: unknown) { return body; }

  @Post('form')
  form(@Body() body: unknown) { return body; }
}

type OpenRequest = { request: ClientRequest; response: Promise<IncomingMessage> };

describe('Product image routes (e2e)', () => {
  let app: INestApplication<App>;
  const images = {
    list: vi.fn().mockResolvedValue([{ id: imageId, status: 'ready', isPrimary: true }]),
    createUploadIntent: vi.fn().mockResolvedValue({ id: imageId, uploadUrl: 'https://signed.invalid/put' }),
    uploadContent: vi.fn().mockResolvedValue(undefined),
    confirmUpload: vi.fn().mockResolvedValue({ id: imageId, status: 'ready' }),
    setPrimary: vi.fn().mockResolvedValue({ id: imageId, isPrimary: true }),
    updateOrder: vi.fn().mockResolvedValue({ id: imageId, sortOrder: 1 }),
    updateAltText: vi.fn().mockResolvedValue({ id: imageId, altText: 'front' }),
    delete: vi.fn().mockResolvedValue(undefined),
  };

  beforeAll(async () => {
    const moduleBuilder = Test.createTestingModule({
      controllers: [SellerProductImagesController, BodyParserProbeController],
      providers: [
        { provide: ProductImagesService, useValue: images },
        ProductImageUploadAdmission,
      ],
    });
    moduleBuilder.overrideGuard(JwtAuthGuard).useValue({
      canActivate: (context: { switchToHttp: () => { getRequest: () => { user?: unknown } } }) => {
        context.switchToHttp().getRequest().user = { sub: userId };
        return true;
      },
    });
    moduleBuilder.overrideGuard(SellerAccessGuard).useValue({ canActivate: () => true });
    const module = await moduleBuilder.compile();
    app = module.createNestApplication({ bodyParser: false });
    configureApiBodyParsers(app);
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => app.close());

  beforeEach(() => {
    vi.clearAllMocks();
    images.uploadContent.mockResolvedValue(undefined);
  });

  it('requires a valid MIME, size, and checksum for upload intents', async () => {
    await request(app.getHttpServer())
      .post(`/seller/products/${productId}/images/upload-intents`)
      .send({ contentType: 'image/svg+xml', sizeBytes: 12, checksumSha256: 'bad' })
      .expect(400);
    expect(images.createUploadIntent).not.toHaveBeenCalled();
  });

  it('routes owner image listing with the authenticated user and product IDs', async () => {
    await request(app.getHttpServer())
      .get(`/seller/products/${productId}/images`)
      .expect(200)
      .expect([{ id: imageId, status: 'ready', isPrimary: true }]);
    expect(images.list).toHaveBeenCalledWith(userId, productId);
  });

  it('keeps JSON and URL-encoded parsing enabled for ordinary API routes', async () => {
    await request(app.getHttpServer())
      .post('/__test/body-parser/json')
      .send({ ok: true, count: 2 })
      .expect(201)
      .expect({ ok: true, count: 2 });
    await request(app.getHttpServer())
      .post('/__test/body-parser/form')
      .type('form')
      .send({ ok: 'true', count: '2' })
      .expect(201)
      .expect({ ok: 'true', count: '2' });
  });

  it('routes binary upload bodies through the authenticated seller endpoint', async () => {
    const body = Buffer.from('binary image request body');
    await request(app.getHttpServer())
      .put(`/seller/products/${productId}/images/${imageId}/content`)
      .set('content-type', 'image/png')
      .send(body)
      .expect(204);
    expect(images.uploadContent).toHaveBeenCalledWith(
      userId, productId, imageId, expect.any(Object), 'image/png', String(body.length),
    );
  });

  it('admits only three concurrent uploads without queuing the fourth, then admits a new upload after release', async () => {
    let entered = 0;
    let resolveThreeEntered!: () => void;
    const threeEntered = new Promise<void>((resolve) => { resolveThreeEntered = resolve; });
    const releaseUploads: Array<() => void> = [];
    images.uploadContent.mockImplementation(() => {
      entered += 1;
      if (entered === 3) resolveThreeEntered();
      if (entered <= 3) return new Promise<void>((resolve) => releaseUploads.push(resolve));
      return Promise.resolve();
    });

    const makeUpload = () => request(app.getHttpServer())
      .put(`/seller/products/${productId}/images/${imageId}/content`)
      .set('content-type', 'image/png')
      .send(Buffer.from('image'));
    const firstThree = [makeUpload(), makeUpload(), makeUpload()].map((upload) => upload.then((response) => response));
    await threeEntered;

    await makeUpload().expect(429);
    expect(images.uploadContent).toHaveBeenCalledTimes(3);

    releaseUploads.forEach((release) => release());
    const firstThreeResponses = await Promise.all(firstThree);
    expect(firstThreeResponses.map((response) => response.status)).toEqual([204, 204, 204]);
    await makeUpload().expect(204);
    expect(images.uploadContent).toHaveBeenCalledTimes(4);
  });

  it('skips JSON and form parsing on upload routes and rejects a fourth open body before it is completed', async () => {
    let entered = 0;
    let resolveThreeEntered!: () => void;
    const threeEntered = new Promise<void>((resolve) => { resolveThreeEntered = resolve; });
    const releaseUploads: Array<() => void> = [];
    images.uploadContent.mockImplementation(() => {
      entered += 1;
      if (entered === 3) resolveThreeEntered();
      return new Promise<void>((resolve) => releaseUploads.push(resolve));
    });

    const openUpload = (contentType: string, partialBody: string): OpenRequest => {
      const address = app.getHttpServer().address() as AddressInfo;
      const req = httpRequest({
        hostname: '127.0.0.1',
        port: address.port,
        method: 'PUT',
        path: `/seller/products/${productId}/images/${imageId}/content`,
        headers: { 'content-type': contentType, 'transfer-encoding': 'chunked' },
      });
      req.on('error', () => undefined);
      const response = new Promise<IncomingMessage>((resolve) => {
        req.once('response', (incoming) => {
          incoming.resume();
          resolve(incoming);
        });
      });
      req.write(partialBody);
      return { request: req, response };
    };

    const accepted = [
      openUpload('image/png', 'binary-prefix'),
      openUpload('application/json', '{"incomplete":'),
      openUpload('application/x-www-form-urlencoded', 'incomplete='),
    ];
    await threeEntered;
    expect(images.uploadContent).toHaveBeenCalledTimes(3);

    for (const [contentType, partialBody] of [
      ['application/json', '{"stillIncomplete":'],
      ['application/x-www-form-urlencoded', 'stillIncomplete='],
    ]) {
      const denied = openUpload(contentType, partialBody);
      const response = await denied.response;
      expect(response.statusCode).toBe(429);
      expect(denied.request.writableEnded).toBe(false);
      expect(images.uploadContent).toHaveBeenCalledTimes(3);
      denied.request.destroy();
    }

    releaseUploads.forEach((release) => release());
    const acceptedResponses = await Promise.all(accepted.map(({ response }) => response));
    expect(acceptedResponses.map((response) => response.statusCode)).toEqual([204, 204, 204]);
    accepted.forEach(({ request: req }) => req.destroy());
  });

  it('releases an upload slot after validation and storage failures', async () => {
    const makeUpload = () => request(app.getHttpServer())
      .put(`/seller/products/${productId}/images/${imageId}/content`)
      .set('content-type', 'image/png')
      .send(Buffer.from('image'));

    images.uploadContent.mockRejectedValueOnce(new BadRequestException('invalid upload'));
    await makeUpload().expect(400);
    await makeUpload().expect(204);

    images.uploadContent.mockRejectedValueOnce(new ServiceUnavailableException('storage unavailable'));
    await makeUpload().expect(503);
    await makeUpload().expect(204);
    expect(images.uploadContent).toHaveBeenCalledTimes(4);
  });

  it('returns 204 for image deletion and passes the authenticated owner ID', async () => {
    await request(app.getHttpServer())
      .delete(`/seller/products/${productId}/images/${imageId}`)
      .expect(204);
    expect(images.delete).toHaveBeenCalledWith(userId, productId, imageId);
  });
});
