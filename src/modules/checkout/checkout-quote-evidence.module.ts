import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CHECKOUT_EVIDENCE_ENTITIES } from './quote-evidence.entity.js';
import { CheckoutClaim, OrderOperationClaim } from './checkout-claim.entity.js';

@Module({
  imports: [TypeOrmModule.forFeature([...CHECKOUT_EVIDENCE_ENTITIES, CheckoutClaim, OrderOperationClaim])],
  exports: [TypeOrmModule],
})
export class CheckoutQuoteEvidenceModule {}
