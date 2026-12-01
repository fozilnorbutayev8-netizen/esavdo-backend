import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SecurityModule } from '../auth/security.module.js';
import { RolesModule } from '../roles/roles.module.js';
import { User } from '../users/user.entity.js';
import { SellersController } from './sellers.controller.js';
import { AdminSellersController } from './admin-sellers.controller.js';
import { SellerProfile } from './seller-profile.entity.js';
import { SellerAccessGuard } from './seller-access.guard.js';
import { SellerApplicationsService } from './seller-applications.service.js';
import { SellersService } from './sellers.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([SellerProfile, User]),
    SecurityModule,
    RolesModule,
  ],
  controllers: [SellersController, AdminSellersController],
  providers: [SellersService, SellerApplicationsService, SellerAccessGuard],
  exports: [SellersService, SellerAccessGuard],
})
export class SellersModule {}
