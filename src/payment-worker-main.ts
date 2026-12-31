import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { PaymentWorkerRootModule } from './modules/payments/payment-worker-root.module.js';
import { PaymentProviderRegistry } from './modules/payments/payment-provider.js';
import { PaymentWorkerService } from './modules/payments/payment-worker.service.js';

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(PaymentWorkerRootModule, { logger: ['error','warn','log'] });
  const log = new Logger('PaymentWorker');
  try {
    if (!app.get(PaymentProviderRegistry).configured) throw new Error('Payment provider is not configured');
    const worker = app.get(PaymentWorkerService);
    const owner = 'payment-' + randomUUID();
    let stopping = false;
    const stop = () => { stopping = true; };
    process.once('SIGINT',stop);
    process.once('SIGTERM',stop);
    try {
      while (!stopping) {
        const result = await worker.runBatch(owner,1);
        if (result.errors) log.warn('Payment batch had ' + result.errors + ' recoverable errors');
        if (!result.claimed && !stopping) await new Promise<void>((resolve) => setTimeout(resolve,1000));
      }
    } finally {
      process.removeListener('SIGINT',stop);
      process.removeListener('SIGTERM',stop);
    }
  } finally { await app.close(); }
}

main().catch(() => {
  new Logger('PaymentWorker').error('Worker stopped. Check provider configuration and database availability.');
  process.exitCode = 1;
});
