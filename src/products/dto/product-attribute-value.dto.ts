import { Allow, IsArray, IsOptional, IsUUID, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class ProductAttributeInputDto {
  @IsUUID()
  attributeDefinitionId: string;

  @Allow()
  value?: unknown;

  @IsOptional() @IsUUID()
  optionId?: string;
}

export class SaveProductAttributeValuesDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProductAttributeInputDto)
  values: ProductAttributeInputDto[];
}
