# Seller settlement and payout foundation

The lifecycle worker releases pending earnings after a seller order is completed
and its recorded delivery eligibility time has passed. Completion requires
verified shipment delivery and the three-day window. Open returns, disputes,
unresolved refunds and successful refunds awaiting ledger posting block release.
The same holds are checked when reserving funds and before initiating a transfer.

Until an approved amount-level hold policy exists, a hold covers the entire
seller order. Balance views derive held amounts from current order state.
Payout reservations are recorded per order and serialized with order and seller
ledger writes. A repeated request key returns the existing payout when the
amount matches. A conflicting key or insufficient available balance is rejected.

Successful transfers move reserved funds to paid-out and fee buckets. A
definitive failure returns the reservation to available funds. Unknown outcomes
remain reserved while the worker looks up the stable provider key. A provider
may report `not_found` only when absence is conclusive and initiation with the
same key is idempotent. Existing transfers can finish while a later return is
open. A request is cancelled before initiation if refund debt has appeared.
An in-progress request can be cancelled only after conclusive provider absence
and before any provider reference has been recorded. Refunds debit remaining order funds first and record any shortfall as
seller debt. Future payout requests offset debt before reserving new funds.

The default payout policy and provider registry are unconfigured. Approved KYC,
limits, fees, destination selection and provider contracts are required before
requests can be made. The internal service has no public HTTP route. Manual
finance intervention, amount-level hold rules and operational reconciliation
procedures remain rollout work. Provider fee is deducted from the requested
amount; paid-out shows the net transfer and fees are shown separately.

Migration `1796430000000` extends the ledger and adds payout history.
Rollback refuses to discard payout or movement history. No production migration,
provider transfer or deployment was performed. PostgreSQL integration coverage
is in `test/payment-worker.pg-integration-spec.ts`.
