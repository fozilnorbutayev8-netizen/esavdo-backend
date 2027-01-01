import { Module } from '@nestjs/common';
import { InventoryReservationsModule } from '../inventory/reservations/inventory-reservations.module.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { LateRefundService, RefundProviderRegistry, UnconfiguredRefundProviderRegistry } from '../payments/late-refund.service.js';
import { ReturnRefundModule } from '../payments/return-refund.module.js';
import { SellerLedgerModule } from '../payments/seller-ledger.module.js';
import { SellerPayoutModule } from '../payments/seller-payout.module.js';
import { FiscalDocumentModule } from '../fiscal/fiscal-document.module.js';
import { NotificationCenterModule } from '../notifications/notification-center.module.js';
import { FinancialReportModule } from '../reporting/financial-report.module.js';
import { OrdersModule } from './orders.module.js';
import { PaymentExpiryService } from './payment-expiry.service.js';
import { SellerDecisionModule } from './seller-decision.module.js';

@Module({
  imports: [InventoryReservationsModule, OrdersModule, OutboxModule, SellerDecisionModule, ReturnRefundModule, SellerLedgerModule,
    SellerPayoutModule, FiscalDocumentModule, NotificationCenterModule, FinancialReportModule],
  providers: [PaymentExpiryService, LateRefundService,
    { provide: RefundProviderRegistry, useClass: UnconfiguredRefundProviderRegistry }],
  exports: [PaymentExpiryService, LateRefundService, RefundProviderRegistry],
})
export class PaymentLifecycleModule {}
