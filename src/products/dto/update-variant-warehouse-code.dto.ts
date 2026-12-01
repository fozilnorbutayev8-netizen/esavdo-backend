import { IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateVariantWarehouseCodeDto {
  @IsOptional() @IsString() @MaxLength(100)
  sellerWarehouseCode?: string | null;
}
