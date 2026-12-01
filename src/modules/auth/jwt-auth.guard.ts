import {
  CanActivate,
  ExecutionContext,
  InternalServerErrorException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import type { User } from '../users/user.entity.js';
import { CurrentUserLoader } from './current-user-loader.service.js';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface AuthenticatedRequest extends Request {
  user: {
    sub: string;
    phone: string;
  };
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly currentUserLoader: CurrentUserLoader,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    const [scheme, token] = authorization?.split(' ') ?? [];

    if (scheme !== 'Bearer' || !token) {
      throw new UnauthorizedException('Bearer token talab qilinadi');
    }

    let payload: unknown;
    try {
      payload = await this.jwtService.verifyAsync<Record<string, unknown>>(token);
    } catch {
      throw new UnauthorizedException('Token yaroqsiz yoki muddati tugagan');
    }

    const subject =
      payload !== null && typeof payload === 'object'
        ? (payload as { sub?: unknown }).sub
        : undefined;

    if (typeof subject !== 'string' || !UUID_PATTERN.test(subject)) {
      throw new UnauthorizedException('Token yaroqsiz');
    }

    let user: User | null;
    try {
      user = await this.currentUserLoader.loadActiveUser(subject);
    } catch {
      throw new InternalServerErrorException(
        'Autentifikatsiya xizmati vaqtincha mavjud emas',
      );
    }

    if (!user) {
      throw new UnauthorizedException('Token yaroqsiz yoki muddati tugagan');
    }

    request.user = {
      sub: user.id,
      phone: user.phone,
    };

    return true;
  }
}
