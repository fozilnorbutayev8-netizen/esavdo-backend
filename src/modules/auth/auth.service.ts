

import {
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UsersService } from '../users/users.service.js';
import * as bcrypt from 'bcrypt';
import { DUMMY_BCRYPT_HASH } from './dummy-password-hash.js';

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
  ) {}

  async login(phone: string, password: string) {
    const user =
      await this.usersService.findByPhoneWithPassword(phone);

    const isPasswordValid = await bcrypt.compare(
      password,
      user?.passwordHash || DUMMY_BCRYPT_HASH,
    );

    if (!user || !isPasswordValid || !user.isActive) {
      throw new UnauthorizedException(
        'Telefon raqami yoki parol noto‘g‘ri',
      );
    }

    const payload = {
      sub: user.id,
      phone: user.phone,
    };

    return {
      access_token: await this.jwtService.signAsync(payload),
    };
  }
}
