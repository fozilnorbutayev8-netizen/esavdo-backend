# M11 payment sandbox preparation

The provider is not yet selected. No live payment connection is enabled.
The existing worker accepts a provider adapter with initiation and lookup operations.
The unit tests use a local fixture and make no external calls.

## Provider selection

Record the selected provider, sandbox availability, supported currency, amount
limits, payment and refund lifecycle, settlement timing, and the provider's
documented behavior for repeated requests and uncertain outcomes. Obtain the
provider's current integration documentation and sandbox access through the
approved account owner. Keep credentials out of source files and this document.

## Sandbox acceptance cases

| Case | Expected business outcome |
| --- | --- |
| Successful payment before expiry | One paid order with the original amount and allocation. |
| Declined payment | No paid order or seller earnings. |
| Pending payment | Order stays in processing until a final outcome is recorded. |
| Provider timeout or unavailable lookup | Outcome remains unresolved for reconciliation. |
| Repeated processing | No duplicate paid order or ledger credit. |
| Success after order expiry | Order stays expired and follows the late-payment refund flow. |
| Partial seller refund | Refund is bounded by the recorded allocation and reflected in the ledger. |

Use an isolated database and provider sandbox. Record the observed outcome and
references for each case before considering a production rollout. Commission,
refund and fiscal policy decisions remain separate rollout prerequisites.
