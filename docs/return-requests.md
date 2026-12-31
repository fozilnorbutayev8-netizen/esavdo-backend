# Return requests

The internal return service opens requests against delivered shipment items.
One request covers one shipment and can include multiple order items. The
requested quantity is limited by both the shipment allocation and the remaining
delivered quantity across the order item. Active requests reserve quantity until
withdrawn. Opening and withdrawing use separate idempotent commands and retain
their event history.

The eligibility policy receives the checkout-time snapshot and the shipment's
delivery and request timestamps. The default policy sends requests to review.
Automatic approval requires an explicitly configured, versioned policy. Category
windows and legal exceptions still require approval before enabling it.

An active request blocks seller-order completion under the same parent-order
transaction lock. This is a conservative seller-order hold. The future settlement
workflow must calculate holds for the affected amount and coordinate with the
same lock. Physical receipt and inspection are recorded by the return handling
workflow. Refund calculation and dispute resolution remain separate workflows.
No public return endpoint or refund execution is enabled by this module.

Migration `1796380000000` adds the request records and extends operation claims.
Rollback refuses to remove return history. PostgreSQL integration coverage is in
`test/payment-worker.pg-integration-spec.ts`.
