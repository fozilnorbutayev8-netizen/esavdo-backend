import { Injectable } from '@nestjs/common';

export type PaymentProviderRequest = {
  attemptId: string; parentOrderId: string; idempotencyKey: string; amount: string; currency: string;
  providerTransactionId: string | null;
};
export type PaymentProviderResult =
  | { kind: 'unknown' }
  | { kind: 'pending' | 'succeeded' | 'failed'; attemptId: string; amount: string; currency: string;
      transactionId: string | null };

/**
 * Implementations must authenticate server responses, bind the merchant
 * reference and amount, and use the supplied provider idempotency key.
 * lookup never creates a charge. Timeouts and ambiguous responses are unknown.
 */
export interface PaymentProviderAdapter {
  initiate(request: PaymentProviderRequest, signal: AbortSignal): Promise<PaymentProviderResult>;
  lookup(request: PaymentProviderRequest, signal: AbortSignal): Promise<PaymentProviderResult>;
}

@Injectable()
export abstract class PaymentProviderRegistry {
  abstract get configured(): boolean;
  abstract get(provider: string): PaymentProviderAdapter | undefined;
}

/** Routes each recorded provider name to its own adapter. */
export class NamedPaymentProviderRegistry extends PaymentProviderRegistry {
  private readonly adapters = new Map<string, PaymentProviderAdapter>();

  constructor(entries: ReadonlyArray<{ name: string; adapter: PaymentProviderAdapter }>) {
    super();
    for (const { name, adapter } of entries) {
      if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(name) || this.adapters.has(name)) {
        throw new Error('Invalid or duplicate payment provider name');
      }
      this.adapters.set(name, adapter);
    }
  }

  get configured() { return this.adapters.size > 0; }
  get(provider: string): PaymentProviderAdapter | undefined { return this.adapters.get(provider); }
}

@Injectable()
export class UnconfiguredPaymentProviderRegistry extends PaymentProviderRegistry {
  get configured() { return false; }
  get(_provider: string): PaymentProviderAdapter | undefined { return undefined; }
}

/** Operational limits only. Provider contracts and credentials remain unconfigured. */
@Injectable()
export class PaymentWorkerOptions {
  readonly timeoutMs = 15_000;
  readonly leaseSeconds = 60;
  readonly retrySeconds = 30;
  readonly maxReconcileAttempts = 20;
}
