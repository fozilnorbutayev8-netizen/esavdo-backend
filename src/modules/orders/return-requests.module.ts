import { Module } from '@nestjs/common';
import { OutboxModule } from '../outbox/outbox.module.js';
import { ReturnEligibilityPolicy, ReturnRequestService, UnconfiguredReturnEligibilityPolicy } from './return-request.service.js';

@Module({
  imports: [OutboxModule],
  providers: [ReturnRequestService, { provide: ReturnEligibilityPolicy, useClass: UnconfiguredReturnEligibilityPolicy }],
  exports: [ReturnRequestService],
})
export class ReturnRequestsModule {}
