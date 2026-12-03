import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CreateProductImageUploadDto, PRODUCT_IMAGE_MAX_SIZE_BYTES } from './create-product-image-upload.dto.js';

describe('CreateProductImageUploadDto', () => {
  it('accepts supported MIME, bounded size and a base64 SHA-256 digest', async () => {
    const dto = plainToInstance(CreateProductImageUploadDto, {
      contentType: 'image/webp', sizeBytes: PRODUCT_IMAGE_MAX_SIZE_BYTES,
      checksumSha256: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    });
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('rejects unsupported MIME types, excessive size and malformed checksum', async () => {
    const dto = plainToInstance(CreateProductImageUploadDto, {
      contentType: 'image/svg+xml', sizeBytes: PRODUCT_IMAGE_MAX_SIZE_BYTES + 1, checksumSha256: 'bad',
    });
    const errors = await validate(dto);
    expect(errors.map((error) => error.property)).toEqual(expect.arrayContaining(['contentType', 'sizeBytes', 'checksumSha256']));
  });
});
