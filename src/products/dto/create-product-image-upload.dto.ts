import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

export const PRODUCT_IMAGE_MAX_SIZE_BYTES = 10 * 1024 * 1024;
export const PRODUCT_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export class CreateProductImageUploadDto {
  @IsIn(PRODUCT_IMAGE_TYPES)
  contentType: (typeof PRODUCT_IMAGE_TYPES)[number];

  @IsInt() @Min(1) @Max(PRODUCT_IMAGE_MAX_SIZE_BYTES)
  sizeBytes: number;

  @IsString() @Matches(/^(?:[A-Za-z0-9+/]{43}=)$/)
  checksumSha256: string;

  @IsOptional() @IsString() @MaxLength(500)
  altText?: string;
}

export class UpdateProductImageAltTextDto {
  @IsOptional() @IsString() @MaxLength(500)
  altText?: string | null;
}

export class UpdateProductImageOrderDto {
  @IsInt() @Min(0) @Max(9)
  sortOrder: number;
}
