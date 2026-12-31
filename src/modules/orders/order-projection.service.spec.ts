import { describe, expect, it } from 'vitest';
import { projectParentStatus, sellerOrderSummary } from './order-projection.service.js';
import type { SellerFulfillmentStatus } from './seller-order.entity.js';

function child(fulfillmentStatus: SellerFulfillmentStatus, cancelledQuantity = 0, completedQuantity = 0) {
  return { fulfillmentStatus, items: [{ quantity: 4, cancelledQuantity, completedQuantity }] };
}

describe('order status projection', () => {
  it.each([
    [[child('awaiting_payment'), child('awaiting_payment')], 'awaiting_payment'],
    [[child('cancelled', 4), child('cancelled', 4)], 'cancelled'],
    [[child('completed', 0, 4), child('completed', 0, 4)], 'completed'],
    [[child('completed', 0, 4), child('preparing')], 'partially_completed'],
    [[child('completed', 1, 3), child('cancelled', 4)], 'partially_completed'],
    [[child('cancelled', 4), child('preparing')], 'partially_cancelled'],
    [[child('partially_shipped', 1), child('preparing')], 'partially_cancelled'],
    [[child('shipped'), child('delivered')], 'in_progress'],
  ] as const)('projects fulfillment and item outcomes', (children, expected) => {
    expect(projectParentStatus([...children])).toBe(expected);
  });

  it('keeps partial cancellation separate from fulfillment progress', () => {
    expect(sellerOrderSummary('partially_shipped', 'partial', child('partially_shipped', 1).items)).toBe('partially_cancelled');
    expect(sellerOrderSummary('completed', 'partial', child('completed', 1, 3).items)).toBe('partially_completed');
    expect(sellerOrderSummary('shipped', 'none', child('shipped').items)).toBe('shipped');
    expect(() => projectParentStatus([])).toThrow();
  });
});
