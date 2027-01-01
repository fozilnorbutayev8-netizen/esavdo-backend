import { Module } from '@nestjs/common';
import { OutboxModule } from '../outbox/outbox.module.js';
import { SellerLedgerPolicy, SellerLedgerService, UnconfiguredSellerLedgerPolicy } from './seller-ledger.service.js';

@Module({
  imports: [OutboxModule],
  providers: [SellerLedgerService, { provide: SellerLedgerPolicy, useClass: UnconfiguredSellerLedgerPolicy }],
  exports: [SellerLedgerService],
})
export class SellerLedgerModule {}
