import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsBoolean, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, NotEquals, ValidateIf, ValidateNested } from 'class-validator';

export class CreateWarehouseDto {
  @IsString() @MaxLength(120) @Matches(/\S/) name: string;
  @IsString() @MaxLength(500) @Matches(/\S/) address: string;
  @Transform(({ value, obj, key }) => {
    const originalValue = obj[key];
    if (typeof originalValue === 'string' && originalValue.trim() === '') return Number.NaN;
    return originalValue === null || originalValue === undefined ? originalValue : Number(value);
  })
  @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 6 }) @Min(-90) @Max(90) latitude: number;
  @Transform(({ value, obj, key }) => {
    const originalValue = obj[key];
    if (typeof originalValue === 'string' && originalValue.trim() === '') return Number.NaN;
    return originalValue === null || originalValue === undefined ? originalValue : Number(value);
  })
  @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 6 }) @Min(-180) @Max(180) longitude: number;
}

export class UpdateWarehouseDto {
  @ValidateIf((_obj, value) => value !== undefined) @IsString() @MaxLength(120) @Matches(/\S/) name?: string;
  @ValidateIf((_obj, value) => value !== undefined) @IsString() @MaxLength(500) @Matches(/\S/) address?: string;
  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(({ value, obj, key }) => {
    const originalValue = obj[key];
    if (typeof originalValue === 'string' && originalValue.trim() === '') return Number.NaN;
    return originalValue === null || originalValue === undefined ? originalValue : Number(value);
  })
  @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 6 }) @Min(-90) @Max(90) latitude?: number;
  @ValidateIf((_obj, value) => value !== undefined)
  @Transform(({ value, obj, key }) => {
    const originalValue = obj[key];
    if (typeof originalValue === 'string' && originalValue.trim() === '') return Number.NaN;
    return originalValue === null || originalValue === undefined ? originalValue : Number(value);
  })
  @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 6 }) @Min(-180) @Max(180) longitude?: number;
}

export class AdminUpdateWarehouseDto {
  @IsOptional() @Transform(({ value }) => value === 'true' ? true : value === 'false' ? false : value) @IsBoolean() isActive?: boolean;
  @IsOptional() @Transform(({ value }) => value === 'true' ? true : value === 'false' ? false : value) @IsBoolean() isPrimary?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1000000) priority?: number;
}

export class InventoryListQueryDto {
  @IsOptional()
  @Transform(({ value }) =>
    value === undefined ? undefined : typeof value === 'string' && value.trim() !== '' ? Number(value.trim()) : typeof value === 'number' ? value : Number.NaN,
  )
  @IsInt()
  @Min(1)
  @Max(2147483647)
  page = 1;
  @IsOptional()
  @Transform(({ value }) =>
    value === undefined ? undefined : typeof value === 'string' && value.trim() !== '' ? Number(value.trim()) : typeof value === 'number' ? value : Number.NaN,
  )
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsUUID() variantId?: string;
  @IsOptional() @IsUUID() sellerId?: string;
  @IsOptional() @Transform(({ value }) => value === 'true' ? true : value === 'false' ? false : value) @IsBoolean() isActive?: boolean;
}

export class InventoryAdjustmentDto {
  @IsUUID() variantId: string;
  @Type(() => Number) @IsInt() @NotEquals(0) @Min(-2147483647) @Max(2147483647) quantityDelta: number;
  @IsString() @MaxLength(300) @Matches(/\S/) reason: string;
  @IsString() @MaxLength(100) @Matches(/^[A-Za-z0-9._:-]{8,100}$/) idempotencyKey: string;
}

export class InventoryTransferDto {
  @IsUUID() destinationWarehouseId: string;
  @IsUUID() variantId: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(2147483647) quantity: number;
  @IsString() @MaxLength(300) @Matches(/\S/) reason: string;
  @IsString() @MaxLength(100) @Matches(/^[A-Za-z0-9._:-]{8,100}$/) idempotencyKey: string;
}

export class LegacyStockMigrationVariantDto {
  @IsUUID() variantId: string;
  @Transform(({ value, obj, key }) => {
    const originalValue = obj[key];
    if (typeof originalValue === 'string' && originalValue.trim() === '') return Number.NaN;
    return originalValue === null || originalValue === undefined ? originalValue : Number(value);
  })
  @Type(() => Number) @IsInt() @Min(0) @Max(2147483647) legacyStock: number;
}

export class LegacyStockMigrationDto {
  @IsArray()
  @ArrayUnique((variant: LegacyStockMigrationVariantDto) =>
    typeof variant?.variantId === 'string' ? variant.variantId.toLowerCase() : variant?.variantId,
  )
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => LegacyStockMigrationVariantDto)
  variants: LegacyStockMigrationVariantDto[];
}

export class WarehouseSelectionDto {
  @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 6 }) @Min(-90) @Max(90) buyerLatitude: number;
  @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 6 }) @Min(-180) @Max(180) buyerLongitude: number;
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(100) @IsUUID(undefined, { each: true }) variantIds: string[];
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(100)
  @Type(() => Number) @IsInt({ each: true }) @Min(1, { each: true }) @Max(2147483647, { each: true }) quantities: number[];
}
