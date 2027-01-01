import { Module } from '@nestjs/common';
import { InventoryReservationsModule } from '../inventory/reservations/inventory-reservations.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { PaymentWorkerOptions } from './payment-provider.js';
import { PaymentProvidersModule } from './payment-providers.module.js';
import { PaymentWorkerStateService } from './payment-worker-state.service.js';
import { PaymentWorkerService } from './payment-worker.service.js';

@Module({
  imports: [InventoryReservationsModule, OrdersModule, OutboxModule,
    PaymentProvidersModule.register({ adapters: [] })],
  providers: [PaymentWorkerOptions, PaymentWorkerStateService, PaymentWorkerService],
  exports: [PaymentWorkerService],
})
export class PaymentWorkerModule {}
