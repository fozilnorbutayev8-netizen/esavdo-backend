import { Transform, Type } from 'class-transformer';
import {
  IsDefined,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { CreateWarehouseDto } from '../../inventory/dto/warehouse.dto.js';

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

// Keep the seller application contract aligned with the existing warehouse
// create validation without exposing admin-owned isActive/isPrimary fields.
export class SellerApplicationWarehouseDto extends CreateWarehouseDto {}

export class ApplySellerProfileDto {
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  businessName: string;

  @Transform(trimString)
  @IsOptional()
  @IsString()
  businessDescription?: string | null;

  @Transform(trimString)
  @IsOptional()
  @IsString()
  @MaxLength(20)
  contactPhone?: string | null;

  @Transform(trimString)
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  contactEmail?: string | null;

  @IsDefined()
  @ValidateNested()
  @Type(() => SellerApplicationWarehouseDto)
  warehouse: SellerApplicationWarehouseDto;
}
