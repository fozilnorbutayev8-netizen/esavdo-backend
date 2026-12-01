import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CategoryTranslationDto {
  @IsString()
  @MaxLength(500)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string | null;
}
