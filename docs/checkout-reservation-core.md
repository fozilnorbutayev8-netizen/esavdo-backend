# Inventory reservation core

The internal service uses the caller's PostgreSQL transaction. It exposes no
HTTP endpoint, scheduled worker or payment integration.

- Prepare the operation claim before taking domain locks. If it is a replay,
  return the stored result without changing order/payment state. Apply the
  prepared operation in the same transaction and roll back on any error.
- Hold validates the entire parent allocation, locks balances in canonical
  order and checks current availability. It leaves physical stock unchanged.
- Confirm requires an on-time paid parent. Expire requires an already
  cancelled, expired parent and a passed database deadline. The future payment
  orchestrator must update the parent and apply the reservation transition
  atomically after preparing the claim.
- Consume writes the physical movement and reservation event in the same
  transaction. Release changes reservation counters only. Order/shipment
  state changes must be coordinated by the future orchestrator.
- Adjustment, transfer and legacy opening balance check active reservations
  after locking the balance. Warehouse selection uses available quantity.
- Mixed terminal reservation status is still a business decision. The core
  rejects transitions that would require that projection until the rule is
  approved. No checkout or expiry worker is enabled.

Deploy M1–M5 migrations before this code. Run npm run test:cart:pg for the
isolated PostgreSQL suite. Before enabling checkout, integrate payment,
order-state and outbox transitions, confirm the mixed-terminal policy and
validate the complete concurrency matrix.
The balance check requires PostgreSQL READ COMMITTED isolation so its
post-lock query sees reservations committed while the lock was being acquired.
Other isolation levels are rejected by reservation writes.
