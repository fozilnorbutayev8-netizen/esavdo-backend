
import {
  IsString,
  MinLength,
  MaxLength,
  Matches,
} from 'class-validator';

export class SetPasswordDto {
  @IsString()
  @Matches(/^[a-f0-9]{64}$/, {
    message: 'Token formati noto‘g‘ri',
  })
  token: string;

  @IsString()
  @MinLength(8, {
    message: 'Parol kamida 8 ta belgidan iborat bo‘lishi kerak',
  })
  @MaxLength(72, {
    message: 'Parol 72 ta belgidan oshmasligi kerak',
  })
  password: string;
}
