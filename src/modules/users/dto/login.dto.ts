
import {
  IsString,
  Matches,
  MinLength,
  MaxLength,
} from 'class-validator';

export class LoginDto {
  @IsString()
  @Matches(/^\+998\d{9}$/, {
    message: 'Telefon raqami +998XXXXXXXXX formatida bo‘lishi kerak',
  })
  phone: string;

  @IsString()
  @MinLength(8, {
    message: 'Parol kamida 8 ta belgidan iborat bo‘lishi kerak',
  })
  @MaxLength(72, {
    message: 'Parol 72 ta belgidan oshmasligi kerak',
  })
  password: string;
}
