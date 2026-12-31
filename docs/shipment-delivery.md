# Shipment delivery and completion

The internal shipment workflow records pickup, transit and delivery separately.
Delivery may be recorded directly after pickup when transit was not reported.
Each shipment needs its own confirmed business evidence. Repeated confirmation
with the same reference leaves quantities and events unchanged.

The delivery evidence reader and completion clearance are unconfigured by
default. The reader must return a stable, confirmed record for the requested
shipment and reference. The clearance must account for open returns, disputes
and settlement holds. Their implementations must be connected before these
operations can be used in production. No public delivery endpoint is enabled.

The lifecycle worker checks delivered seller orders after three days from the
last shipment delivery. It also requires no pending seller refund and a positive
clearance. Future return and dispute writers must coordinate with completion
using the same parent-order transaction lock. Completion moves pending delivered
quantities to completed quantities and emits an outbox event. It does not pay
the seller or alter payment balances.

Migration `1796370000000` must precede the application rollout. Rollback refuses
to remove recorded delivery history. PostgreSQL integration coverage is in
`test/payment-worker.pg-integration-spec.ts`.
