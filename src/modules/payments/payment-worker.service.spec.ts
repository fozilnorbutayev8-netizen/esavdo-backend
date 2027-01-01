import { describe, expect, it, vi } from 'vitest';
import { PaymentWorkerOptions } from './payment-provider.js';
import { PaymentWorkerService } from './payment-worker.service.js';

const attemptId = '10000000-0000-4000-8000-000000000001';
const orderId = '10000000-0000-4000-8000-000000000002';
const lease = { aggregate_type: 'parent_order', aggregate_id: orderId, payload: { referenceId: attemptId },
  event_type: 'payment.init', attempts: 1 };
const request = { attemptId, parentOrderId: orderId, idempotencyKey: 'fixture-payment',
  amount: '125000', currency: 'UZS', providerTransactionId: null };

function workerFixture(configured = true) {
  const db = { query: vi.fn().mockResolvedValue([{ provider: 'fixture' }]) };
  const outbox = { claim: vi.fn().mockResolvedValue([lease]) };
  const state = { begin: vi.fn(), record: vi.fn().mockResolvedValue(undefined) };
  const adapter = { initiate: vi.fn(), lookup: vi.fn() };
  const registry = { configured, get: vi.fn().mockReturnValue(adapter) };
  type Dependencies = ConstructorParameters<typeof PaymentWorkerService>;
  const worker = new PaymentWorkerService(db as unknown as Dependencies[0], outbox as unknown as Dependencies[1],
    state as unknown as Dependencies[2], registry as unknown as Dependencies[3], new PaymentWorkerOptions());
  return { worker, db, outbox, state, adapter, registry };
}

describe('PaymentWorkerService payment flow', () => {
  it('leaves payment events untouched while no provider is configured', async () => {
    const f = workerFixture(false);
    await expect(f.worker.runBatch('test', 1)).resolves.toEqual({ claimed: 0, errors: 0 });
    expect(f.outbox.claim).not.toHaveBeenCalled();
  });

  it('records the result of an initial payment attempt', async () => {
    const f = workerFixture();
    const result = { kind: 'succeeded', attemptId, amount: request.amount, currency: 'UZS', transactionId: 'fixture-1' };
    f.state.begin.mockResolvedValue({ action: 'initiate', request });
    f.adapter.initiate.mockResolvedValue(result);
    await expect(f.worker.runBatch('test', 1)).resolves.toEqual({ claimed: 1, errors: 0 });
    expect(f.adapter.initiate).toHaveBeenCalledWith(request, expect.any(AbortSignal));
    expect(f.adapter.lookup).not.toHaveBeenCalled();
    expect(f.state.record).toHaveBeenCalledWith(lease, attemptId, result);
  });

  it('looks up an existing attempt and records an unknown outcome when the provider fails', async () => {
    const f = workerFixture();
    f.state.begin.mockResolvedValue({ action: 'lookup', request });
    f.adapter.lookup.mockRejectedValue(new Error('fixture unavailable'));
    await expect(f.worker.runBatch('test', 1)).resolves.toEqual({ claimed: 1, errors: 0 });
    expect(f.adapter.initiate).not.toHaveBeenCalled();
    expect(f.adapter.lookup).toHaveBeenCalledWith(request, expect.any(AbortSignal));
    expect(f.state.record).toHaveBeenCalledWith(lease, attemptId, { kind: 'unknown' });
  });

  it('does not call the provider for a completed attempt', async () => {
    const f = workerFixture();
    f.state.begin.mockResolvedValue({ action: 'done' });
    await expect(f.worker.runBatch('test', 1)).resolves.toEqual({ claimed: 1, errors: 0 });
    expect(f.adapter.initiate).not.toHaveBeenCalled();
    expect(f.adapter.lookup).not.toHaveBeenCalled();
    expect(f.state.record).not.toHaveBeenCalled();
  });
});
