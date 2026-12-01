import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Body,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/jwt-auth.guard.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { PermissionsGuard } from '../roles/permissions.guard.js';
import { Permissions, Roles } from '../roles/roles.decorator.js';
import { RolesGuard } from '../roles/roles.guard.js';
import {
  ListSellerApplicationsQueryDto,
  RejectSellerApplicationDto,
} from './dto/admin-seller-applications.dto.js';
import { SellerApplicationsService } from './seller-applications.service.js';

@Controller('admin/sellers/applications')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles('admin')
@Permissions('sellers.applications.manage')
export class AdminSellersController {
  constructor(
    private readonly applicationsService: SellerApplicationsService,
  ) {}

  @Get()
  list(@Query() query: ListSellerApplicationsQueryDto) {
    return this.applicationsService.list(query);
  }

  @Get(':id')
  getById(@Param('id', ParseUUIDPipe) id: string) {
    return this.applicationsService.getById(id);
  }

  @Patch(':id/approve')
  approve(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.applicationsService.approve(id, request.user.sub);
  }

  @Patch(':id/reject')
  reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: AuthenticatedRequest,
    @Body() dto: RejectSellerApplicationDto,
  ) {
    return this.applicationsService.reject(id, request.user.sub, dto.reason);
  }
}
