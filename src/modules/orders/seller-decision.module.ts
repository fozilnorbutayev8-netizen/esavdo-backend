import { Module } from '@nestjs/common';
import { InventoryReservationsModule } from '../inventory/reservations/inventory-reservations.module.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { OrdersModule } from './orders.module.js';
import { SellerOrderDecisionService } from './seller-order-decision.service.js';

@Module({
  imports: [InventoryReservationsModule, OrdersModule, OutboxModule],
  providers: [SellerOrderDecisionService],
  exports: [SellerOrderDecisionService],
})
export class SellerDecisionModule {}
