# Checkout orchestration

The internal CheckoutOrchestrationService creates the parent and seller orders,
item snapshots, warehouse holds, payment attempt, allocations and payment.init
outbox event in one READ COMMITTED transaction. It removes only selected cart
lines. It accepts a buyer ID from the authenticated caller and persisted quote
and consent IDs. The same key and command replay the existing claim in a fresh
transaction. A changed command with the same key conflicts.

## Integration requirements

- Quote creation must use checkoutCartFingerprint on every cart line, including
  unselected lines. Store the immutable quote and explicit consent using the
  M2 schema.
- CheckoutPolicy must be implemented and registered in
  CheckoutOrchestrationModule after the marketplace decisions are approved.
  It must revalidate the current address and revision, pricing and discount
  inputs and limits, product attributes, delivery and tariff validity,
  commission, return policy and tax using the supplied transaction manager.
  Reserve any policy-limited resources in that same transaction where required.
  It must supply approved order numbers, payment provider, and immutable
  snapshots. Never call a provider or routing service while holding locks.
- A non-null tax requires full selection because the quote currently stores
  only aggregate tax. Partial taxed checkout requires additional evidence.
- The internal key syntax is 1–255 ASCII letters, digits, or : . _ / -.
  The request digest uses SHA-256 over the versioned canonical command and
  persisted evidence hashes. Confirm the public API and retention policy before
  exposing it.
- The default policy rejects checkout. No checkout HTTP route, quote creation
  endpoint, payment provider adapter, dispatch worker or deployment is enabled
  by this module.

Run the isolated PostgreSQL suite with npm run test:cart:pg. The checkout
integration tests use a test-only policy and do not establish production policy
or provider readiness.
