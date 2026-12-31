import { Module } from '@nestjs/common';
import { InventoryReservationsModule } from '../inventory/reservations/inventory-reservations.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { CheckoutOrchestrationService } from './checkout-orchestration.service.js';
import { CheckoutPolicy, UnconfiguredCheckoutPolicy } from './checkout-policy.js';
import { CheckoutValidationService } from './checkout-validation.service.js';

@Module({
  imports: [InventoryReservationsModule, OrdersModule, OutboxModule],
  providers: [
    CheckoutOrchestrationService, CheckoutValidationService,
    { provide: CheckoutPolicy, useClass: UnconfiguredCheckoutPolicy },
  ],
  exports: [CheckoutOrchestrationService],
})
export class CheckoutOrchestrationModule {}
