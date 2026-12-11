# ADR-PII-02: Quote and ParentOrder Retention

- **Status:** Proposed / Pending Approval
- **Decision:** None. No option is accepted and no duration is specified.
- **Approvers:** Legal/Privacy (retention and erasure requirements); Finance/Accounting (financial-history needs); Product/Operations (quote lifecycle and support needs); DBA/Platform (FK, delete/RESTRICT, and backup-lifecycle feasibility only; this role does not choose retention periods or legal policy).
- **Related ADRs:** [ADR-PII-03](ADR-PII-03-account-deletion-and-erasure.md), [ADR-PII-04](ADR-PII-04-financial-fiscal-and-audit-retention.md).
- **Related requirements:** `ORDER_CHECKOUT_SPEC.md` §§6, 24–25, 27, 30; `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` §§2.2–2.3, 5, 9.

## Context and business requirement

Quotes are read-only, expire, and do not themselves create an order or stock hold. Accepted quote and consent evidence must remain explainable against the resulting ParentOrder and its financial history. The implementation plan says quote/consent rows are retained at least as long as linked order/financial history and uses restrictive historical references, but it sets no duration or starting event. ParentOrder financial/history data is not hard-deleted. The specification leaves address PII retention and legal erasure open. This ADR must reconcile those requirements without inventing a retention period.

## Options under consideration

### Option A — Separate lifecycle for unaccepted/expired, unlinked quotes only

- **Security:** Allows only unaccepted/expired Quote data that is not linked to a ParentOrder to have a distinct lifecycle, potentially limiting unnecessary PII retention.
- **Integrity:** Does not permit shortening or deleting the accepted checkout evidence linked to a ParentOrder. Historical FK `RESTRICT` remains in force. Cleanup must not affect any ParentOrder-linked row.
- **Operations:** Requires separate lifecycle states/jobs, monitoring, legal-hold handling and tests for references at each stage.

### Option B — Couple accepted quote/consent retention to the linked ParentOrder

- **Security:** Keeps accepted evidence together but can retain quote/address data for the full ParentOrder lifecycle.
- **Integrity:** Simplifies historical reconstruction and restrictive FK behavior; avoids deleting evidence still referenced by an order.
- **Operations:** Simpler reference management, but the policy must distinguish unaccepted quotes and address PII from financial facts if their approved periods differ.

### Required minimum for every option

For a ParentOrder-linked checkout, the accepted `CheckoutQuote`, `Consent`, Quote Items, Shipment snapshots, Shipment Allocations and Consent Items—including their approved immutable contents—must be retained for at least as long as the linked order/financial history. Historical foreign keys remain `ON DELETE RESTRICT`; this minimum must not be bypassed by cleanup, anonymization or a shorter quote lifecycle. Any change to this requirement needs a separately approved change to `ORDER_CHECKOUT_SPEC.md` and/or `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` before implementation.

### Option C — ParentOrder holds a separate retained snapshot/reference

- **Security:** A separate ParentOrder copy/reference may change where order-required facts are stored, but does not permit reducing the retention of linked accepted evidence. Duplicate PII may increase exposure if both copies exist.
- **Integrity:** The ParentOrder copy/reference must remain tied to the accepted consent and preserve the existing historical relationships. Linked accepted `CheckoutQuote`, `Consent`, Quote Items, Shipment snapshots, Shipment Allocations and Consent Items remain subject to the required retention minimum and historical FK `ON DELETE RESTRICT`.
- **Operations:** Adds duplication, reconciliation and separate retention/erasure handling. Neither the separate copy nor reference authorizes deleting or shortening retention of any linked accepted evidence. An exception is possible only through a separately approved change to `ORDER_CHECKOUT_SPEC.md` and/or `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` before implementation.

## Open decisions

1. What lifecycle event starts the retention clock for unaccepted, expired, accepted quote/consent and ParentOrder data?
2. What retention period applies separately to quote/consent evidence and ParentOrder/address data? No duration is proposed here.
3. Which lifecycle event starts the retention clock for unaccepted/expired unlinked Quote data? This does not change the required minimum above for ParentOrder-linked accepted evidence.
4. Is ParentOrder address data a separate copy, a reference to quote data, or another approved representation, consistent with the required linked-evidence retention?
5. How do legal holds, open disputes, returns, refunds, fiscal correction and audit needs pause or extend deletion?
6. What FK/delete and backup lifecycle behavior applies to each lifecycle while preserving historical `RESTRICT` references and the required linked-evidence retention?

## Approval required

Legal/Privacy must approve the retention and erasure rules. Finance/Accounting must identify financial-history requirements and any applicable holds. Product/Operations must confirm quote lifecycle events and support requirements. DBA/Platform must validate FK/delete/RESTRICT and backup-lifecycle feasibility, but does not choose retention periods or legal policy. No legal basis or duration is asserted by this draft.

## Constraints pending approval

- Do not create quote or ParentOrder address-snapshot tables or retention-linked FKs.
- Do not add a purge, expiry cleanup, anonymization or deletion job for these records.
- Do not purge or shorten retention for any ParentOrder-linked accepted Quote, Consent, Quote Item, Shipment snapshot, Shipment Allocation or Consent Item.
- Preserve historical FK `RESTRICT`; do not weaken historical-reference requirements in the checkout specification or implementation plan. Changing this minimum requires a separately approved spec/plan change.
- Quote expiry used by a future quote flow remains TBD; this ADR does not assign a TTL.

## Relationships

ADR-PII-02 is coupled to [ADR-PII-04](ADR-PII-04-financial-fiscal-and-audit-retention.md), which must identify any financial/fiscal/audit minimum lifecycle constraints, and to [ADR-PII-03](ADR-PII-03-account-deletion-and-erasure.md), which defines account deletion behavior within those lifecycles.
