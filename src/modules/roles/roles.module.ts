import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SecurityModule } from '../auth/security.module.js';
import { User } from '../users/user.entity.js';
import { Permission } from './permission.entity.js';
import { PermissionsGuard } from './permissions.guard.js';
import { Role } from './role.entity.js';
import { RolesController } from './roles.controller.js';
import { RolesGuard } from './roles.guard.js';
import { RolesService } from './roles.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, Role, Permission]),
    SecurityModule,
  ],
  controllers: [RolesController],
  providers: [RolesService, RolesGuard, PermissionsGuard],
  exports: [RolesService, RolesGuard, PermissionsGuard],
})
export class RolesModule {}
