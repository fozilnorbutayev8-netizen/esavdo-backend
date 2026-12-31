import { ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { QuoteAllocationSolver } from './quote-allocation-solver.js';
import type { AllocationCandidate, AllocationLimits } from './quote-allocation-solver.js';

const solver = new QuoteAllocationSolver();
const limits: AllocationLimits = { version: 'test', maxWarehouses: 5, maxShipments: 5, maxNodes: 1000 };
const line = { cartItemId: 'line', sellerId: 'seller', variantId: 'variant', quantity: 2 };
const candidate = (warehouseId: string, available: number, priority: number): AllocationCandidate =>
  ({ sellerId: 'seller', warehouseId, variantId: 'variant', deliveryMode: 'seller_delivery', available, priority });

describe('QuoteAllocationSolver', () => {
  it('ranks fee before ETA and uses stable priority for equal scores', () => {
    const candidates = [candidate('a', 2, 1), candidate('b', 2, 2), candidate('c', 2, 3)];
    const plan = solver.solve([line], candidates, limits, (p) => ({
      deliveryFee: p[0].warehouseId === 'a' ? 10n : 5n,
      etaScore: p[0].warehouseId === 'c' ? 2n : 1n,
    }));
    expect(plan.map((p) => p.warehouseId)).toEqual(['b']);
  });
  it('splits across warehouses and shares stock between delivery modes', () => {
    const candidates = [candidate('a', 1, 1), { ...candidate('a', 1, 1), deliveryMode: 'marketplace_courier' }, candidate('b', 1, 2)];
    const plan = solver.solve([line], candidates, limits, () => ({ deliveryFee: 1n, etaScore: 1n }));
    expect(new Set(plan.map((p) => p.warehouseId)).size).toBe(2);
    expect(plan.reduce((n,p) => n+p.quantity,0)).toBe(2);
    expect(() => solver.solve([{ ...line, quantity: 3 }], candidates, limits, () => ({ deliveryFee: 1n, etaScore: 1n })))
      .toThrow(UnprocessableEntityException);
  });
  it('reports incomplete search rather than returning a partial optimum', () => {
    expect(() => solver.solve([line], [candidate('a', 2, 1)], { ...limits, maxNodes: 2 },
      () => ({ deliveryFee: 1n, etaScore: 1n }))).toThrow(ServiceUnavailableException);
    expect(() => solver.solve([line], [candidate('a', 2, 1),candidate('b', 2, 2)], { ...limits, maxWarehouses: 1 },
      () => ({ deliveryFee: 1n, etaScore: 1n }))).toThrow(ServiceUnavailableException);
  });
});
