# Business rollout readiness

M1–M10 provide foundations. Production rollout remains pending the decisions below.
No provider, commission rate, fiscal tax rate, or external notification channel is
assumed by this checklist. Record the decision owner, approval date, policy
version, and evidence for each item before enabling the affected feature.

| Area | Owner to assign | Decision and acceptance evidence |
| --- | --- | --- |
| Payments | Product and finance | Select a provider and sandbox. Confirm supported currency, capture and refund limits, settlement timing, and handling of uncertain outcomes. Demonstrate successful, failed, late, and repeated events in the sandbox. |
| Commission and promotions | Finance and product | Approve the commission base, rate limits, delivery treatment, discount funding and rounding. Supply expected integer UZS allocations for multi-seller orders and partial refunds. |
| Returns and delivery | Operations and product | Approve category return rules, mixed-fault delivery costs, service zones, routing provider and quote limits. Supply examples for rejected shipments and partial returns. |
| Seller payouts | Finance and compliance | Approve eligibility, KYC process, payout limits, fees, destination selection and settlement interval. The existing three-day verified-delivery rule is recorded in the specification. Exercise holds, debt offsets and uncertain transfers in a sandbox. |
| Fiscal documents | Legal and finance | Confirm whether one parent receipt with seller allocations is acceptable. Approve fields, tax treatment, late payments and correction sequencing. Supply expected receipt and partial-correction examples. |
| Notifications and reporting | Product and operations | Approve channels, preferences, language fallback, retention and reporting cadence. Validate templates and replay behavior using test recipients. Decide whether historical notifications are needed. |
| Historical data | Finance and operations | Decide the scope of ledger and fiscal backfill. Inventory eligible records and reconcile totals against source orders before any backfill is approved. |

## Rollout sequence

1. Record approved policies and provider contracts. Keep unconfigured features disabled.
2. Implement the approved adapters and policies with the supplied examples as tests.
3. Rehearse migrations and end-to-end flows against an isolated database and provider sandbox. Check financial totals and document discrepancies.
4. Review the backfill scope and reconciliation results separately. Preserve financial and fiscal history when planning recovery.
5. Obtain an explicit production rollout decision, including ownership of monitoring and manual reconciliation. Follow `docs/production-migrations.md` for migration preparation.

The checklist records outstanding decisions. Completing it does not itself run a
production migration, send a message, transfer funds, or deploy the application.
