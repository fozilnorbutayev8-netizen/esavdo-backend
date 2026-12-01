import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/jwt-auth.guard.js';
import { RolesService } from '../roles/roles.service.js';
import { SellersService } from './sellers.service.js';

@Injectable()
export class SellerAccessGuard implements CanActivate {
  constructor(
    private readonly rolesService: RolesService,
    private readonly sellersService: SellersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    const userId = request.user?.sub;
    if (!userId) {
      throw new UnauthorizedException('Autentifikatsiya talab qilinadi');
    }

    const hasSellerRole = await this.rolesService.userHasAnyRole(userId, [
      'seller',
    ]);
    if (!hasSellerRole) {
      throw new ForbiddenException('Seller profili tasdiqlanmagan yoki faol emas');
    }

    const hasUsableProfile =
      await this.sellersService.hasApprovedActiveProfile(userId);
    if (!hasUsableProfile) {
      throw new ForbiddenException('Seller profili tasdiqlanmagan yoki faol emas');
    }
    return true;
  }
}
