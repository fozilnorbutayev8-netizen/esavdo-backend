import { Injectable, ServiceUnavailableException } from '@nestjs/common';

export type QuoteCartLine = {
  cart_item_id: string; variant_id: string; quantity: number; product_id: string; seller_profile_id: string;
  product_name: string; variant_name: string; sku: string; price_uzs: number; inventory_source: string;
  variant_archived: boolean; product_status: string; seller_approval: string; seller_status: string;
  seller_archived_at: Date | null; category_active: boolean; attributes: unknown;
};
export type QuoteBalance = {
  warehouse_id: string; seller_id: string; variant_id: string; available: string;
  latitude: string | null; longitude: string | null; priority: number;
};
export type QuoteCalculationInput = {
  buyerUserId: string; addressId: string; promoCodes: readonly string[]; selectedCartItemIds: readonly string[];
  lines: readonly QuoteCartLine[]; balances: readonly QuoteBalance[];
};
export type QuoteCalculation = {
  calculationVersion: string; expiresAt: Date;
  /** Must include the buyer-owned address reference and revision. */
  addressSnapshot: { addressId: string; buyerUserId: string; revision: string; [key: string]: unknown };
  /** Versioned commission, tax and other policy evidence for checkout revalidation. */
  policySnapshot: {
    version: string;
    sellerPolicies: Record<string, { commissionRateBps: number; commissionPolicyVersion: string }>;
    [key: string]: unknown;
  };
  taxAmount: string | null;
  lines: ReadonlyMap<string, {
    available: boolean; unavailableReason: string | null; oldUnitPrice: string | null; unitPrice: string | null;
    marketplaceDiscount: string; sellerDiscount: string; discountInputs: unknown;
  }>;
  shipments: Array<{
    sellerId: string; warehouseId: string; deliveryMode: 'marketplace_courier' | 'seller_delivery';
    roadDistanceM: number; etaValue: string; etaUnit: string; routeProvider: string;
    routeReference: string | null; routeVersion: string | null; routeCalculatedAt: Date;
    tariffId: string; tariffVersion: string; tariffInputs: unknown; deliveryFee: string;
    destinationSnapshot: unknown; allocations: Array<{ cartItemId: string; quantity: number }>;
  }>;
};

/**
 * Resolve the owned address, approved pricing/commission/tax policies and route
 * evidence. Run provider I/O here, outside database transactions. Allocation
 * must follow the versioned search limits and ranking in the checkout spec.
 * Throw on unavailable dependencies or incomplete search.
 */
@Injectable()
export abstract class QuoteCalculationPolicy {
  abstract calculate(input: QuoteCalculationInput): Promise<QuoteCalculation>;
}

@Injectable()
export class UnconfiguredQuoteCalculationPolicy extends QuoteCalculationPolicy {
  async calculate(_input: QuoteCalculationInput): Promise<QuoteCalculation> {
    throw new ServiceUnavailableException('Quote pricing and delivery policies are not configured');
  }
}
