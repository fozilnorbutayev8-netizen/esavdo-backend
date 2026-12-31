# Return refunds and disputes

The return refund worker reads accepted inspection quantities and checkout-time
payment allocations. A versioned policy supplies item, delivery and tax amounts.
The worker checks prior reserved refunds and the original item, seller and
payment caps before creating a refund and provider attempt. All amounts are
integer UZS. Multiple returns on the same seller order are supported.

The default refund policy is unconfigured and leaves events unclaimed. Partial
rounding, delivery responsibility and tax allocation require approved rules.
Provider execution also requires a configured refund adapter. Test policies are
fixtures and are not production defaults.

Buyers can open a dispute about a seller decision or inspection, exchange
messages and evidence references with the seller, then escalate to Support.
Resolution requires a recorded Support decision from the configured reader.
The default reader returns no decision. An upheld inspection remains on hold
until its accepted refund succeeds. Reconsidering an inspection keeps the hold
for a separate compensation workflow. Reconsidering a seller decision allows
the return to proceed to receipt.

No public dispute endpoints or live provider integration are enabled. Migrations
`1796400000000` and `1796410000000` must precede deployment. Rollback refuses
to discard refund or dispute history. PostgreSQL integration tests are in
`test/payment-worker.pg-integration-spec.ts`.
