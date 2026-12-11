# ADR-PII-03: Account Deletion, Erasure and Anonymization

- **Status:** Proposed / Pending Approval
- **Decision:** None. No option is accepted.
- **Approvers:** Legal/Privacy (erasure and retention duties); Finance/Accounting (financial record integrity); Security (identity separation, access and key controls); Support/Operations (active case handling).
- **Related ADRs:** [ADR-PII-02](ADR-PII-02-quote-and-order-retention.md), [ADR-PII-04](ADR-PII-04-financial-fiscal-and-audit-retention.md), [ADR-PII-05](ADR-PII-05-snapshot-immutability-and-erasure.md).
- **Related requirements:** `ORDER_CHECKOUT_SPEC.md` §§24–25, 27, 30; `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` §§2.2–2.6, 4–5, 9.

## Context and business requirement

Buyer account deletion may intersect with quotes, accepted consent, ParentOrders, payment/refund history, disputes, returns, fiscal records and audit events. The specification requires buyer-scoped access, PII minimization and no PII in logs. The plan requires historical order/financial records to remain protected and flags actor deletion/anonymization and address erasure as TBD. A policy is needed that treats account status and historical financial evidence consistently without asserting a legal basis.

## Options under consideration

### Option A — Selective anonymization/redaction of PII fields

- **Security:** Removes or transforms selected identifying fields while retaining non-PII order facts; residual re-identification risk must be evaluated. Redaction must not shorten the ADR-PII-02 retention minimum or remove required evidence from a ParentOrder-linked accepted `CheckoutQuote`, `Consent`, Quote Items, Shipment snapshots, Shipment Allocations or Consent Items.
- **Integrity:** Requires exact field-level rules so financial totals, accepted consent/pricing/shipment evidence and audit relationships remain coherent. It may require a narrowly controlled exception to ordinary snapshot immutability, but it must not alter or remove the required contents of ParentOrder-linked accepted evidence. An exception affecting that evidence is possible only through a separately approved change to `ORDER_CHECKOUT_SPEC.md` and/or `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md`, as required by ADR-PII-02.
- **Operations:** Requires an authenticated, audited workflow, authorization, retry/idempotency, legal-hold checks and verification that replicas/backups follow policy.

### Option B — Pseudonymize buyer/actor identifiers

- **Security:** Reduces direct identity exposure in ordinary records; a mapping or stable pseudonym may still permit re-identification and therefore needs strict access controls.
- **Integrity:** Preserves stable joins and historical aggregation; mapping deletion can affect support, reconciliation and audit interpretation.
- **Operations:** Requires mapping lifecycle and key/access governance, including treatment of exports and downstream systems.

### Option C — Crypto-erasure of separately encrypted PII

- **Security:** May make retained ciphertext unavailable when the relevant key is irreversibly destroyed; effectiveness depends on key granularity, copies, backups and recovery material. It must not shorten the ADR-PII-02 retention minimum or make required evidence unavailable for a ParentOrder-linked accepted `CheckoutQuote`, `Consent`, Quote Items, Shipment snapshots, Shipment Allocations or Consent Items.
- **Integrity:** Leaves immutable ciphertext and non-PII facts in place; cannot be assumed to erase plaintext copies or external provider records. Any effect on the required contents or availability of ParentOrder-linked accepted evidence is prohibited unless a separately approved change to `ORDER_CHECKOUT_SPEC.md` and/or `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` is made under ADR-PII-02.
- **Operations:** Requires ADR-PII-01’s approved encryption architecture, rigorous key inventory, controlled destruction evidence and recovery constraints.

### Option D — Delete records where permitted

- **Security:** Removes the selected data from the live system, subject to replica, backup, log and external-copy lifecycle. Deletion must not shorten the ADR-PII-02 retention minimum or remove required evidence from a ParentOrder-linked accepted `CheckoutQuote`, `Consent`, Quote Items, Shipment snapshots, Shipment Allocations or Consent Items.
- **Integrity:** May conflict with restrictive FKs, historical order evidence, financial reconciliation and append-only audit requirements. Deleting or otherwise affecting required ParentOrder-linked accepted evidence is prohibited unless a separately approved change to `ORDER_CHECKOUT_SPEC.md` and/or `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` is made under ADR-PII-02.
- **Operations:** Requires dependency-aware deletion, proof of side-effect handling and an approved restoration/backup policy.

## Open decisions

1. What account deletion means for active orders, pending payments/refunds, open disputes/returns and fiscal correction cases?
2. Which buyer address/contact fields, account identifiers and actor identifiers are erased, anonymized, pseudonymized or retained?
3. Whether erasure is immediate or deferred by an approved hold/retention rule, and which authority approves exceptions?
4. Which systems and copies are in scope: primary DB, replicas, backups, logs, analytics, exports and third-party providers? How is replica propagation verified?
5. How are backup expiry or isolation, crypto-key backups/escrow, and restore enforcement handled so that restoring a pre-erasure backup cannot reintroduce erased data? No mechanism is selected here.
6. What audit evidence may remain after erasure, and how is it prevented from identifying the person? Address/phone and other PII must not be copied into immutable audit-event old/new payloads; whether audit records use an approved allowlist, reference or hash remains open.
7. Which option or combination is approved, and how does it interact with ADR-PII-02, ADR-PII-04 and ADR-PII-05?

## Approval required

Legal/Privacy must define the applicable erasure/retention handling and exceptions, including whether audit copies fall under the same rules. Finance/Accounting must validate preservation of financial records. Security must approve pseudonym/key/access controls and replica/backup/restore implications. Support/Operations must define safe handling of active cases. The audit-control owner must approve audit payload handling. This ADR does not state a legal right, exemption or deadline.

## Constraints pending approval

- Do not implement a new checkout-data erasure, anonymization, pseudonymization or crypto-erasure path.
- Do not hard-delete or rewrite existing order/financial history as an assumed account-deletion behavior.
- Do not weaken FK `RESTRICT`, audit immutability or snapshot requirements to make deletion easier.
- Do not put address, phone or other PII into immutable audit-event old/new payloads. The audit representation (allowlist, reference or hash) and the application of retention/erasure policy to audit copies require Legal/Privacy, Security and audit-control-owner approval.
- Do not treat erasure as complete until the approved policy addresses replica propagation, backup expiry/isolation, crypto-key backup/escrow and enforcement after restore; no implementation mechanism is selected by this ADR.
- Checkout/quote data creation remains disabled until the associated lifecycle policy and schema are approved.

## Relationships

ADR-PII-03 depends on [ADR-PII-02](ADR-PII-02-quote-and-order-retention.md) for quote/order lifecycle rules, [ADR-PII-04](ADR-PII-04-financial-fiscal-and-audit-retention.md) for financial/fiscal/audit preservation requirements, and [ADR-PII-05](ADR-PII-05-snapshot-immutability-and-erasure.md) for the database mechanism that reconciles erasure with immutable snapshots.
