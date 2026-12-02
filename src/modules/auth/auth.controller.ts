
import {
  Controller,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  Get,
  Req,
  UseGuards,
  UnauthorizedException,
  HttpException,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';

import { UsersService } from '../users/users.service.js';
import { LoginDto } from '../users/dto/login.dto.js';
import { AuthService } from './auth.service.js';
import { SetPasswordDto } from './dto/set-password.dto.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import type { AuthenticatedRequest } from './jwt-auth.guard.js';
import { RolesService } from '../roles/roles.service.js';
import { LoginRateLimiter } from './login-rate-limit/login-rate-limiter.service.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly usersService: UsersService,
    private readonly authService: AuthService,
    private readonly rolesService: RolesService,
    private readonly loginRateLimiter: LoginRateLimiter,
  ) {}

  // Parol o‘rnatish
  @Post('set-password')
  @HttpCode(HttpStatus.OK)
  async setPassword(@Body() body: SetPasswordDto) {
    await this.usersService.setPassword(
      body.token,
      body.password,
    );

    return {
      success: true,
      message: 'Parol muvaffaqiyatli o‘rnatildi. Akkauntingiz faollashtirildi.',
    };
  }

  // Telefon va parol orqali tizimga kirish
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() body: LoginDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const decision = await this.loginRateLimiter.consumePhone(body.phone);
    if (!decision.allowed) {
      response.setHeader('Retry-After', String(decision.retryAfterSeconds));
      throw new HttpException(
        'Kirish urinishlari limiti oshdi. Keyinroq urinib ko‘ring.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return this.authService.login(body.phone, body.password);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async getProfile(@Req() request: AuthenticatedRequest) {
    const user = await this.usersService.findById(request.user.sub);

    if (!user) {
      throw new UnauthorizedException('Foydalanuvchi topilmadi');
    }

    return {
      id: user.id,
      phone: user.phone,
      email: user.email,
      fullName: user.fullName,
      isActive: user.isActive,
      roles: await this.rolesService.getRoleKeysForUser(user.id),
    };
  }
}
