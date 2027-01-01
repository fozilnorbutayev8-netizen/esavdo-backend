# Seller ledger foundation

Confirmed payments enqueue one earning event per seller order. A configured
ledger worker records the original payment allocation, commission snapshot and
versioned component breakdown, then credits the seller's pending balance.
Successful seller and return refunds enqueue reversals against that original
calculation. Reversals are capped per component and against prior reversals.

Ledger accounts, calculations and entries are append-only. Posting is serialized
per seller and replayed events cannot create a second calculation. Amounts use
integer UZS. Pending balance is derived from the ledger entries.

The default policy is unconfigured. Commission bases, exclusions, delivery
commission and partial-refund rounding require approved policy and test vectors.
The worker leaves events unclaimed until that policy is connected. The fixture
policy in tests is not a production policy.

This foundation only posts pending earnings and reversals. Holds, release to
available, payout and reversals after release belong to M8. Existing paid orders
created before earning events were introduced need a separately reviewed
backfill before any rollout. No production migration or backfill was run.

Migration `1796420000000` refuses rollback when ledger history exists. PostgreSQL
coverage is in `test/payment-worker.pg-integration-spec.ts`.
