import { Injectable, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';

export type AllocationLine = { cartItemId: string; sellerId: string; variantId: string; quantity: number };
export type AllocationCandidate = {
  sellerId: string; warehouseId: string; variantId: string; deliveryMode: string;
  available: number; priority: number;
};
export type PlannedAllocation = AllocationCandidate & { cartItemId: string; quantity: number };
export type AllocationLimits = { version: string; maxWarehouses: number; maxShipments: number; maxNodes: number };
export type PlanScore = { deliveryFee: bigint; etaScore: bigint };
const unavailable = (): never => {
  throw new ServiceUnavailableException({ code: 'ALLOCATION_LIMIT_REACHED', message: 'Allocation search could not complete' });
};
const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const compareAllocation = (a: PlannedAllocation, b: PlannedAllocation) =>
  a.priority - b.priority || compareText(a.warehouseId,b.warehouseId) || compareText(a.variantId,b.variantId) ||
  compareText(a.deliveryMode,b.deliveryMode) || compareText(a.cartItemId,b.cartItemId) || a.quantity - b.quantity;
const shipmentKey = (a: AllocationCandidate) => [a.sellerId,a.warehouseId,a.deliveryMode].join(':');

/**
 * Exhaustive bounded search. The caller supplies versioned limits and a local
 * tariff/ETA scorer using previously obtained route evidence. No network I/O
 * occurs here. An incomplete search never returns an allegedly optimal plan.
 */
@Injectable()
export class QuoteAllocationSolver {
  solve(lines: readonly AllocationLine[], candidates: readonly AllocationCandidate[], limits: AllocationLimits,
    score: (plan: readonly PlannedAllocation[]) => PlanScore | null): PlannedAllocation[] {
    if (!limits.version?.trim() || [limits.maxWarehouses,limits.maxShipments,limits.maxNodes]
      .some((n) => !Number.isSafeInteger(n) || n < 1)) return unavailable();
    if (!lines.length || new Set(lines.map((l) => l.cartItemId)).size !== lines.length ||
      lines.some((l) => !Number.isSafeInteger(l.quantity) || l.quantity < 1 || l.quantity > 2147483647)) return unavailable();
    const relevant = candidates.filter((c) => lines.some((l) => l.sellerId === c.sellerId && l.variantId === c.variantId));
    const capacities = new Map<string, number>();
    const candidateKeys = new Set<string>();
    for (const c of relevant) {
      const pair = c.warehouseId + ':' + c.variantId;
      const key = shipmentKey(c) + ':' + c.variantId;
      if (!Number.isSafeInteger(c.available) || c.available < 0 || !Number.isSafeInteger(c.priority) ||
        candidateKeys.has(key) || (capacities.has(pair) && capacities.get(pair) !== c.available)) return unavailable();
      candidateKeys.add(key);
      capacities.set(pair,c.available);
    }
    if (new Set(relevant.map((c) => c.warehouseId)).size > limits.maxWarehouses) return unavailable();
    const ordered = [...lines].sort((a,b) => compareText(a.variantId,b.variantId) || compareText(a.cartItemId,b.cartItemId));
    const options = ordered.map((l) => relevant.filter((c) => c.sellerId === l.sellerId && c.variantId === l.variantId && c.available > 0)
      .sort((a,b) => a.priority - b.priority || compareText(a.warehouseId,b.warehouseId) || compareText(a.deliveryMode,b.deliveryMode)));
    const used = new Map<string, number>();
    const plan: PlannedAllocation[] = [];
    type Ranked = { plan: PlannedAllocation[]; score: PlanScore; warehouses: number; shipments: number };
    let best: Ranked | null = null;
    let nodes = 0;
    const better = (a: Ranked, b: Ranked) => {
      if (a.score.deliveryFee !== b.score.deliveryFee) return a.score.deliveryFee < b.score.deliveryFee;
      if (a.score.etaScore !== b.score.etaScore) return a.score.etaScore < b.score.etaScore;
      if (a.warehouses !== b.warehouses) return a.warehouses < b.warehouses;
      if (a.shipments !== b.shipments) return a.shipments < b.shipments;
      for (let i=0; i<Math.min(a.plan.length,b.plan.length); i++) {
        const order = compareAllocation(a.plan[i],b.plan[i]);
        if (order) return order < 0;
      }
      return a.plan.length < b.plan.length;
    };
    const visit = (lineIndex: number, optionIndex: number, remaining: number): void => {
      if (++nodes > limits.maxNodes) return unavailable();
      if (lineIndex === ordered.length) {
        const shipments = new Set(plan.map(shipmentKey)).size;
        if (shipments > limits.maxShipments) return unavailable();
        const sorted = [...plan].sort(compareAllocation);
        const result = score(sorted);
        if (!result) return;
        if (result.deliveryFee < 0n || result.etaScore < 0n) return unavailable();
        const rank = { plan: sorted, score: result, shipments, warehouses: new Set(plan.map((p) => p.warehouseId)).size };
        if (!best || better(rank,best)) best = rank;
        return;
      }
      if (remaining === 0) {
        visit(lineIndex+1,0,ordered[lineIndex+1]?.quantity ?? 0);
        return;
      }
      const candidate = options[lineIndex][optionIndex];
      if (!candidate) return;
      const pair = candidate.warehouseId + ':' + candidate.variantId;
      const already = used.get(pair) ?? 0;
      const max = Math.min(remaining,candidate.available-already);
      for (let quantity=max; quantity>=0; quantity--) {
        if (quantity) {
          used.set(pair,already+quantity);
          plan.push({ ...candidate, cartItemId: ordered[lineIndex].cartItemId, quantity });
        }
        visit(lineIndex,optionIndex+1,remaining-quantity);
        if (quantity) {
          plan.pop();
          used.set(pair,already);
        }
      }
    };
    visit(0,0,ordered[0].quantity);
    if (!best) throw new UnprocessableEntityException({ code: 'NO_FEASIBLE_ALLOCATION', message: 'No feasible allocation' });
    return (best as Ranked).plan;
  }
}
