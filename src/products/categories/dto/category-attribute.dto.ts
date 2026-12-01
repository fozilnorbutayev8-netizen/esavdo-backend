import { IsBoolean, IsInt, IsOptional, IsString, MaxLength, Min, IsUUID } from 'class-validator';

export class CreateCategoryAttributeDto {
  @IsUUID()
  attributeDefinitionId: string;

  @IsOptional() @IsBoolean() isRequired?: boolean | null;
  @IsOptional() @IsBoolean() isVisible?: boolean | null;
  @IsOptional() @IsBoolean() isVariant?: boolean | null;
  @IsOptional() @IsInt() @Min(0) sortOrder?: number | null;
  @IsOptional() @IsString() @MaxLength(32) usage?: string | null;
  @IsOptional() @IsBoolean() isHidden?: boolean | null;
}

export class UpdateCategoryAttributeDto {
  @IsOptional() @IsBoolean() isRequired?: boolean | null;
  @IsOptional() @IsBoolean() isVisible?: boolean | null;
  @IsOptional() @IsBoolean() isVariant?: boolean | null;
  @IsOptional() @IsInt() @Min(0) sortOrder?: number | null;
  @IsOptional() @IsString() @MaxLength(32) usage?: string | null;
  @IsOptional() @IsBoolean() isHidden?: boolean | null;
}
