import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { ObjectStorageConfig } from './storage.config.js';
import { StoredObjectRejectedError } from './storage.interface.js';
import {
  createS3Client,
  S3CompatibleStorageService,
} from './s3-compatible-storage.service.js';

vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: vi.fn(),
}));

const config: ObjectStorageConfig = {
  endpoint: 'http://127.0.0.1:8333',
  region: 'us-east-1',
  bucket: 'private-assets',
  accessKeyId: 'non-secret-test-access-key',
  secretAccessKey: 'non-secret-test-secret-key',
  forcePathStyle: true,
};

const validChecksumSha256 = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

describe('S3CompatibleStorageService', () => {
  const send = vi.fn();
  const client = { send } as unknown as S3Client;
  let storage: S3CompatibleStorageService;

  beforeEach(() => {
    vi.clearAllMocks();
    storage = new S3CompatibleStorageService(client, config);
  });

  it('configures the AWS S3 client for an endpoint and path-style addressing', async () => {
    const s3Client = createS3Client(config);
    expect(await s3Client.config.endpoint()).toEqual(
      expect.objectContaining({
        protocol: 'http:',
        hostname: '127.0.0.1',
        port: 8333,
      }),
    );
    expect(await s3Client.config.region()).toBe('us-east-1');
    expect(s3Client.config.forcePathStyle).toBe(true);
    expect(await s3Client.config.credentials()).toEqual(
      expect.objectContaining({
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      }),
    );
    s3Client.destroy();
  });

  it('creates a short-lived presigned upload URL for the private bucket', async () => {
    vi.mocked(getSignedUrl).mockResolvedValue('https://signed.example.test/upload');

    await expect(
      storage.createPresignedUploadUrl({
        key: 'products/item/image.webp',
        contentType: 'image/webp',
        checksumSha256: validChecksumSha256,
      }),
    ).resolves.toBe('https://signed.example.test/upload');

    expect(getSignedUrl).toHaveBeenCalledWith(
      client,
      expect.any(PutObjectCommand),
      {
        expiresIn: 300,
        signableHeaders: new Set(['content-type']),
        unhoistableHeaders: new Set(['x-amz-checksum-sha256']),
      },
    );
    const command = vi.mocked(getSignedUrl).mock.calls[0]?.[1];
    expect(command?.input).toEqual({
      Bucket: 'private-assets',
      Key: 'products/item/image.webp',
      ContentType: 'image/webp',
      ChecksumSHA256: validChecksumSha256,
    });
  });

  it('signs an exact content length when the caller provides it', async () => {
    vi.mocked(getSignedUrl).mockResolvedValue('https://signed.example.test/upload');
    await storage.createPresignedUploadUrl({
      key: 'products/item/image.webp', contentType: 'image/webp',
      checksumSha256: validChecksumSha256, contentLength: 128,
    });
    expect(getSignedUrl).toHaveBeenCalledWith(client, expect.any(PutObjectCommand), expect.objectContaining({
      signableHeaders: new Set(['content-type', 'content-length']),
    }));
    expect(vi.mocked(getSignedUrl).mock.calls.at(-1)?.[1]?.input).toMatchObject({ ContentLength: 128 });
  });

  it('rejects keys and upload URL lifetimes outside the safe range', async () => {
    await expect(
      storage.createPresignedUploadUrl({ key: '../secret', contentType: 'image/png' }),
    ).rejects.toThrow('Object key is invalid');
    await expect(
      storage.createPresignedUploadUrl({
        key: 'products/image.png',
        contentType: 'image/png',
        checksumSha256: validChecksumSha256,
        expiresInSeconds: 901,
      }),
    ).rejects.toThrow('expiresInSeconds must be between 1 and 900');
  });

  it('rejects checksums that are not canonical base64 SHA-256 digests', async () => {
    await expect(
      storage.createPresignedUploadUrl({
        key: 'products/item/image.webp',
        contentType: 'image/webp',
        checksumSha256: 'not-a-checksum',
      }),
    ).rejects.toThrow('checksumSha256 must be a base64-encoded SHA-256 digest');
  });

  it('rejects content lengths outside the 10 MiB image upload limit', async () => {
    for (const contentLength of [0, -1, 10 * 1024 * 1024 + 1, 1.5]) {
      await expect(storage.createPresignedUploadUrl({
        key: 'products/item/image.webp', contentType: 'image/webp',
        checksumSha256: validChecksumSha256, contentLength,
      })).rejects.toThrow('contentLength must be between 1 and 10485760');
    }
  });

  it('deletes an object from the configured private bucket', async () => {
    send.mockResolvedValue({});

    await storage.deleteObject('products/item/image.webp');

    expect(send).toHaveBeenCalledWith(expect.any(DeleteObjectCommand));
    expect(send.mock.calls[0]?.[0].input).toEqual({
      Bucket: 'private-assets',
      Key: 'products/item/image.webp',
    });
  });

  it('writes a verified bounded object with the SDK checksum', async () => {
    const bytes = Buffer.from('safe-test-image');
    const checksumSha256 = createHash('sha256').update(bytes).digest('base64');
    send.mockResolvedValue({});
    await storage.uploadObject({ key: 'products/item/image.webp', body: bytes, contentType: 'image/webp', checksumSha256 });
    const command = send.mock.calls[0]?.[0] as PutObjectCommand;
    expect(command.input).toMatchObject({
      Bucket: 'private-assets', Key: 'products/item/image.webp', Body: bytes,
      ContentLength: bytes.length, ContentType: 'image/webp', ChecksumSHA256: checksumSha256,
    });
  });

  it('rejects a body above 10 MiB before sending it to S3', async () => {
    await expect(storage.uploadObject({
      key: 'products/item/image.webp', body: Buffer.alloc(10 * 1024 * 1024 + 1),
      contentType: 'image/webp', checksumSha256: validChecksumSha256,
    })).rejects.toThrow('Object body must be between 1 and 10485760 bytes');
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects a checksum mismatch before sending an object to S3', async () => {
    await expect(storage.uploadObject({
      key: 'products/item/image.webp', body: Buffer.from('actual-body'),
      contentType: 'image/webp', checksumSha256: validChecksumSha256,
    })).rejects.toThrow('Object body checksum does not match');
    expect(send).not.toHaveBeenCalled();
  });

  it('creates a short-lived private object download URL', async () => {
    vi.mocked(getSignedUrl).mockResolvedValue('https://signed.example.test/download');
    await expect(storage.createPresignedDownloadUrl('products/item/image.webp')).resolves.toBe('https://signed.example.test/download');
    expect(getSignedUrl).toHaveBeenCalledWith(client, expect.any(GetObjectCommand), { expiresIn: 900 });
    expect(vi.mocked(getSignedUrl).mock.calls[0]?.[1]?.input).toEqual({ Bucket: 'private-assets', Key: 'products/item/image.webp' });
  });

  it('reads bounded object bytes and returns only content metadata', async () => {
    const bytes = Buffer.from('safe-test-image');
    send.mockResolvedValue({
      ContentLength: bytes.length,
      ContentType: 'image/webp',
      Body: (async function* () { yield bytes.subarray(0, 5); yield bytes.subarray(5); })(),
    });
    await expect(storage.readObject('products/item/image.webp', 100)).resolves.toEqual({ body: bytes, contentType: 'image/webp' });
    expect(send).toHaveBeenCalledWith(expect.any(GetObjectCommand));
  });

  it('stops consuming a streamed object when the actual byte limit is exceeded', async () => {
    const destroy = vi.fn();
    let emitted = 0;
    const body = {
      async *[Symbol.asyncIterator]() {
        emitted += 1; yield Buffer.from('abc');
        emitted += 1; yield Buffer.from('d');
        emitted += 1; yield Buffer.from('never-buffer-this');
      },
      destroy,
    };
    send.mockResolvedValue({ ContentLength: 3, ContentType: 'image/webp', Body: body });
    await expect(storage.readObject('products/item/image.webp', 3)).rejects.toBeInstanceOf(StoredObjectRejectedError);
    expect(emitted).toBe(2);
    expect(destroy).toHaveBeenCalledOnce();
  });

  it('rejects when streamed byte length does not match Content-Length metadata', async () => {
    send.mockResolvedValue({
      ContentLength: 4,
      ContentType: 'image/webp',
      Body: (async function* () { yield Buffer.from('abc'); })(),
    });
    await expect(storage.readObject('products/item/image.webp', 10)).rejects.toBeInstanceOf(StoredObjectRejectedError);
  });

  it('rejects invalid download URL lifetimes', async () => {
    await expect(storage.createPresignedDownloadUrl('products/item/image.webp', 901)).rejects.toThrow('expiresInSeconds must be between 1 and 900');
  });

  it('returns a generic service error without exposing SDK error details', async () => {
    send.mockRejectedValue(new Error('credential diagnostic must not escape'));

    const error = await storage
      .deleteObject('products/item/image.webp')
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as Error).message).not.toContain('credential diagnostic');
    expect((error as Error).cause).toBeUndefined();
  });

  it('does not expose presigner errors', async () => {
    vi.mocked(getSignedUrl).mockRejectedValue(
      new Error('credential diagnostic must not escape'),
    );

    await expect(
      storage.createPresignedUploadUrl({
        key: 'products/item/image.webp',
        contentType: 'image/webp',
        checksumSha256: validChecksumSha256,
      }),
    ).rejects.toThrow('Object storage is unavailable');
  });
});
