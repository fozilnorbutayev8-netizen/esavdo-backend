import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PAYMENT_ENTITIES } from './payment-foundation.entity.js';
import { PaymentInboxService } from './payment-inbox.service.js';

@Module({
  imports: [TypeOrmModule.forFeature(PAYMENT_ENTITIES)],
  providers: [PaymentInboxService],
  exports: [PaymentInboxService],
})
export class PaymentFoundationModule {}
