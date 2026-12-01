import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class CreateProductVariantDto {
  @IsString() @MaxLength(150)
  name: string;

  @IsInt() @Min(0)
  priceUzs: number;

  @IsOptional() @IsInt() @Min(0)
  stock?: number;

  @IsOptional() @IsString() @MaxLength(100)
  sellerWarehouseCode?: string | null;

  @IsOptional() @IsString() @MaxLength(100)
  manufacturerBarcode?: string | null;
}
