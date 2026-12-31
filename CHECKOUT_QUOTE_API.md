# Checkout quote API

## Routes

Both routes require a valid buyer JWT.

- `POST /checkout/quotes` accepts `addressId`, optional `promoCodes` and optional
  `selectedCartItemIds`. Omit the selection to request all cart lines. The
  response includes every cart line and the available selected IDs used for
  shipment and total calculation.
- `GET /checkout/quotes/:quoteId` returns the buyer's immutable quote. Other
  buyers receive 404.

Example request

```json
{
  "addressId": "00000000-0000-4000-8000-000000000001",
  "selectedCartItemIds": ["00000000-0000-4000-8000-000000000002"],
  "promoCodes": []
}
```

Prices, warehouse IDs and fees are calculated on the server. Quotes do not hold
inventory. To change the selected items, request a new quote. Checkout requires
consent matching the quote's selected IDs and revalidates the snapshots.

## Activation

The default QuoteCalculationPolicy rejects requests with 503. Configure an
approved buyer-owned address resolver, pricing and promotion rules, commission,
tax, route and delivery tariff policies, quote TTL and allocation limits before
enabling quote creation. Provider I/O belongs outside database transactions.
QuoteAllocationSolver can search plans using a local scorer backed by route
evidence and versioned limits. It reports 503 when search cannot complete and
422 when a complete search finds no feasible plan.

The additive migration 1796310000000 stores policy evidence. Existing quotes
without this evidence cannot create new orders. Its down migration refuses to
remove recorded policy evidence. No production migration is applied by this
change.

Tests use a fixture policy. They do not establish production routing or
pricing readiness.
