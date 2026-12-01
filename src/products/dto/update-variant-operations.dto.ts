import { IsInt, IsOptional, IsString, MaxLength, Min, ValidateIf } from 'class-validator';

export class UpdateVariantPriceDto {
  @IsInt()
  @Min(0)
  priceUzs: number;
}

export class UpdateVariantStockDto {
  @IsInt()
  @Min(0)
  stock: number;
}

export class UpdateVariantOperationsDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(0)
  priceUzs?: number;

  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(0)
  stock?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  sellerWarehouseCode?: string | null;
}
