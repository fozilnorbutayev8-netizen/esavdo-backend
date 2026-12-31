import { Body, Controller, Headers, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import type { AuthenticatedRequest } from '../auth/jwt-auth.guard.js';
import { SellerAccessGuard } from '../sellers/seller-access.guard.js';
import { SellerOrderDecisionService } from './seller-order-decision.service.js';
import { SellerPreparationService } from './seller-preparation.service.js';

@Controller('seller/orders')
@UseGuards(JwtAuthGuard, SellerAccessGuard)
export class SellerOrdersController {
  constructor(private readonly decisions: SellerOrderDecisionService, private readonly preparation: SellerPreparationService) {}

  @Post(':id/accept')
  @HttpCode(200)
  accept(@Param('id') id: string, @Req() request: AuthenticatedRequest, @Headers('idempotency-key') key: string) {
    return this.decisions.accept(id,request.user.sub,key);
  }

  @Post(':id/reject')
  @HttpCode(200)
  reject(@Param('id') id: string, @Req() request: AuthenticatedRequest, @Headers('idempotency-key') key: string,
    @Body() body: { reason?: string }) {
    return this.decisions.reject(id,request.user.sub,key,body?.reason ?? '');
  }

  @Post(':id/preparation')
  @HttpCode(200)
  start(@Param('id') id: string, @Req() request: AuthenticatedRequest, @Headers('idempotency-key') key: string) {
    return this.preparation.start(id,request.user.sub,key);
  }

  @Post(':id/ready-to-ship')
  @HttpCode(200)
  ready(@Param('id') id: string, @Req() request: AuthenticatedRequest, @Headers('idempotency-key') key: string) {
    return this.preparation.ready(id,request.user.sub,key);
  }

  @Post(':id/preparation/extend')
  @HttpCode(200)
  extend(@Param('id') id: string, @Req() request: AuthenticatedRequest, @Headers('idempotency-key') key: string,
    @Body() body: { deadline?: string; reason?: string }) {
    return this.preparation.extend(id,request.user.sub,key,body?.deadline ?? '',body?.reason ?? '');
  }
}
