import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import type { AuthenticatedRequest } from '../modules/auth/jwt-auth.guard.js';
import { JwtAuthGuard } from '../modules/auth/jwt-auth.guard.js';
import { SellerAccessGuard } from '../modules/sellers/seller-access.guard.js';
import { CreateProductRevisionDto } from './dto/create-product-revision.dto.js';
import { ProductRevisionsService } from './product-revisions.service.js';

@Controller('seller/products/:productId/revisions')
@UseGuards(JwtAuthGuard, SellerAccessGuard)
export class ProductRevisionsController {
  constructor(private readonly revisions: ProductRevisionsService) {}

  @Post()
  create(
    @Req() request: AuthenticatedRequest,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() body: CreateProductRevisionDto,
  ) {
    return this.revisions.create(request.user.sub, productId, body);
  }

  @Get()
  history(@Req() request: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string) {
    return this.revisions.history(request.user.sub, productId);
  }
}
