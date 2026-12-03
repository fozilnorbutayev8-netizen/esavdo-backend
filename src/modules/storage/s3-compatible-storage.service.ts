import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createHash } from 'node:crypto';
import {
  Injectable,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import type {
  ObjectStorage,
  PresignedUploadRequest,
} from './storage.interface.js';
import { StoredObjectRejectedError } from './storage.interface.js';
import type { ObjectStorageConfig } from './storage.config.js';

const DEFAULT_UPLOAD_URL_TTL_SECONDS = 300;
const MAX_UPLOAD_URL_TTL_SECONDS = 900;
const MAX_DOWNLOAD_URL_TTL_SECONDS = 900;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

@Injectable()
export class S3CompatibleStorageService
  implements ObjectStorage, OnModuleDestroy
{
  constructor(
    private readonly client: S3Client,
    private readonly config: ObjectStorageConfig,
  ) {}

  onModuleDestroy(): void {
    this.client.destroy();
  }

  async createPresignedUploadUrl(
    request: PresignedUploadRequest,
  ): Promise<string> {
    validateObjectKey(request.key);
    validateSha256Checksum(request.checksumSha256);
    if (
      !request.contentType.trim() ||
      containsControlCharacters(request.contentType)
    ) {
      throw new Error('contentType must be a valid non-empty value');
    }
    if (request.contentLength !== undefined &&
      (!Number.isSafeInteger(request.contentLength) || request.contentLength < 1 || request.contentLength > MAX_UPLOAD_BYTES)) {
      throw new Error('contentLength must be between 1 and 10485760');
    }

    const expiresIn = request.expiresInSeconds ?? DEFAULT_UPLOAD_URL_TTL_SECONDS;
    if (
      !Number.isInteger(expiresIn) ||
      expiresIn < 1 ||
      expiresIn > MAX_UPLOAD_URL_TTL_SECONDS
    ) {
      throw new Error('expiresInSeconds must be between 1 and 900');
    }

    try {
      const signableHeaders = new Set(['content-type']);
      if (request.contentLength !== undefined) signableHeaders.add('content-length');
      return await getSignedUrl(
        this.client,
        new PutObjectCommand({
          Bucket: this.config.bucket,
          Key: request.key,
          ContentType: request.contentType,
          ChecksumSHA256: request.checksumSha256,
          ...(request.contentLength === undefined ? {} : { ContentLength: request.contentLength }),
        }),
        {
          expiresIn,
          signableHeaders,
          unhoistableHeaders: new Set(['x-amz-checksum-sha256']),
        },
      );
    } catch {
      throw new ServiceUnavailableException('Object storage is unavailable');
    }
  }

  async deleteObject(key: string): Promise<void> {
    validateObjectKey(key);
    try {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: this.config.bucket, Key: key }),
      );
    } catch {
      throw new ServiceUnavailableException('Object storage is unavailable');
    }
  }

  async uploadObject(request: {
    key: string;
    body: Uint8Array;
    contentType: string;
    checksumSha256: string;
  }): Promise<void> {
    validateObjectKey(request.key);
    validateSha256Checksum(request.checksumSha256);
    if (!request.body.byteLength || request.body.byteLength > MAX_UPLOAD_BYTES) {
      throw new Error('Object body must be between 1 and 10485760 bytes');
    }
    if (!request.contentType.trim() || containsControlCharacters(request.contentType)) {
      throw new Error('contentType must be a valid non-empty value');
    }
    if (createHash('sha256').update(request.body).digest('base64') !== request.checksumSha256) {
      throw new Error('Object body checksum does not match');
    }
    try {
      await this.client.send(new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: request.key,
        Body: request.body,
        ContentLength: request.body.byteLength,
        ContentType: request.contentType,
        ChecksumSHA256: request.checksumSha256,
      }));
    } catch {
      throw new ServiceUnavailableException('Object storage is unavailable');
    }
  }

  async createPresignedDownloadUrl(key: string, expiresInSeconds = MAX_DOWNLOAD_URL_TTL_SECONDS): Promise<string> {
    validateObjectKey(key);
    if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > MAX_DOWNLOAD_URL_TTL_SECONDS) {
      throw new Error('expiresInSeconds must be between 1 and 900');
    }
    try {
      return await getSignedUrl(
        this.client,
        new GetObjectCommand({ Bucket: this.config.bucket, Key: key }),
        { expiresIn: expiresInSeconds },
      );
    } catch {
      throw new ServiceUnavailableException('Object storage is unavailable');
    }
  }

  async readObject(key: string, maxBytes: number): Promise<{ body: Uint8Array; contentType: string | null }> {
    validateObjectKey(key);
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error('maxBytes must be positive');
    try {
      const result = await this.client.send(new GetObjectCommand({ Bucket: this.config.bucket, Key: key }));
      if (!result.Body) throw new Error('Object body is missing');
      if (result.ContentLength === undefined || !Number.isSafeInteger(result.ContentLength) || result.ContentLength < 0) {
        destroyBody(result.Body);
        throw new Error('Object body or length is missing or invalid');
      }
      if (result.ContentLength > maxBytes) {
        destroyBody(result.Body);
        throw new StoredObjectRejectedError();
      }
      const body = await readBoundedBody(result.Body, maxBytes);
      if (body.byteLength !== result.ContentLength) throw new StoredObjectRejectedError();
      return { body, contentType: result.ContentType ?? null };
    } catch (error) {
      if (error instanceof StoredObjectRejectedError) throw error;
      throw new ServiceUnavailableException('Object storage is unavailable');
    }
  }
}

async function readBoundedBody(body: unknown, maxBytes: number): Promise<Buffer> {
  if (body instanceof Uint8Array) {
    if (body.byteLength > maxBytes) throw new StoredObjectRejectedError();
    return Buffer.from(body);
  }
  const stream = body as AsyncIterable<Uint8Array>;
  if (!stream || typeof stream[Symbol.asyncIterator] !== 'function') {
    destroyBody(body);
    throw new Error('Object body is not a readable byte stream');
  }
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  try {
    for await (const chunk of stream) {
      const bytes = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      if (bytes.byteLength > maxBytes - totalBytes) {
        destroyBody(body);
        throw new StoredObjectRejectedError();
      }
      totalBytes += bytes.byteLength;
      chunks.push(bytes);
    }
  } catch (error) {
    if (error instanceof StoredObjectRejectedError) throw error;
    destroyBody(body);
    throw error;
  }
  return Buffer.concat(chunks, totalBytes);
}

function destroyBody(body: unknown): void {
  if (!body || typeof body !== 'object') return;
  const stream = body as { destroy?: () => void; cancel?: () => Promise<void> };
  if (typeof stream.destroy === 'function') {
    try { stream.destroy(); } catch { /* best-effort stream cancellation */ }
  } else if (typeof stream.cancel === 'function') {
    try { void stream.cancel().catch(() => undefined); } catch { /* best-effort stream cancellation */ }
  }
}

function validateSha256Checksum(checksum: string): void {
  const bytes = Buffer.from(checksum, 'base64');
  if (bytes.length !== 32 || bytes.toString('base64') !== checksum) {
    throw new Error('checksumSha256 must be a base64-encoded SHA-256 digest');
  }
}

export function validateObjectKey(key: string): void {
  if (
    !key ||
    key.length > 1024 ||
    key.startsWith('/') ||
    key.includes('\\') ||
    containsControlCharacters(key) ||
    key.split('/').some((segment) => !segment || segment === '.' || segment === '..')
  ) {
    throw new Error('Object key is invalid');
  }
}

function containsControlCharacters(value: string): boolean {
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code <= 31 || code === 127) {
      return true;
    }
  }
  return false;
}

export function createS3Client(config: ObjectStorageConfig): S3Client {
  return new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
}
