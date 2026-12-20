import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { lockCategoryAncestors } from './categories/category-locking.js';
import { OBJECT_STORAGE, StoredObjectRejectedError } from '../modules/storage/storage.interface.js';
import type { ObjectStorage } from '../modules/storage/storage.interface.js';
import { ProductImage, ProductImageStatus } from './product-image.entity.js';
import { ProductStatus } from './product.entity.js';
import {
  CreateProductImageUploadDto, PRODUCT_IMAGE_MAX_SIZE_BYTES,
} from './dto/create-product-image-upload.dto.js';
import type { UpdateProductImageAltTextDto, UpdateProductImageOrderDto } from './dto/create-product-image-upload.dto.js';

const UPLOAD_URL_TTL_SECONDS = 300;
const MAX_PRODUCT_IMAGES = 10;
const UPLOAD_INTENT_LIFETIME_MS = UPLOAD_URL_TTL_SECONDS * 1000;

type ProductAccessRow = { id: string; status: ProductStatus; owner_user_id: string; seller_id: string; category_id: string };
type ImageRow = {
  id: string; product_id: string; object_key: string; content_type: string; size_bytes: number;
  checksum_sha256: string; alt_text: string | null; sort_order: number; is_primary: boolean;
  status: ProductImageStatus; upload_expires_at: Date | null; created_at: Date;
};

@Injectable()
export class ProductImagesService {
  constructor(
    private readonly dataSource: DataSource,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  async createUploadIntent(actorUserId: string, productId: string, input: CreateProductImageUploadDto, admin = false) {
    this.validateUpload(input);
    await this.cleanupExpiredUploads(productId, actorUserId, admin);
    return this.dataSource.transaction(async (manager) => {
      const product = await this.lockProduct(manager, actorUserId, productId, admin);
      this.assertEditable(product, admin);
      const rows = await manager.query(
        'SELECT count(*)::int AS count FROM product_images WHERE product_id=$1', [productId],
      ) as Array<{ count: number }>;
      if (rows[0].count >= MAX_PRODUCT_IMAGES) throw new ConflictException('Mahsulot uchun rasm limiti tugagan');
      const duplicate = await manager.query(
        'SELECT id FROM product_images WHERE product_id=$1 AND checksum_sha256=$2', [productId, input.checksumSha256],
      );
      if (duplicate.length) throw new ConflictException('Bu rasm mahsulotga avval biriktirilgan');
      const orderRows = await manager.query(
        `SELECT slot::int AS next_order FROM generate_series(0, 9) slot
         WHERE NOT EXISTS (SELECT 1 FROM product_images image WHERE image.product_id=$1 AND image.sort_order=slot)
         ORDER BY slot LIMIT 1`, [productId],
      ) as Array<{ next_order: number }>;
      const id = randomUUID();
      const objectKey = `products/${productId}/${id}`;
      const uploadExpiresAt = new Date(Date.now() + UPLOAD_INTENT_LIFETIME_MS);
      await manager.getRepository(ProductImage).save(manager.getRepository(ProductImage).create({
        id, product: { id: productId } as never, objectKey, contentType: input.contentType,
        sizeBytes: input.sizeBytes, checksumSha256: input.checksumSha256,
        altText: input.altText?.trim() || null, sortOrder: orderRows[0].next_order,
        isPrimary: false, status: ProductImageStatus.PENDING, uploadExpiresAt,
      }));
      return {
        id,
        uploadUrl: `${admin ? '/admin' : '/seller'}/products/${productId}/images/${id}/content`,
        headers: { 'content-type': input.contentType },
        expiresAt: uploadExpiresAt,
      };
    });
  }

  async uploadContent(
    actorUserId: string,
    productId: string,
    imageId: string,
    body: AsyncIterable<Uint8Array>,
    requestContentType: string,
    requestContentLength: string | undefined,
    admin = false,
  ): Promise<void> {
    const image = await this.findOwnedImage(actorUserId, productId, imageId, admin);
    if (image.status !== ProductImageStatus.PENDING || !image.upload_expires_at || image.upload_expires_at.getTime() <= Date.now()) {
      throw new ConflictException('Upload intent mavjud emas yoki muddati tugagan');
    }
    if (requestContentType !== image.content_type) {
      throw new BadRequestException('Yuklangan fayl turi yoki hajmi mos emas');
    }
    const declaredLength = parseContentLength(requestContentLength);
    if (declaredLength !== null && declaredLength > PRODUCT_IMAGE_MAX_SIZE_BYTES) {
      throw new BadRequestException('Rasm hajmi ruxsat etilgan chegaradan katta');
    }
    const bytes = await readUploadBody(body, PRODUCT_IMAGE_MAX_SIZE_BYTES);
    const checksum = createHash('sha256').update(bytes).digest('base64');
    if (
      bytes.byteLength !== image.size_bytes ||
      (declaredLength !== null && bytes.byteLength !== declaredLength) ||
      checksum !== image.checksum_sha256 ||
      !matchesImageMagic(image.content_type, bytes)
    ) {
      throw new BadRequestException('Yuklangan fayl turi, hajmi yoki checksum mos emas');
    }
    await this.storage.uploadObject({
      key: image.object_key,
      body: bytes,
      contentType: image.content_type,
      checksumSha256: checksum,
    });
    const stillPending = await this.dataSource.query(
      `SELECT id FROM product_images WHERE id=$1 AND product_id=$2 AND status=$3
       AND upload_expires_at > clock_timestamp()`,
      [imageId, productId, ProductImageStatus.PENDING],
    ) as Array<{ id: string }>;
    if (!stillPending[0]) {
      await this.storage.deleteObject(image.object_key);
      throw new ConflictException('Upload intent mavjud emas yoki muddati tugagan');
    }
  }

  async confirmUpload(actorUserId: string, productId: string, imageId: string, admin = false) {
    const initial = await this.findOwnedImage(actorUserId, productId, imageId, admin);
    if (initial.status !== ProductImageStatus.PENDING || !initial.upload_expires_at || initial.upload_expires_at.getTime() <= Date.now()) {
      throw new ConflictException('Upload intent mavjud emas yoki muddati tugagan');
    }
    let stored: { body: Uint8Array; contentType: string | null };
    try {
      stored = await this.storage.readObject(initial.object_key, PRODUCT_IMAGE_MAX_SIZE_BYTES);
    } catch (error) {
      if (error instanceof StoredObjectRejectedError) throw new BadRequestException('Yuklangan rasm hajmi ruxsat etilgan chegaradan katta');
      throw error;
    }
    const body = Buffer.from(stored.body);
    if (
      body.byteLength !== initial.size_bytes || stored.contentType !== initial.content_type ||
      createHash('sha256').update(body).digest('base64') !== initial.checksum_sha256 ||
      !matchesImageMagic(initial.content_type, body)
    ) {
      throw new BadRequestException('Yuklangan fayl turi, hajmi yoki checksum mos emas');
    }
    return this.dataSource.transaction(async (manager) => {
      const product = await this.lockProduct(manager, actorUserId, productId, admin);
      this.assertEditable(product, admin);
      const rows = await manager.query(
        `SELECT id, status, upload_expires_at FROM product_images
         WHERE id=$1 AND product_id=$2 FOR UPDATE`, [imageId, productId],
      ) as Array<{ id: string; status: ProductImageStatus; upload_expires_at: Date | null }>;
      const row = rows[0];
      if (!row || row.status !== ProductImageStatus.PENDING || !row.upload_expires_at || new Date(row.upload_expires_at).getTime() <= Date.now()) {
        throw new ConflictException('Upload intent mavjud emas yoki muddati tugagan');
      }
      const ready = await manager.query(
        'SELECT count(*)::int AS count FROM product_images WHERE product_id=$1 AND status=$2', [productId, ProductImageStatus.READY],
      ) as Array<{ count: number }>;
      if (ready[0].count === 0) {
        await manager.query('UPDATE product_images SET is_primary=false WHERE product_id=$1 AND is_primary=true', [productId]);
        await manager.query(
          'UPDATE product_images SET status=$2, upload_expires_at=NULL, is_primary=true, updated_at=now() WHERE id=$1',
          [imageId, ProductImageStatus.READY],
        );
      } else {
        await manager.query(
          'UPDATE product_images SET status=$2, upload_expires_at=NULL, updated_at=now() WHERE id=$1',
          [imageId, ProductImageStatus.READY],
        );
      }
      return { id: imageId, status: ProductImageStatus.READY };
    });
  }

  async list(actorUserId: string, productId: string, admin = false) {
    await this.findProduct(actorUserId, productId, admin);
    const rows = await this.dataSource.query(
      `SELECT id, product_id, object_key, content_type, size_bytes, checksum_sha256,
        alt_text, sort_order, is_primary, status, upload_expires_at, created_at
       FROM product_images WHERE product_id=$1 ORDER BY sort_order, created_at, id`, [productId],
    ) as ImageRow[];
    return rows.map((row) => this.toOwnerResponse(row));
  }

  async setPrimary(actorUserId: string, productId: string, imageId: string, admin = false) {
    return this.dataSource.transaction(async (manager) => {
      const product = await this.lockProduct(manager, actorUserId, productId, admin);
      this.assertEditable(product, admin);
      const image = await this.lockImage(manager, productId, imageId);
      if (!image) throw new NotFoundException('Rasm topilmadi');
      if (image.status !== ProductImageStatus.READY) throw new ConflictException('Faqat tasdiqlangan upload asosiy rasm bo‘lishi mumkin');
      await manager.query('UPDATE product_images SET is_primary=false WHERE product_id=$1 AND is_primary=true', [productId]);
      await manager.query('UPDATE product_images SET is_primary=true, updated_at=now() WHERE id=$1', [imageId]);
      return { id: imageId, isPrimary: true };
    });
  }

  async updateOrder(actorUserId: string, productId: string, imageId: string, input: UpdateProductImageOrderDto, admin = false) {
    return this.updateImage(actorUserId, productId, imageId, admin, async (manager, row) => {
      if (row.status !== ProductImageStatus.READY) throw new ConflictException('Faqat tayyor rasmlarni tartiblash mumkin');
      await manager.query('UPDATE product_images SET sort_order=$2, updated_at=now() WHERE id=$1', [imageId, input.sortOrder]);
      return { id: imageId, sortOrder: input.sortOrder };
    });
  }

  async updateAltText(actorUserId: string, productId: string, imageId: string, input: UpdateProductImageAltTextDto, admin = false) {
    if (input.altText !== undefined && input.altText !== null && input.altText.length > 500) throw new BadRequestException('altText juda uzun');
    return this.updateImage(actorUserId, productId, imageId, admin, async (manager, _row) => {
      await manager.query('UPDATE product_images SET alt_text=$2, updated_at=now() WHERE id=$1', [imageId, input.altText?.trim() || null]);
      return { id: imageId, altText: input.altText?.trim() || null };
    });
  }

  async delete(actorUserId: string, productId: string, imageId: string, admin = false): Promise<void> {
    const key = await this.dataSource.transaction(async (manager) => {
      const product = await this.lockProduct(manager, actorUserId, productId, admin);
      this.assertEditable(product, admin);
      const image = await this.lockImage(manager, productId, imageId);
      if (!image) return null;
      if (image.status !== ProductImageStatus.DELETING) {
        if (image.is_primary) {
          const next = await manager.query(
            `SELECT id FROM product_images WHERE product_id=$1 AND status=$2 AND id<>$3
             ORDER BY sort_order, created_at, id LIMIT 1 FOR UPDATE`, [productId, ProductImageStatus.READY, imageId],
          ) as Array<{ id: string }>;
          await manager.query('UPDATE product_images SET is_primary=false WHERE product_id=$1 AND is_primary=true', [productId]);
          if (next[0]) await manager.query('UPDATE product_images SET is_primary=true, updated_at=now() WHERE id=$1', [next[0].id]);
        }
        await manager.query('UPDATE product_images SET is_primary=false, status=$2, upload_expires_at=NULL, updated_at=now() WHERE id=$1', [imageId, ProductImageStatus.DELETING]);
      }
      return image.object_key;
    });
    if (!key) return;
    await this.storage.deleteObject(key);
    await this.dataSource.query('DELETE FROM product_images WHERE id=$1 AND product_id=$2 AND status=$3', [imageId, productId, ProductImageStatus.DELETING]);
  }

  async publicImages(productIds: string[]) {
    if (!productIds.length) return new Map<string, Array<Record<string, unknown>>>();
    const rows = await this.dataSource.query(
      `SELECT image.id, image.product_id, image.object_key, image.alt_text, image.sort_order, image.is_primary
       FROM product_images image JOIN products product ON product.id=image.product_id
       WHERE image.product_id = ANY($1::uuid[]) AND image.status=$2 AND product.status=$3
       ORDER BY image.product_id, image.sort_order, image.created_at, image.id`,
      [productIds, ProductImageStatus.READY, ProductStatus.APPROVED],
    ) as Array<{ id: string; product_id: string; object_key: string; alt_text: string | null; sort_order: number; is_primary: boolean }>;
    const result = new Map<string, Array<Record<string, unknown>>>();
    const signed = await Promise.all(rows.map(async (row) => ({
      row, url: await this.storage.createPresignedDownloadUrl(row.object_key, 900),
    })));
    for (const { row, url } of signed) {
      const images = result.get(row.product_id) ?? [];
      images.push({ id: row.id, url, altText: row.alt_text, sortOrder: row.sort_order, isPrimary: row.is_primary });
      result.set(row.product_id, images);
    }
    return result;
  }

  private async updateImage<T>(actorUserId: string, productId: string, imageId: string, admin: boolean,
    action: (manager: import('typeorm').EntityManager, row: ImageRow) => Promise<T>): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      const product = await this.lockProduct(manager, actorUserId, productId, admin);
      this.assertEditable(product, admin);
      const image = await this.lockImage(manager, productId, imageId);
      if (!image) throw new NotFoundException('Rasm topilmadi');
      return action(manager, image);
    });
  }

  private async cleanupExpiredUploads(productId: string, actorUserId: string, admin: boolean) {
    const expired = await this.dataSource.transaction(async (manager) => {
      await this.lockProduct(manager, actorUserId, productId, admin);
      // Retry prior blob deletions: storage may fail after the row enters DELETING.
      const rows = await manager.query(
        `SELECT id, object_key FROM product_images WHERE product_id=$1
         AND ((status=$2 AND upload_expires_at <= clock_timestamp()) OR status=$3)
         ORDER BY id FOR UPDATE`, [productId, ProductImageStatus.PENDING, ProductImageStatus.DELETING],
      ) as Array<{ id: string; object_key: string }>;
      if (rows.length) await manager.query(
        `UPDATE product_images SET status=$2, upload_expires_at=NULL, updated_at=now()
         WHERE id = ANY($1::uuid[])`, [rows.map((row) => row.id), ProductImageStatus.DELETING],
      );
      return rows;
    });
    for (const row of expired) {
      await this.storage.deleteObject(row.object_key);
      await this.dataSource.query('DELETE FROM product_images WHERE id=$1 AND status=$2', [row.id, ProductImageStatus.DELETING]);
    }
  }

  private validateUpload(input: CreateProductImageUploadDto) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(input.contentType)) throw new BadRequestException('Rasm formati qo‘llab-quvvatlanmaydi');
    if (!Number.isInteger(input.sizeBytes) || input.sizeBytes < 1 || input.sizeBytes > PRODUCT_IMAGE_MAX_SIZE_BYTES) throw new BadRequestException('Rasm hajmi ruxsat etilgan chegarada emas');
    const checksum = Buffer.from(input.checksumSha256, 'base64');
    if (checksum.length !== 32 || checksum.toString('base64') !== input.checksumSha256) throw new BadRequestException('SHA-256 checksum formati noto‘g‘ri');
  }

  private async findProduct(actorUserId: string, productId: string, admin: boolean) {
    const rows = await this.dataSource.query(
      `SELECT product.id, product.status, seller.user_id AS owner_user_id
       FROM products product JOIN seller_profiles seller ON seller.id=product.seller_id WHERE product.id=$1`, [productId],
    ) as ProductAccessRow[];
    const product = rows[0];
    if (!product) throw new NotFoundException('Mahsulot topilmadi');
    if (!admin && product.owner_user_id !== actorUserId) throw new NotFoundException('Mahsulot topilmadi');
    return product;
  }

  private async lockProduct(manager: EntityManager, actorUserId: string, productId: string, admin: boolean) {
    const discovery = await manager.query(
      `SELECT product.id, product.seller_id, product.category_id, product.status, seller.user_id AS owner_user_id
       FROM products product JOIN seller_profiles seller ON seller.id=product.seller_id
       WHERE product.id=$1`, [productId],
    ) as ProductAccessRow[];
    if (!discovery[0]) throw new NotFoundException('Mahsulot topilmadi');
    if (!admin && discovery[0].owner_user_id !== actorUserId) throw new NotFoundException('Mahsulot topilmadi');
    await manager.query('SELECT id FROM seller_profiles WHERE id=$1 FOR UPDATE', [discovery[0].seller_id]);
    await lockCategoryAncestors(manager, [discovery[0].category_id]);
    const rows = await manager.query(
      `SELECT product.id, product.seller_id, product.category_id, product.status, seller.user_id AS owner_user_id
       FROM products product JOIN seller_profiles seller ON seller.id=product.seller_id
       WHERE product.id=$1 FOR UPDATE OF product`, [productId],
    ) as ProductAccessRow[];
    const product = rows[0];
    if (!product || product.seller_id !== discovery[0].seller_id || product.category_id !== discovery[0].category_id) throw new ConflictException('Mahsulot parallel o‘zgardi; qayta urinib ko‘ring');
    if (!admin && product.owner_user_id !== actorUserId) throw new NotFoundException('Mahsulot topilmadi');
    return product;
  }

  private assertEditable(product: ProductAccessRow, admin: boolean) {
    if (!admin && product.status !== ProductStatus.DRAFT && product.status !== ProductStatus.REJECTED) {
      throw new ForbiddenException('Tasdiqlangan mahsulot rasmlarini o‘zgartirish moderatsiyadan o‘tishi kerak');
    }
    if (product.status === ProductStatus.ARCHIVED && !admin) throw new ForbiddenException('Arxivlangan mahsulot rasmlarini o‘zgartirib bo‘lmaydi');
  }

  private async findOwnedImage(actorUserId: string, productId: string, imageId: string, admin: boolean) {
    const product = await this.findProduct(actorUserId, productId, admin);
    const rows = await this.dataSource.query(
      `SELECT id, product_id, object_key, content_type, size_bytes, checksum_sha256, alt_text,
        sort_order, is_primary, status, upload_expires_at, created_at
       FROM product_images WHERE id=$1 AND product_id=$2`, [imageId, product.id],
    ) as ImageRow[];
    if (!rows[0]) throw new NotFoundException('Rasm topilmadi');
    return rows[0];
  }

  private async lockImage(manager: import('typeorm').EntityManager, productId: string, imageId: string) {
    const rows = await manager.query(
      `SELECT id, product_id, object_key, content_type, size_bytes, checksum_sha256, alt_text,
        sort_order, is_primary, status, upload_expires_at, created_at
       FROM product_images WHERE id=$1 AND product_id=$2 FOR UPDATE`, [imageId, productId],
    ) as ImageRow[];
    return rows[0] ?? null;
  }

  private toOwnerResponse(row: ImageRow) {
    return {
      id: row.id, contentType: row.content_type, sizeBytes: row.size_bytes, altText: row.alt_text,
      sortOrder: row.sort_order, isPrimary: row.is_primary, status: row.status,
      uploadExpiresAt: row.upload_expires_at,
    };
  }
}

function matchesImageMagic(contentType: string, body: Buffer): boolean {
  if (contentType === 'image/jpeg') return body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff;
  if (contentType === 'image/png') return body.length >= 8 && body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (contentType === 'image/webp') return body.length >= 12 && body.toString('ascii', 0, 4) === 'RIFF' && body.toString('ascii', 8, 12) === 'WEBP';
  return false;
}

function parseContentLength(value: string | undefined): number | null {
  if (value === undefined) return null;
  if (!/^(0|[1-9][0-9]*)$/.test(value)) throw new BadRequestException('Content-Length noto‘g‘ri');
  const length = Number(value);
  if (!Number.isSafeInteger(length)) throw new BadRequestException('Content-Length noto‘g‘ri');
  return length;
}

async function readUploadBody(body: AsyncIterable<Uint8Array>, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  try {
    for await (const chunk of body) {
      if (!(chunk instanceof Uint8Array) || chunk.byteLength > maxBytes - totalBytes) {
        throw new BadRequestException('Rasm hajmi ruxsat etilgan chegaradan katta');
      }
      chunks.push(Buffer.from(chunk));
      totalBytes += chunk.byteLength;
    }
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw new BadRequestException('Yuklangan faylni o‘qib bo‘lmadi');
  }
  if (!totalBytes) throw new BadRequestException('Yuklangan fayl bo‘sh');
  return Buffer.concat(chunks, totalBytes);
}
