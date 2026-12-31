# Checkout M5 inventory reservations

M5 adds the reservation schema and read-only projections. It does not enable
checkout, holds, expiry workers or stock mutations.

- One reservation belongs to one SellerOrder. Each allocation binds an OrderItem
  to a warehouse and an existing warehouse/variant balance. Composite foreign
  keys enforce the seller, product and variant scope.
- The allocation operation key is globally unique. Event operation keys are
  unique per allocation. The future writer must derive stable keys and acquire
  the appropriate operation claim before locking domain rows.
- The quantity equation is enforced with bigint arithmetic. Settled quantities
  cannot be reversed. Events are append-only and store before/after counters,
  status, actor, reason and correlation ID.
- Availability is on-hand minus active remaining quantity. The reader is for
  discovery and display. A writer must lock the balance, then re-read the active
  sum in its transaction before accepting any stock change.
- Payment expiry is read from the ParentOrder deadline. Candidate discovery is
  unlocked. The future worker must lock the parent first and recheck payment
  state and deadline before releasing anything.
- Balance rows must exist before allocation. The future writer must create
  missing zero-balance rows safely and lock them before inserting allocations.
  A zero balance cannot fund a hold.
- Aggregate status is a projection maintained by the future writer. The mixed
  terminal status policy remains open. Cross-row allocation totals, event
  consistency and aggregate reconciliation must be enforced by that writer.

Run the isolated PostgreSQL suite with npm run test:cart:pg. M5 rollback refuses
to drop reservation history. Production deployment and activation require
separate review. Before enabling holds, integrate every stock writer with the
balance-first reservation contract and verify concurrency on PostgreSQL.
