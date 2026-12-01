import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { AssignRoleDto } from './dto/assign-role.dto.js';
import { Permissions } from './roles.decorator.js';
import { PermissionsGuard } from './permissions.guard.js';
import { Roles } from './roles.decorator.js';
import { RolesGuard } from './roles.guard.js';
import { RolesService } from './roles.service.js';

@Controller('roles')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class RolesController {
  constructor(private readonly rolesService: RolesService) {}

  @Post('users/:userId')
  @HttpCode(HttpStatus.OK)
  @Roles('admin')
  @Permissions('users.roles.manage')
  assignRole(
    @Param('userId') userId: string,
    @Body() body: AssignRoleDto,
  ) {
    return this.rolesService.assignRole(userId, body.roleKey);
  }

  @Delete('users/:userId/:roleKey')
  @HttpCode(HttpStatus.OK)
  @Roles('admin')
  @Permissions('users.roles.manage')
  removeRole(
    @Param('userId') userId: string,
    @Param('roleKey') roleKey: string,
  ) {
    return this.rolesService.removeRole(userId, roleKey);
  }
}
