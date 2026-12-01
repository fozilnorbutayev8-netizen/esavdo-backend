import { IsBooleanString, IsOptional } from 'class-validator';

export class CategoryQueryDto {
  @IsOptional()
  @IsBooleanString()
  active?: string;
}
