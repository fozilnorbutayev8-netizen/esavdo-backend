import { Module } from '@nestjs/common';
import { FinancialReportService } from './financial-report.service.js';

@Module({ providers: [FinancialReportService], exports: [FinancialReportService] })
export class FinancialReportModule {}
