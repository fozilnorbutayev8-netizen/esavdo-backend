import { Module } from '@nestjs/common';
import { SecurityModule } from '../auth/security.module.js';
import { RolesModule } from '../roles/roles.module.js';
import { CheckoutQuoteController } from './checkout-quote.controller.js';
import { CheckoutQuoteService } from './checkout-quote.service.js';
import { QuoteAllocationSolver } from './quote-allocation-solver.js';
import { QuoteSnapshotReader } from './quote-snapshot.reader.js';
import { QuoteCalculationPolicy, UnconfiguredQuoteCalculationPolicy } from './quote-policy.js';

@Module({
  imports: [SecurityModule, RolesModule],
  controllers: [CheckoutQuoteController],
  providers: [CheckoutQuoteService, QuoteSnapshotReader, QuoteAllocationSolver,
    { provide: QuoteCalculationPolicy, useClass: UnconfiguredQuoteCalculationPolicy }],
})
export class CheckoutQuoteApiModule {}
