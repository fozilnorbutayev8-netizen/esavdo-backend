# Return handling

The seller can approve a request awaiting review or send it to dispute review.
An approved return can be received at an active seller warehouse. Receipt covers
the entire request. Inspection then records each item's sellable, unsellable and
rejected quantities, condition and evidence references.

Only sellable quantities create `return_restock` movements. Accepted quantities
also increase the order item's returned count. Rejected quantities remain held
for dispute review. Commands retain actor and event history and replay with the
same operation key without repeating stock movements.

Accepted quantities emit `return.refund_required` for later processing. Refund
amount calculation, provider execution, dispute resolution and settlement
release are still unconfigured. Return holds remain until a future resolution
workflow is implemented. No public handling endpoint is enabled.

Migration `1796390000000` adds receipt and inspection records. Rollback refuses
to remove handling history. PostgreSQL integration coverage is in
`test/payment-worker.pg-integration-spec.ts`.
