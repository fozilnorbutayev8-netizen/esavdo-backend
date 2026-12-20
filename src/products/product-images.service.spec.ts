import { BadRequestException, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { DataSource, EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import type { ObjectStorage } from '../modules/storage/storage.interface.js';
import { ProductImageStatus } from './product-image.entity.js';
import { ProductImagesService } from './product-images.service.js';

const userId = 'seller-user-1';
const productId = '00000000-0000-4000-8000-000000000001';
const imageId = '00000000-0000-4000-8000-000000000002';

function setup(options: {
  owner?: string;
  contentType?: string;
  imageBytes?: Buffer;
  cleanupRows?: Array<{ id: string; object_key: string }>;
} = {}) {
  const bytes = options.imageBytes ?? Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);
  const checksumSha256 = createHash('sha256').update(bytes).digest('base64');
  const createPresignedUploadUrl = vi.fn().mockResolvedValue('https://signed.invalid/put');
  const uploadObject = vi.fn().mockResolvedValue(undefined);
  const deleteObject = vi.fn().mockResolvedValue(undefined);
  const managerQuery = vi.fn(async (sql: string) => {
    if (sql.includes('FOR UPDATE OF product')) return [{
      id: productId, seller_id: 'seller-profile-1', category_id: 'category-1',
      status: 'draft', owner_user_id: options.owner ?? userId,
    }];
    if (sql.includes('FROM products product JOIN seller_profiles')) return [{
      id: productId, seller_id: 'seller-profile-1', category_id: 'category-1',
      status: 'draft', owner_user_id: options.owner ?? userId,
    }];
    if (sql.includes('WITH RECURSIVE category_chain')) return [{ id: 'category-1' }];
    if (sql.includes('SELECT id, parent_id, is_active FROM categories')) return [{
      id: 'category-1', parent_id: null, is_active: true,
    }];
    if (sql.includes('count(*)::int AS count')) return [{ count: 0 }];
    if (sql.includes('SELECT id FROM product_images WHERE product_id=$1 AND checksum_sha256')) return [];
    if (sql.includes('next_order')) return [{ next_order: 0 }];
    if (sql.includes('SELECT id, object_key FROM product_images')) return options.cleanupRows ?? [];
    if (sql.includes('SELECT id, status, upload_expires_at')) return [{ id: imageId, status: ProductImageStatus.PENDING, upload_expires_at: new Date(Date.now() + 60_000) }];
    return [];
  });
  const storage: ObjectStorage = {
    createPresignedUploadUrl,
    uploadObject,
    createPresignedDownloadUrl: vi.fn().mockResolvedValue('https://signed.invalid/get'),
    readObject: vi.fn().mockResolvedValue({ body: bytes, contentType: options.contentType ?? 'image/png' }),
    deleteObject,
  };
  const save = vi.fn().mockImplementation(async (image) => ({ ...image, id: imageId }));
  const repository = { create: vi.fn((image) => image), save };
  const manager = {
    query: managerQuery,
    getRepository: vi.fn(() => repository),
  } as unknown as EntityManager;
  const transaction = vi.fn(async (callback) => callback(manager));
  const query = vi.fn(async (sql: string) => {
    if (sql.includes('FROM products product JOIN seller_profiles')) return [{ id: productId, status: 'draft', owner_user_id: userId }];
    return [];
  });
  const dataSource = { transaction, query } as unknown as DataSource;
  return { service: new ProductImagesService(dataSource, storage), storage, query, uploadObject, deleteObject, createPresignedUploadUrl, manager, managerQuery, repository, transaction, checksumSha256, bytes };
}

describe('ProductImagesService', () => {
  it('creates a private presigned upload intent and persists only a pending metadata row', async () => {
    const f = setup();
    const result = await f.service.createUploadIntent(userId, productId, {
      contentType: 'image/png', sizeBytes: f.bytes.length, checksumSha256: f.checksumSha256,
    });
    expect(result).toMatchObject({ id: expect.stringMatching(/^[0-9a-f-]{36}$/), uploadUrl: expect.stringMatching(new RegExp(`^/seller/products/${productId}/images/[0-9a-f-]{36}/content$`)), headers: {
      'content-type': 'image/png',
    } });
    expect(f.createPresignedUploadUrl).not.toHaveBeenCalled();
    expect(f.repository.save).toHaveBeenCalledWith(expect.objectContaining({ status: ProductImageStatus.PENDING, isPrimary: false }));
  });

  it('retries a deleting image after object storage failed during expired-upload cleanup', async () => {
    const expiredUpload = { id: imageId, object_key: `products/${productId}/${imageId}` };
    const f = setup({ cleanupRows: [expiredUpload] });
    f.deleteObject.mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(f.service.createUploadIntent(userId, productId, {
      contentType: 'image/png', sizeBytes: f.bytes.length, checksumSha256: f.checksumSha256,
    })).rejects.toThrow('storage unavailable');

    await expect(f.service.createUploadIntent(userId, productId, {
      contentType: 'image/png', sizeBytes: f.bytes.length, checksumSha256: f.checksumSha256,
    })).resolves.toMatchObject({ id: expect.any(String) });

    const cleanupCalls = f.managerQuery.mock.calls.filter(([sql]) =>
      String(sql).includes('SELECT id, object_key FROM product_images'));
    expect(cleanupCalls).toHaveLength(2);
    expect(String(cleanupCalls[0]?.[0])).toContain('status=$3');
    expect(cleanupCalls[0]?.[1]).toEqual([productId, ProductImageStatus.PENDING, ProductImageStatus.DELETING]);
    expect(f.deleteObject).toHaveBeenCalledTimes(2);
    expect(f.repository.save).toHaveBeenCalledOnce();
  });

  it('hides a foreign seller product as not found', async () => {
    const f = setup({ owner: 'another-user' });
    await expect(f.service.createUploadIntent(userId, productId, {
      contentType: 'image/png', sizeBytes: f.bytes.length, checksumSha256: f.checksumSha256,
    })).rejects.toBeInstanceOf(NotFoundException);
    expect(f.createPresignedUploadUrl).not.toHaveBeenCalled();
  });

  it('rejects invalid checksums before touching persistence or storage', async () => {
    const f = setup();
    await expect(f.service.createUploadIntent(userId, productId, {
      contentType: 'image/png', sizeBytes: 8, checksumSha256: 'not-base64-sha256',
    })).rejects.toBeInstanceOf(BadRequestException);
    expect(f.transaction).not.toHaveBeenCalled();
  });

  it('accepts an exact bounded body and writes it to storage only after verification', async () => {
    const f = setup();
    const row = {
      id: imageId, product_id: productId, object_key: `products/${productId}/${imageId}`,
      content_type: 'image/png', size_bytes: f.bytes.length, checksum_sha256: f.checksumSha256,
      alt_text: null, sort_order: 0, is_primary: false, status: ProductImageStatus.PENDING,
      upload_expires_at: new Date(Date.now() + 60_000), created_at: new Date(),
    };
    f.query.mockImplementation(async (sql: string) =>
      sql.includes('FROM products product JOIN seller_profiles') ? [{ id: productId, status: 'draft', owner_user_id: userId }] : [row]);
    await expect(f.service.uploadContent(userId, productId, imageId,
      (async function* () { yield f.bytes.subarray(0, 4); yield f.bytes.subarray(4); })(),
      'image/png', String(f.bytes.length))).resolves.toBeUndefined();
    expect(f.uploadObject).toHaveBeenCalledWith({
      key: row.object_key, body: f.bytes, contentType: 'image/png', checksumSha256: f.checksumSha256,
    });
  });

  it('accepts exactly 10 MiB after measuring the received stream', async () => {
    const bytes = Buffer.alloc(10 * 1024 * 1024, 0x5a);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
    const f = setup({ imageBytes: bytes });
    const row = {
      id: imageId, product_id: productId, object_key: `products/${productId}/${imageId}`,
      content_type: 'image/png', size_bytes: bytes.length, checksum_sha256: f.checksumSha256,
      alt_text: null, sort_order: 0, is_primary: false, status: ProductImageStatus.PENDING,
      upload_expires_at: new Date(Date.now() + 60_000), created_at: new Date(),
    };
    f.query.mockImplementation(async (sql: string) =>
      sql.includes('FROM products product JOIN seller_profiles') ? [{ id: productId, status: 'draft', owner_user_id: userId }] : [row]);
    await expect(f.service.uploadContent(userId, productId, imageId,
      (async function* () { yield bytes.subarray(0, 4 * 1024 * 1024); yield bytes.subarray(4 * 1024 * 1024); })(),
      'image/png', undefined)).resolves.toBeUndefined();
    expect(f.uploadObject).toHaveBeenCalledWith(expect.objectContaining({ body: expect.any(Buffer) }));
    expect(f.uploadObject.mock.calls[0]?.[0].body.byteLength).toBe(10 * 1024 * 1024);
  });

  it('rejects an oversized streaming body before calling storage', async () => {
    const f = setup();
    const row = {
      id: imageId, product_id: productId, object_key: 'products/key', content_type: 'image/png',
      size_bytes: 1, checksum_sha256: f.checksumSha256, alt_text: null, sort_order: 0,
      is_primary: false, status: ProductImageStatus.PENDING, upload_expires_at: new Date(Date.now() + 60_000), created_at: new Date(),
    };
    f.query.mockImplementation(async (sql: string) =>
      sql.includes('FROM products product JOIN seller_profiles') ? [{ id: productId, status: 'draft', owner_user_id: userId }] : [row]);
    const oversized = Buffer.alloc(10 * 1024 * 1024 + 1);
    await expect(f.service.uploadContent(userId, productId, imageId,
      (async function* () { yield oversized.subarray(0, 10 * 1024 * 1024); yield oversized.subarray(10 * 1024 * 1024); })(),
      'image/png', undefined)).rejects.toBeInstanceOf(BadRequestException);
    expect(f.uploadObject).not.toHaveBeenCalled();
  });

  it('rejects a body whose bytes do not match its intent checksum before storage', async () => {
    const f = setup();
    const row = {
      id: imageId, product_id: productId, object_key: 'products/key', content_type: 'image/png',
      size_bytes: f.bytes.length, checksum_sha256: f.checksumSha256, alt_text: null, sort_order: 0,
      is_primary: false, status: ProductImageStatus.PENDING, upload_expires_at: new Date(Date.now() + 60_000), created_at: new Date(),
    };
    f.query.mockImplementation(async (sql: string) =>
      sql.includes('FROM products product JOIN seller_profiles') ? [{ id: productId, status: 'draft', owner_user_id: userId }] : [row]);
    const altered = Buffer.from(f.bytes); altered[altered.length - 1] ^= 0xff;
    await expect(f.service.uploadContent(userId, productId, imageId,
      (async function* () { yield altered; })(), 'image/png', String(altered.length))).rejects.toBeInstanceOf(BadRequestException);
    expect(f.uploadObject).not.toHaveBeenCalled();
  });

  it('rejects a mismatched content type before reading or writing the body', async () => {
    const f = setup();
    const row = {
      id: imageId, product_id: productId, object_key: 'products/key', content_type: 'image/png',
      size_bytes: f.bytes.length, checksum_sha256: f.checksumSha256, alt_text: null, sort_order: 0,
      is_primary: false, status: ProductImageStatus.PENDING, upload_expires_at: new Date(Date.now() + 60_000), created_at: new Date(),
    };
    f.query.mockImplementation(async (sql: string) =>
      sql.includes('FROM products product JOIN seller_profiles') ? [{ id: productId, status: 'draft', owner_user_id: userId }] : [row]);
    await expect(f.service.uploadContent(userId, productId, imageId,
      (async function* () { yield f.bytes; })(), 'image/jpeg', String(f.bytes.length))).rejects.toBeInstanceOf(BadRequestException);
    expect(f.uploadObject).not.toHaveBeenCalled();
  });

  it('confirms exact size, MIME, SHA-256 and image magic before marking ready', async () => {
    const f = setup();
    const imageRow = {
      id: imageId, product_id: productId, object_key: `products/${productId}/${imageId}`,
      content_type: 'image/png', size_bytes: f.bytes.length, checksum_sha256: f.checksumSha256,
      alt_text: null, sort_order: 0, is_primary: false, status: ProductImageStatus.PENDING,
      upload_expires_at: new Date(Date.now() + 60_000), created_at: new Date(),
    };
    const dataSource = f.service as unknown as { dataSource: DataSource };
    vi.spyOn(dataSource.dataSource, 'query').mockImplementation(async (sql: string) => {
      if (sql.includes('FROM products product JOIN seller_profiles')) return [{ id: productId, status: 'draft', owner_user_id: userId }];
      if (sql.includes('FROM product_images WHERE id=$1 AND product_id=$2')) return [imageRow];
      return [];
    });
    await expect(f.service.confirmUpload(userId, productId, imageId)).resolves.toMatchObject({ id: imageId, status: ProductImageStatus.READY });
    expect(f.managerQuery).toHaveBeenCalledWith(expect.stringContaining('is_primary=true'), [productId]);
    expect(f.managerQuery).toHaveBeenCalledWith(expect.stringContaining('SET status=$2, upload_expires_at=NULL, is_primary=true'), [imageId, ProductImageStatus.READY]);
  });

  it('rejects a stored object whose actual signature differs from the declared MIME', async () => {
    const f = setup({ imageBytes: Buffer.from('not an image') });
    const ds = f.service as unknown as { dataSource: DataSource };
    vi.spyOn(ds.dataSource, 'query').mockImplementation(async (sql: string) => sql.includes('FROM products product JOIN seller_profiles')
      ? [{ id: productId, status: 'draft', owner_user_id: userId }]
      : [{ id: imageId, product_id: productId, object_key: 'products/key', content_type: 'image/png',
        size_bytes: f.bytes.length, checksum_sha256: f.checksumSha256, alt_text: null, sort_order: 0,
        is_primary: false, status: ProductImageStatus.PENDING, upload_expires_at: new Date(Date.now() + 60_000), created_at: new Date() }]);
    await expect(f.service.confirmUpload(userId, productId, imageId)).rejects.toBeInstanceOf(BadRequestException);
    expect(f.transaction).not.toHaveBeenCalled();
  });
});
