import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/cart.pg-integration-spec.ts', 'test/checkout-m1.pg-integration-spec.ts', 'test/checkout-m2.pg-integration-spec.ts', 'test/checkout-m3.pg-integration-spec.ts', 'test/checkout-m4.pg-integration-spec.ts', 'test/checkout-m5.pg-integration-spec.ts', 'test/checkout-reservation-core.pg-integration-spec.ts', 'test/checkout-m6.pg-integration-spec.ts', 'test/checkout-orchestration.pg-integration-spec.ts', 'test/checkout-quote-api.pg-integration-spec.ts', 'test/checkout-buyer-consent.pg-integration-spec.ts', 'test/payment-worker.pg-integration-spec.ts', 'test/inventory.pg-integration-spec.ts', 'test/catalog-category.pg-integration-spec.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
