import { Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';
import { NamedPaymentProviderRegistry, PaymentProviderRegistry } from './payment-provider.js';
import { PaymentProvidersModule } from './payment-providers.module.js';
import type { PaymentProviderAdapter } from './payment-provider.js';

const clickToken = Symbol('click fixture');
const paymeToken = Symbol('payme fixture');
const uzumToken = Symbol('uzum fixture');
const click: PaymentProviderAdapter = { initiate: vi.fn(), lookup: vi.fn() };
const payme: PaymentProviderAdapter = { initiate: vi.fn(), lookup: vi.fn() };
const uzum: PaymentProviderAdapter = { initiate: vi.fn(), lookup: vi.fn() };

@Module({
  providers: [{ provide: clickToken, useValue: click }, { provide: paymeToken, useValue: payme },
    { provide: uzumToken, useValue: uzum }],
  exports: [clickToken, paymeToken, uzumToken],
})
class FixtureAdaptersModule {}

describe('payment provider registration', () => {
  it('resolves independent adapters for each recorded provider', async () => {
    const module = await Test.createTestingModule({ imports: [PaymentProvidersModule.register({
      imports: [FixtureAdaptersModule],
      adapters: [{ name: 'click', token: clickToken }, { name: 'payme', token: paymeToken },
        { name: 'uzum', token: uzumToken }],
    })] }).compile();
    try {
      const registry = module.get(PaymentProviderRegistry);
      expect(registry.configured).toBe(true);
      expect(registry.get('click')).toBe(click);
      expect(registry.get('payme')).toBe(payme);
      expect(registry.get('uzum')).toBe(uzum);
      expect(registry.get('other')).toBeUndefined();
    } finally {
      await module.close();
    }
  });

  it('remains unconfigured with no registered adapters', async () => {
    const module = await Test.createTestingModule({ imports: [PaymentProvidersModule.register({ adapters: [] })] }).compile();
    try {
      expect(module.get(PaymentProviderRegistry).configured).toBe(false);
    } finally {
      await module.close();
    }
  });

  it('rejects duplicate provider names', () => {
    expect(() => new NamedPaymentProviderRegistry([
      { name: 'click', adapter: click }, { name: 'click', adapter: payme },
    ])).toThrow('Invalid or duplicate payment provider name');
  });
});
