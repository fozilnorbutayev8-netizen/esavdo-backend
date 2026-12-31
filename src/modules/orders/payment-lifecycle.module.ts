import { Module } from '@nestjs/common';
import { InventoryReservationsModule } from '../inventory/reservations/inventory-reservations.module.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { LateRefundService, RefundProviderRegistry, UnconfiguredRefundProviderRegistry } from '../payments/late-refund.service.js';
import { OrdersModule } from './orders.module.js';
import { PaymentExpiryService } from './payment-expiry.service.js';

@Module({
  imports: [InventoryReservationsModule, OrdersModule, OutboxModule],
  providers: [PaymentExpiryService, LateRefundService,
    { provide: RefundProviderRegistry, useClass: UnconfiguredRefundProviderRegistry }],
  exports: [PaymentExpiryService, LateRefundService, RefundProviderRegistry],
})
export class PaymentLifecycleModule {}
