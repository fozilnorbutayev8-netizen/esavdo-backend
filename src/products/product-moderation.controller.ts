import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Req, UseGuards } from '@nestjs/common';
import type { AuthenticatedRequest } from '../modules/auth/jwt-auth.guard.js';
import { JwtAuthGuard } from '../modules/auth/jwt-auth.guard.js';
import { PermissionsGuard } from '../modules/roles/permissions.guard.js';
import { Permissions, Roles } from '../modules/roles/roles.decorator.js';
import { RolesGuard } from '../modules/roles/roles.guard.js';
import { RejectProductDto } from './dto/create-product-revision.dto.js';
import { ProductRevisionsService } from './product-revisions.service.js';

@Controller('admin/products')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles('admin')
@Permissions('products.moderate')
export class ProductModerationController {
  constructor(private readonly moderation: ProductRevisionsService) {}

  @Get('pending')
  pending() { return this.moderation.pendingProducts(); }

  @Patch(':productId/approve')
  approve(@Param('productId', ParseUUIDPipe) productId: string, @Req() request: AuthenticatedRequest) {
    return this.moderation.approveProduct(productId, request.user.sub);
  }

  @Patch(':productId/reject')
  reject(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Req() request: AuthenticatedRequest,
    @Body() body: RejectProductDto,
  ) {
    return this.moderation.rejectProduct(productId, request.user.sub, body.reason);
  }

  @Patch(':productId/suspend')
  suspend(@Param('productId', ParseUUIDPipe) productId: string, @Req() request: AuthenticatedRequest) {
    return this.moderation.suspendProduct(productId, request.user.sub);
  }
}

@Controller('admin/product-revisions')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles('admin')
@Permissions('products.moderate')
export class ProductRevisionModerationController {
  constructor(private readonly moderation: ProductRevisionsService) {}

  @Get('pending')
  pending() { return this.moderation.pendingRevisions(); }

  @Get(':revisionId')
  detail(@Param('revisionId', ParseUUIDPipe) revisionId: string) {
    return this.moderation.revisionDetails(revisionId);
  }

  @Patch(':revisionId/approve')
  approve(@Param('revisionId', ParseUUIDPipe) revisionId: string, @Req() request: AuthenticatedRequest) {
    return this.moderation.approveRevision(revisionId, request.user.sub);
  }

  @Patch(':revisionId/reject')
  reject(
    @Param('revisionId', ParseUUIDPipe) revisionId: string,
    @Req() request: AuthenticatedRequest,
    @Body() body: RejectProductDto,
  ) {
    return this.moderation.rejectRevision(revisionId, request.user.sub, body.reason);
  }
}
