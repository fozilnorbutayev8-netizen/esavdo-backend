import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/jwt-auth.guard.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../roles/roles.decorator.js';
import { RolesGuard } from '../roles/roles.guard.js';
import { CreateCheckoutQuoteDto } from './dto/create-checkout-quote.dto.js';
import { CheckoutQuoteService } from './checkout-quote.service.js';

@Controller('checkout/quotes')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('buyer')
export class CheckoutQuoteController {
  constructor(private readonly quotes: CheckoutQuoteService) {}

  @Post()
  create(@Req() request: AuthenticatedRequest, @Body() body: CreateCheckoutQuoteDto) {
    return this.quotes.create(request.user.sub, body.addressId.toLowerCase(), body.promoCodes ?? [],
      body.selectedCartItemIds?.map((id) => id.toLowerCase()));
  }

  @Get(':quoteId')
  get(@Req() request: AuthenticatedRequest, @Param('quoteId', ParseUUIDPipe) quoteId: string) {
    return this.quotes.getOwned(request.user.sub, quoteId);
  }
}
