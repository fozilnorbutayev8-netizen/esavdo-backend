import {
  CanActivate,
  ExecutionContext,
  InternalServerErrorException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { CurrentUserLoader } from './current-user-loader.service.js';
import type { AuthenticatedPrincipal } from './current-user-loader.service.js';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface AuthenticatedRequest extends Request {
  user: {
    sub: string;
    phone: string;
    sid: string;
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
    const sessionId =
      payload !== null && typeof payload === 'object'
        ? (payload as { sid?: unknown }).sid
        : undefined;
    const expiration =
      payload !== null && typeof payload === 'object'
        ? (payload as { exp?: unknown }).exp
        : undefined;

    if (
      typeof subject !== 'string' ||
      !UUID_PATTERN.test(subject) ||
      typeof sessionId !== 'string' ||
      !UUID_PATTERN.test(sessionId) ||
      typeof expiration !== 'number' ||
      !Number.isFinite(expiration)
    ) {
      throw new UnauthorizedException('Token yaroqsiz');
    }

    let principal: AuthenticatedPrincipal | null;
    try {
      principal = await this.currentUserLoader.loadActiveSessionUser(
        subject,
        sessionId,
      );
    } catch {
      throw new InternalServerErrorException(
        'Autentifikatsiya xizmati vaqtincha mavjud emas',
      );
    }

    if (!principal) {
      throw new UnauthorizedException('Token yaroqsiz yoki muddati tugagan');
    }

    request.user = principal;

    return true;
  }
}
