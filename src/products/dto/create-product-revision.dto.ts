import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { ProductAttributeInputDto } from './product-attribute-value.dto.js';

export class ProductRevisionVariantDto {
  @IsOptional() @IsUUID()
  id?: string;

  @IsString() @MaxLength(150)
  name: string;

  @IsOptional() @IsString() @MaxLength(40)
  sku?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsInt() @Min(0)
  priceUzs?: number;

  @ValidateIf((_, value) => value !== undefined)
  @IsInt() @Min(0)
  stock?: number;

  @IsOptional() @IsString() @MaxLength(100)
  sellerWarehouseCode?: string | null;

  @IsOptional() @IsString() @MaxLength(100)
  manufacturerBarcode?: string | null;

  @IsBoolean()
  isDefault: boolean;

  @IsBoolean()
  isArchived: boolean;
}

export class CreateProductRevisionDto {
  @IsOptional() @IsString() @MaxLength(200)
  name?: string;

  @IsOptional() @IsString()
  description?: string | null;

  @IsOptional() @IsUUID()
  categoryId?: string;

  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ProductRevisionVariantDto)
  variants?: ProductRevisionVariantDto[];

  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ProductAttributeInputDto)
  attributes?: ProductAttributeInputDto[];
}

export class RejectProductDto {
  @IsString() @MaxLength(2000)
  reason: string;
}
