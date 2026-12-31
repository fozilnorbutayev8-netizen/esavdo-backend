# Payment worker

The dedicated worker consumes only `payment.init` and `payment.reconcile`
outbox events. It commits a processing marker before provider I/O, uses the
attempt's stable provider idempotency key, and performs lookup after a crash or
ambiguous result. It never starts a second charge to resolve an unknown result.

A verified full payment before the database deadline atomically marks the
parent paid, activates seller orders, and confirms reservations. Mismatched
references, amounts, currencies or transaction IDs remain unresolved. Late
success does not reopen the order or confirm stock. It emits
`payment.refund_required` and, when appropriate, `order.payment_expiry`.

## Running

Build with `npm run build`, then use `npm run start:payment-worker` in a
dedicated process. The default provider registry is unconfigured, so the process
exits before polling. Register an approved provider adapter in
`PaymentWorkerModule` first. The adapter must authenticate responses, enforce
merchant reference and amount binding, use the supplied idempotency key, and
implement a read-only status lookup. An ambiguous response is `unknown`.

The worker uses a 15-second provider timeout, 60-second leases, and 30-second
reconciliation retries. After 20 reconciliation attempts it dead-letters the
event and leaves the payment for manual reconciliation. Provider credentials
and raw responses must never be logged.

Webhook signature verification remains a separate integration. The lifecycle
worker consumes expiry and late-refund events as described in
`CHECKOUT_PAYMENT_LIFECYCLE.md`. No real provider, credentials or production
activation are included here.
