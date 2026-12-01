import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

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
}
