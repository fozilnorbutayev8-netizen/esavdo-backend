import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/jwt-auth.guard.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../roles/roles.decorator.js';
import { RolesGuard } from '../roles/roles.guard.js';
import { CreateCheckoutConsentDto } from './dto/create-checkout-consent.dto.js';
import { CheckoutConsentService } from './checkout-consent.service.js';

@Controller('checkout/consents')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('buyer')
export class CheckoutConsentController {
  constructor(private readonly consents: CheckoutConsentService) {}

  @Post()
  create(@Req() request: AuthenticatedRequest, @Body() body: CreateCheckoutConsentDto) {
    return this.consents.create(request.user.sub, body);
  }

  @Get(':consentId')
  get(@Req() request: AuthenticatedRequest, @Param('consentId', ParseUUIDPipe) consentId: string) {
    return this.consents.getOwned(request.user.sub, consentId);
  }
}
