import { Module } from '@nestjs/common';
import { OutboxModule } from '../outbox/outbox.module.js';
import { SellerPayoutPolicy, SellerPayoutProviders, SellerPayoutService, UnconfiguredSellerPayoutPolicy,
  UnconfiguredSellerPayoutProviders } from './seller-payout.service.js';

@Module({
  imports: [OutboxModule],
  providers: [SellerPayoutService, { provide: SellerPayoutPolicy, useClass: UnconfiguredSellerPayoutPolicy },
    { provide: SellerPayoutProviders, useClass: UnconfiguredSellerPayoutProviders }],
  exports: [SellerPayoutService],
})
export class SellerPayoutModule {}
