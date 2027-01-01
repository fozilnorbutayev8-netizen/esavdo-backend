# Fiscal document foundation

Confirmed and late payment records, and successful refunds, enqueue fiscal
source events in the same transaction as the financial change. The fiscal
worker reads immutable payment allocations and order-item snapshots. It
records a versioned decision and, for issuance, one parent receipt with
seller allocations or a refund correction linked to the issued receipt.

Document amounts must match their source allocations. Corrections are capped
by the original seller allocation and its recorded tax. A correction waits
until the original receipt is issued. Duplicate source events reuse the
recorded decision. Issuance uses a stable document key and provider lookup
after an uncertain outcome. A mismatched response leaves the document pending
for reconciliation. The policy receives original fiscal allocations and
previous correction totals for versioned tax and rounding decisions.

The default fiscal policy and provider registry are unconfigured. Legal and
operator approval is required for receipt fields, tax treatment, seller data,
late captures and correction sequencing. The foundation does not issue a
late-payment receipt. A configured policy may record an approved skip or
send the event for review. No fiscal tax rate is inferred.

Policy outputs must contain only approved fiscal data. Provider selection,
data retention, review and failed-document recovery, operational reporting,
and the legal approval of the single-parent receipt remain rollout work.
No public fiscal endpoint, live provider connection or production migration
was enabled. Payments and refunds recorded before these events were added
require a separately reviewed backfill if they fall within the approved scope.

Migration `1796440000000` adds fiscal decisions, documents and allocations.
Rollback refuses to discard fiscal history. PostgreSQL integration tests
exercise migration up/down, multi-seller receipts, correction ordering,
provider mismatch and late-payment decisions.
