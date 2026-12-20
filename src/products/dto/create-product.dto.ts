import { IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class CreateProductDto {
  @IsUUID()
  categoryId: string;

  @IsString() @MaxLength(200)
  name: string;

  @IsOptional() @IsString()
  description?: string | null;

  @IsInt() @Min(0) @Max(2_147_483_647)
  priceUzs: number;

  @IsOptional() @IsInt() @Min(0)
  stock?: number;
}
