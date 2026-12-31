import { Module } from '@nestjs/common';
import { OutboxModule } from '../outbox/outbox.module.js';
import { ReturnRestockService } from '../inventory/return-restock.service.js';
import { ReturnHandlingService } from './return-handling.service.js';
import { ReturnEligibilityPolicy, ReturnRequestService, UnconfiguredReturnEligibilityPolicy } from './return-request.service.js';

@Module({
  imports: [OutboxModule],
  providers: [ReturnRequestService, ReturnHandlingService, ReturnRestockService, { provide: ReturnEligibilityPolicy, useClass: UnconfiguredReturnEligibilityPolicy }],
  exports: [ReturnRequestService, ReturnHandlingService],
})
export class ReturnRequestsModule {}
