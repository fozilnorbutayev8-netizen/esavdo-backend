# Notifications and financial reporting

Business transitions enqueue notification events in their own transactions.
The center projects paid orders, seller decisions, delivered shipments,
completed seller orders, return requests, refunds and payout outcomes.
Recipients are resolved from the corresponding order or payout. The event
and recipient identify each notification, so replay does not duplicate it.

The internal center lists notifications in Uzbek, Russian or English and
marks them read within the supplied user scope. It uses versioned templates
and stores only order numbers or amounts as template parameters. A caller
must supply the user identity and locale from its own application context.
No public HTTP route is enabled.

The default preferences create center entries only. External SMS, Telegram,
email and push routes require approved preferences, locale fallback and a
configured provider. Providers resolve destinations outside the notification
record. Delivery history records started calls and their outcomes. Unknown
results are looked up using a stable delivery key. A provider may return
`not_found` only for conclusive absence, with idempotent send support.
An inconsistent response remains unresolved for another lookup.

Financial reports are read-only, repeatable-read snapshots of one parent
order or seller ledger. They show captured, allocated, refunded and fiscal
amounts, ledger buckets and payout totals, with arithmetic differences.
Seller reports also show pending, blocked, available and debt amounts
using current settlement holds. Reports do not change balances. The raw
ledger debt bucket is signed.

Migration `1796450000000` adds notification and delivery history tables.
Rollback refuses to discard notification history. Earlier business events
need a separately reviewed backfill if notifications are required for them.
Provider selection, preference and retention policy, scheduled reporting,
operational review and public interfaces remain rollout work. No live
messages, production migrations or deployments were performed.
