import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CHECKOUT_EVIDENCE_ENTITIES } from './quote-evidence.entity.js';

@Module({
  imports: [TypeOrmModule.forFeature(CHECKOUT_EVIDENCE_ENTITIES)],
  exports: [TypeOrmModule],
})
export class CheckoutQuoteEvidenceModule {}
