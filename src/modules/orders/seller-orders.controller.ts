import { Body, Controller, Headers, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import type { AuthenticatedRequest } from '../auth/jwt-auth.guard.js';
import { SellerAccessGuard } from '../sellers/seller-access.guard.js';
import { SellerOrderDecisionService } from './seller-order-decision.service.js';

@Controller('seller/orders')
@UseGuards(JwtAuthGuard, SellerAccessGuard)
export class SellerOrdersController {
  constructor(private readonly decisions: SellerOrderDecisionService) {}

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
}
