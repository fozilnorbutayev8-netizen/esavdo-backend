import { IsInt, IsObject, IsOptional, IsUUID, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { CategoryLocale } from '../category-locale.js';
import { CategoryTranslationDto } from './category-translation.dto.js';

export class UpdateCategoryDto {
  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @IsObject()
  @ValidateNested({ each: true })
  @Type(() => CategoryTranslationDto)
  translations: Partial<Record<CategoryLocale, CategoryTranslationDto>>;
}
