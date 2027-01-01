import { Module } from '@nestjs/common';
import { OutboxModule } from '../outbox/outbox.module.js';
import { FiscalDocumentService, FiscalPolicy, FiscalProviders, UnconfiguredFiscalPolicy,
  UnconfiguredFiscalProviders } from './fiscal-document.service.js';

@Module({
  imports: [OutboxModule],
  providers: [FiscalDocumentService, { provide: FiscalPolicy, useClass: UnconfiguredFiscalPolicy },
    { provide: FiscalProviders, useClass: UnconfiguredFiscalProviders }],
  exports: [FiscalDocumentService],
})
export class FiscalDocumentModule {}
