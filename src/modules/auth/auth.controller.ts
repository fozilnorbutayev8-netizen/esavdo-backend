
import {
  Controller,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  Get,
  Delete,
  Headers,
  Param,
  Req,
  UseGuards,
  UnauthorizedException,
  HttpException,
  Res,
  ParseUUIDPipe,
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
import { AuthSessionsService } from './sessions/auth-sessions.service.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly usersService: UsersService,
    private readonly authService: AuthService,
    private readonly rolesService: RolesService,
    private readonly loginRateLimiter: LoginRateLimiter,
    private readonly authSessionsService: AuthSessionsService,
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
    @Headers('user-agent') userAgent?: string,
  ) {
    const decision = await this.loginRateLimiter.consumePhone(body.phone);
    if (!decision.allowed) {
      response.setHeader('Retry-After', String(decision.retryAfterSeconds));
      throw new HttpException(
        'Kirish urinishlari limiti oshdi. Keyinroq urinib ko‘ring.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return this.authService.login(body.phone, body.password, userAgent);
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

  @Get('sessions')
  @UseGuards(JwtAuthGuard)
  async getSessions(@Req() request: AuthenticatedRequest) {
    return this.authSessionsService.listActive(
      request.user.sub,
      request.user.sid,
    );
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(JwtAuthGuard)
  async logout(@Req() request: AuthenticatedRequest): Promise<void> {
    await this.authSessionsService.logoutCurrent(
      request.user.sub,
      request.user.sid,
    );
  }

  @Delete('sessions/:sessionId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(JwtAuthGuard)
  async revokeSession(
    @Req() request: AuthenticatedRequest,
    @Param('sessionId', new ParseUUIDPipe()) sessionId: string,
  ): Promise<void> {
    await this.authSessionsService.revokeOne(request.user.sub, sessionId);
  }

  @Delete('sessions')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(JwtAuthGuard)
  async logoutAll(@Req() request: AuthenticatedRequest): Promise<void> {
    await this.authSessionsService.logoutAll(request.user.sub);
  }
}
