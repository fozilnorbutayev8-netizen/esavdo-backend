import type { INestApplication } from '@nestjs/common';
import { json, urlencoded } from 'express';
import type { RequestHandler } from 'express';

const productImageContentRoute = /^\/(?:seller|admin)\/products\/[^/]+\/images\/[^/]+\/content\/?$/;

/** Keep the normal parsers for API routes, but leave upload bodies as streams. */
export function configureApiBodyParsers(app: INestApplication): void {
  const parsers: RequestHandler[] = [json(), urlencoded({ extended: true })];
  for (const parser of parsers) {
    const skipUploadBodyParsing: RequestHandler = (req, res, next) => {
      if (req.method === 'PUT' && productImageContentRoute.test(req.path)) {
        next();
        return;
      }
      parser(req, res, next);
    };
    app.use(skipUploadBodyParsing);
  }
}
