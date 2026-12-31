# Checkout M3 claims and parent orders

M3 adds transactional schema and TypeORM metadata. No checkout endpoint,
payment provider call, or public order-number generator is enabled.

- Preallocate the claim and order UUIDs. Insert the claim first and the order
  second in the same transaction. The reciprocal composite foreign keys are
  deferred until commit and bind the exact pair and buyer.
- The buyer/key unique constraint elects one winner. A losing request reads
  the committed claim in a fresh transaction, compares the canonical request
  hash, and replays or reports a conflict. A rolled-back winner leaves the key
  available. Payment retries use the existing order.
- Order evidence, amounts, address and the 15-minute deadline are immutable.
  A deferred check reconciles selected item and delivery totals with the
  accepted evidence. Tax policy and public-number generation remain open.
- Operation claims use a type, scope and key. Their polymorphic scope and result
  identifiers have no foreign keys. Future handlers must validate them while
  holding the appropriate aggregate locks.
- Rollback is refused if an order or either kind of claim exists.
