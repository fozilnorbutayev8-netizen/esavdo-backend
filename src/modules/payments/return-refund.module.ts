import { Module } from '@nestjs/common';
import { OutboxModule } from '../outbox/outbox.module.js';
import { ReturnRefundPolicy, ReturnRefundService, UnconfiguredReturnRefundPolicy } from './return-refund.service.js';

@Module({
  imports: [OutboxModule],
  providers: [ReturnRefundService, { provide: ReturnRefundPolicy, useClass: UnconfiguredReturnRefundPolicy }],
  exports: [ReturnRefundService],
})
export class ReturnRefundModule {}
