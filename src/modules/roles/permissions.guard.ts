import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthenticatedRequest } from '../auth/jwt-auth.guard.js';
import { REQUIRED_PERMISSIONS } from './roles.decorator.js';
import { RolesService } from './roles.service.js';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly rolesService: RolesService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(
      REQUIRED_PERMISSIONS,
      [context.getHandler(), context.getClass()],
    );
    if (!requiredPermissions?.length) return true;

    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    const userId = request.user?.sub;
    const allowed =
      userId &&
      (await this.rolesService.userHasPermissions(
        userId,
        requiredPermissions,
      ));
    if (!allowed) throw new ForbiddenException('Ruxsat yetarli emas');
    return true;
  }
}
