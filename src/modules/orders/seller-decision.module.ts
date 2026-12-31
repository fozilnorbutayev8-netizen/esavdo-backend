import { Module } from '@nestjs/common';
import { InventoryReservationsModule } from '../inventory/reservations/inventory-reservations.module.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { OrdersModule } from './orders.module.js';
import { SellerOrderDecisionService } from './seller-order-decision.service.js';
import { SellerPreparationPolicy, SellerPreparationSettingsService } from './seller-preparation.policy.js';
import { SellerPreparationService } from './seller-preparation.service.js';

@Module({
  imports: [InventoryReservationsModule, OrdersModule, OutboxModule],
  providers: [SellerOrderDecisionService, SellerPreparationPolicy, SellerPreparationSettingsService, SellerPreparationService],
  exports: [SellerOrderDecisionService, SellerPreparationService, SellerPreparationSettingsService],
})
export class SellerDecisionModule {}
