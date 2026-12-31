# Seller order decisions

Authenticated, approved and active sellers can decide only their own orders.
Both endpoints require an `Idempotency-Key` header, containing 1–100 letters,
digits, dots, underscores or hyphens.

- `POST /seller/orders/:id/accept` confirms the seller order.
- `POST /seller/orders/:id/reject` takes a JSON body with a nonempty
  `reason` of at most 300 characters. The reason is stored for the buyer.

Successful responses contain `sellerOrderId` and `outcome`. Repeating the
same action, key and reason returns the original outcome. Reusing the key
with a different reason returns a conflict. Decisions after the deadline
return a conflict.

The lifecycle worker checks the 30-minute deadline set at payment
confirmation. It cancels only the overdue seller order, releases that
seller's remaining reservation and queues its full allocation for refund.
Other seller orders remain active. Decision, audit, reservation changes and
outbox events commit in one transaction.

Run the existing `npm run start:payment-lifecycle` process after building.
The refund provider must be configured for actual execution. Review and
apply migrations `1796330000000` and `1796340000000` before using this flow.
No production migration or provider activation is performed by this change.
