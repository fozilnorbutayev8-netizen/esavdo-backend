import { Module } from '@nestjs/common';
import { InventoryReservationsModule } from '../inventory/reservations/inventory-reservations.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { PaymentProviderRegistry, PaymentWorkerOptions, UnconfiguredPaymentProviderRegistry } from './payment-provider.js';
import { PaymentWorkerStateService } from './payment-worker-state.service.js';
import { PaymentWorkerService } from './payment-worker.service.js';

@Module({
  imports: [InventoryReservationsModule, OrdersModule, OutboxModule],
  providers: [PaymentWorkerOptions, PaymentWorkerStateService, PaymentWorkerService,
    { provide: PaymentProviderRegistry, useClass: UnconfiguredPaymentProviderRegistry }],
  exports: [PaymentWorkerService],
})
export class PaymentWorkerModule {}
