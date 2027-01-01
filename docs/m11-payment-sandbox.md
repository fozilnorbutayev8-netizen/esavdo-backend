# M11 payment sandbox preparation

Click, Payme and Uzum Bank are in the planned scope. No live payment connection
is enabled, and no provider adapter is implemented yet.
The existing worker accepts a provider adapter with initiation and lookup operations.
The unit tests use a local fixture and make no external calls.

## Multiple providers

`PaymentProvidersModule.register` accepts named adapter tokens exported by
imported Nest modules. The worker selects an adapter using the provider stored
on the payment attempt. The default registration is empty. Adding an adapter
does not automatically expose it to buyers or select it at checkout.

The registry test uses three stand-in adapters. Each real integration still
needs its own business flow and sandbox validation. Provider-initiated merchant
flows may require additional lifecycle handling beyond the current worker's
initiation and lookup interface. Do not treat the stand-ins as working payment
connections.

Official documentation for integration planning

- [Click developer documentation](https://docs.click.uz/)
- [Payme payment flow](https://docs.payme.uz/uz/api/payment-flow/)
- [Uzum Bank partner documentation](https://developer.uzumbank.uz/uz/)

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
