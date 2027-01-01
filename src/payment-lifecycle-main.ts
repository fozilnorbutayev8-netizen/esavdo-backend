import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { PaymentWorkerRootModule } from './modules/payments/payment-worker-root.module.js';
import { PaymentExpiryService } from './modules/orders/payment-expiry.service.js';
import { LateRefundService } from './modules/payments/late-refund.service.js';
import { ReturnRefundService } from './modules/payments/return-refund.service.js';
import { SellerLedgerService } from './modules/payments/seller-ledger.service.js';
import { SellerPayoutService } from './modules/payments/seller-payout.service.js';
import { FiscalDocumentService } from './modules/fiscal/fiscal-document.service.js';
import { NotificationCenterService } from './modules/notifications/notification-center.service.js';
import { SellerOrderDecisionService } from './modules/orders/seller-order-decision.service.js';
import { ShipmentAllocationService } from './modules/orders/shipment-allocation.service.js';
import { ShipmentDeliveryService } from './modules/orders/shipment-delivery.service.js';

async function main() {
  const app = await NestFactory.createApplicationContext(PaymentWorkerRootModule, { logger: ['error','warn','log'] });
  const log = new Logger('PaymentLifecycle');
  const stop = () => { stopping = true; };
  let stopping = false;
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
  try {
    const expiry = app.get(PaymentExpiryService);
    const refunds = app.get(LateRefundService);
    const returnRefunds = app.get(ReturnRefundService);
    const ledger = app.get(SellerLedgerService);
    const payouts = app.get(SellerPayoutService);
    const fiscal = app.get(FiscalDocumentService);
    const notifications = app.get(NotificationCenterService);
    const sellers = app.get(SellerOrderDecisionService);
    const shipments = app.get(ShipmentAllocationService);
    const deliveries = app.get(ShipmentDeliveryService);
    const owner = 'lifecycle-' + randomUUID();
    while (!stopping) {
      const expired = await expiry.runBatch(owner);
      const decisions = await sellers.runTimeoutBatch();
      const assignments = await shipments.expireAssignments();
      const completion = await deliveries.completeDue();
      const returnRefund = await returnRefunds.runBatch(owner,1);
      const refund = await refunds.runBatch(owner,1);
      const accounting = await ledger.runBatch(owner,10);
      const release = await payouts.releaseDue();
      const transfers = await payouts.runBatch(owner,1);
      const documents = await fiscal.runBatch(owner,5);
      const messages = await notifications.runBatch(owner,10);
      if (expired.errors || decisions.errors || assignments.errors || completion.errors || returnRefund.errors || refund.errors || accounting.errors || release.errors || transfers.errors || documents.errors || messages.errors) log.warn('Lifecycle batch had recoverable errors');
      if (!stopping) await new Promise<void>((resolve) => setTimeout(resolve,1000));
    }
  } finally {
    process.removeListener('SIGINT',stop);
    process.removeListener('SIGTERM',stop);
    await app.close();
  }
}

main().catch(() => {
  new Logger('PaymentLifecycle').error('Lifecycle worker stopped. Check database availability.');
  process.exitCode = 1;
});
