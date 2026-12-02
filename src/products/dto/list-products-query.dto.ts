import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export enum PublicProductSort {
  NEWEST = 'newest',
  PRICE_ASC = 'price_asc',
  PRICE_DESC = 'price_desc',
}

@ValidatorConstraint({ name: 'maxPriceAtLeastMinPrice', async: false })
class MaxPriceAtLeastMinPriceConstraint
  implements ValidatorConstraintInterface
{
  validate(maxPrice: unknown, args: ValidationArguments): boolean {
    const query = args.object as ListProductsQueryDto;
    return (
      typeof query.minPriceUzs !== 'number' ||
      typeof maxPrice !== 'number' ||
      maxPrice >= query.minPriceUzs
    );
  }

  defaultMessage(): string {
    return 'maxPriceUzs must be greater than or equal to minPriceUzs';
  }
}

export class ListProductsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(200)
  search?: string;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  /** UUID of the seller_profiles record. */
  @IsOptional()
  @IsUUID()
  sellerId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minPriceUzs?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Validate(MaxPriceAtLeastMinPriceConstraint)
  maxPriceUzs?: number;

  @IsOptional()
  @IsEnum(PublicProductSort)
  sort: PublicProductSort = PublicProductSort.NEWEST;
}
