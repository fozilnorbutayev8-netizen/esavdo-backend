import { Module } from '@nestjs/common';
import { SecurityModule } from '../auth/security.module.js';
import { SellersModule } from '../sellers/sellers.module.js';
import { SellerDecisionModule } from './seller-decision.module.js';
import { SellerOrdersController } from './seller-orders.controller.js';

@Module({
  imports: [SecurityModule, SellersModule, SellerDecisionModule],
  controllers: [SellerOrdersController],
})
export class SellerOrdersApiModule {}
