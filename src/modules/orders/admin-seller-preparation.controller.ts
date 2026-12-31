import { Body, Controller, Get, Patch, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import type { AuthenticatedRequest } from '../auth/jwt-auth.guard.js';
import { Roles } from '../roles/roles.decorator.js';
import { RolesGuard } from '../roles/roles.guard.js';
import { SellerPreparationSettingsService } from './seller-preparation.policy.js';

@Controller('admin/order-settings/seller-preparation')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class AdminSellerPreparationController {
  constructor(private readonly settings: SellerPreparationSettingsService) {}

  @Get()
  current() { return this.settings.current(); }

  @Patch()
  update(@Req() request: AuthenticatedRequest, @Body() body: { hours: number; reason?: string }) {
    return this.settings.update(request.user.sub,body?.hours,body?.reason);
  }
}
