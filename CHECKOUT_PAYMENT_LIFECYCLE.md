# Payment expiry and late refunds

The lifecycle worker scans overdue payment-pending reservations and consumes
`order.payment_expiry`. It locks and rechecks each parent before cancelling
seller orders, moving unshipped quantities to cancelled, and expiring the
reservation. On-hand stock does not change. Paid orders and confirmed
reservations are never expired. An uncertain payment remains in reconciliation
until the payment worker establishes its outcome.

Verified late captures produce `payment.refund_required`. The lifecycle worker
creates one full refund per nonzero seller allocation, with immutable item
snapshots and a stable provider key. It then consumes `refund.execute` when a
refund provider is configured. A durable processing marker is committed before
provider I/O. Recovery and ambiguous responses use read-only lookup. Failed
or exhausted refunds require manual reconciliation. The parent is marked
refunded only after all seller refunds succeed.

This flow covers full late captures and full seller-order rejection or timeout
refunds. General returns and item-level partial refunds require their own
policies and commands. See `SELLER_ORDER_DECISIONS.md`.

## Running

Build with `npm run build`, then run `npm run start:payment-lifecycle` in a
dedicated process alongside the payment worker. The default refund registry
is unconfigured. Refund requests are persisted and execution events remain
queued until an approved adapter is registered in `PaymentLifecycleModule`.
The adapter must authenticate responses, bind the original payment and refund
amount, support seller-scoped partial refunds with stable idempotency keys,
and provide read-only lookup.

Migration `1796320000000-CreateLatePaymentRefunds` adds the refund tables.
Review and apply it through the project's migration process before running
the worker. No production migration or provider call is performed by this
change. Monitor dead-letter events and reconciliation-required records for
manual follow-up.
