import { Module } from '@nestjs/common';
import { SecurityModule } from '../auth/security.module.js';
import { SellersModule } from '../sellers/sellers.module.js';
import { RolesModule } from '../roles/roles.module.js';
import { AdminSellerPreparationController } from './admin-seller-preparation.controller.js';
import { SellerDecisionModule } from './seller-decision.module.js';
import { SellerOrdersController } from './seller-orders.controller.js';

@Module({
  imports: [SecurityModule, SellersModule, RolesModule, SellerDecisionModule],
  controllers: [SellerOrdersController, AdminSellerPreparationController],
})
export class SellerOrdersApiModule {}
