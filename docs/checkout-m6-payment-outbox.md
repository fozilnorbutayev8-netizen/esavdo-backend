# Checkout M6 payment and outbox foundation

M6 adds payment attempts, seller payment allocations, the verified-provider inbox
and transactional outbox storage. No provider adapter, webhook route, scheduled
dispatcher or checkout endpoint is enabled.

- An attempt is bound to the parent order's exact currency and total. One
  unresolved attempt is allowed per parent, including unknown reconciliation
  outcomes. The future payment handler must lock the parent and prevent retries
  after success. Late or duplicate external charges still require reconciliation.
- Allocation rows are immutable snapshots scoped to the attempt and seller
  order. The payment handler must verify the cross-row sum against the parent
  total under the parent lock. A null tax snapshot means the policy is unresolved.
- Call recordVerified only after provider-specific signature and replay-window
  verification. The inbox stores a payload hash and normalized identifiers and
  amounts, never the raw body. Duplicate IDs with a different envelope conflict.
  Verify the provider transaction, amount and currency before applying any result.
- Enqueue outbox events in the same transaction as the aggregate change, after
  taking the required domain locks. Payloads contain only UUID references and
  correlation IDs. Consumers fetch authoritative data by reference.
- Claim leases in a separate short transaction, then perform external I/O
  outside the database transaction with a stable provider idempotency key.
  In the result transaction, take the idempotency and domain locks first and
  call finish last. Expired lease tokens cannot acknowledge results.
- Lease bounds of 1–300 seconds and batches of up to 100 are implementation
  safeguards. Retry timing, maximum attempts, provider mapping and operational
  dead-letter handling remain deployment decisions.

Run npm run test:cart:pg for the isolated PostgreSQL suite. M6 rollback refuses
to remove persisted history. Deploy migrations before application code.
Provider contracts, zero-total payment handling, tax, refund/reconciliation
policy and production rollout remain open.
