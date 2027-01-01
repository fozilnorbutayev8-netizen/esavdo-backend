import { Module } from '@nestjs/common';
import type { DynamicModule, InjectionToken, ModuleMetadata } from '@nestjs/common';
import { NamedPaymentProviderRegistry, PaymentProviderRegistry } from './payment-provider.js';
import type { PaymentProviderAdapter } from './payment-provider.js';

export type PaymentProviderRegistration = { name: string; token: InjectionToken<PaymentProviderAdapter> };

/** Adapter modules must export the tokens listed in registrations. */
@Module({})
export class PaymentProvidersModule {
  static register(options: {
    imports?: ModuleMetadata['imports'];
    adapters: readonly PaymentProviderRegistration[];
  }): DynamicModule {
    const names = options.adapters.map(({ name }) => name);
    return {
      module: PaymentProvidersModule,
      imports: options.imports ?? [],
      providers: [{
        provide: PaymentProviderRegistry,
        inject: options.adapters.map(({ token }) => token),
        useFactory: (...adapters: PaymentProviderAdapter[]) => new NamedPaymentProviderRegistry(
          names.map((name, index) => ({ name, adapter: adapters[index]! })),
        ),
      }],
      exports: [PaymentProviderRegistry],
    };
  }
}
