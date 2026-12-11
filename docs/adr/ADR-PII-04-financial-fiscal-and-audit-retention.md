# ADR-PII-04: Financial, Fiscal and Audit Retention

- **Status:** Proposed / Pending Approval
- **Decision:** None. No option is accepted and no retention period or legal basis is specified.
- **Approvers:** Legal/Tax (legal retention and fiscal model); Finance/Accounting (financial records and reconciliation); selected fiscal operator (receipt, correction and verification contracts); audit-control owner (audit evidence and access); DBA/Platform (FK, `RESTRICT`, and backup-lifecycle feasibility only; this role does not choose retention periods or legal policy).
- **Related ADRs:** [ADR-PII-02](ADR-PII-02-quote-and-order-retention.md), [ADR-PII-03](ADR-PII-03-account-deletion-and-erasure.md).
- **Related requirements:** `ORDER_CHECKOUT_SPEC.md` §§13, 24–25, 27, 30; `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` §§2.3–2.6, 4–5, 9.

## Context and business requirement

The checkout specification requires order and money snapshots to remain independent of mutable catalog data, audit events to be immutable, and fiscal issuance/correction to use a verifiable history. It also requires external/legal validation of a single ParentOrder receipt with seller-specific fiscal data and leaves tax/fiscal law and correction handling unresolved. The plan says order/financial history is not hard-deleted and quote/consent history follows linked financial history, but no specific retention periods or legal basis are approved.

## Options under consideration

### Option A — Approved retention matrix by record class

- **Security:** Limits each record class to its approved lifecycle and supports explicit holds; incorrect classification can retain PII too long or remove required evidence.
- **Integrity:** Separates order, payment, refund, fiscal, audit and consent evidence while preserving required links.
- **Operations:** Requires an owner, scheduled enforcement, exception handling, evidence of deletion/hold, and tests for each class.

### Option B — Separate financial facts from identifying data

- **Security:** Allows approved financial totals and references to remain while address/contact PII follows a separate policy; linkage fields still need re-identification review.
- **Integrity:** Requires a stable, auditable reconciliation key and a clear rule for what constitutes the authoritative fiscal/order evidence.
- **Operations:** Adds data classification and access controls across separate stores/tables and requires reconciliation monitoring.

### Option C — Defer fiscal schema/production use pending legal and operator validation

- **Security:** Avoids collecting or retaining unapproved fiscal payloads and personal data.
- **Integrity:** Keeps fiscal facts out of production until the receipt/allocation/correction model is confirmed; no fiscal receipt can be treated as implemented.
- **Operations:** Blocks fiscal rollout and requires a later reviewed schema and migration once approvals and test contracts exist.

## Open decisions

1. Which record classes and fields are financial, fiscal, consent, audit or PII records for retention purposes?
2. What exact duration, trigger event, hold and deletion procedure applies to each class? No period is proposed here.
3. What receipt and seller-allocation model does the selected fiscal operator support, and what legal validation is required?
4. Which fields must be retained for correction/refund/reconciliation, and which may be removed or anonymized under ADR-PII-03?
5. What audit evidence of access, correction, retention hold and erasure must remain, and who may access it? Address/phone and other PII must not be copied into immutable audit-event old/new payloads. Is an allowlist, reference or hash appropriate, and how does approved retention/erasure policy apply to audit copies?
6. How do approved retention rules interact with FK `RESTRICT`, immutable snapshots and backup/replica lifecycle, including restore enforcement so erased data is not reintroduced? Which technical behaviors require DBA/Platform validation?

## Approval required

Legal/Tax must approve applicable requirements and the receipt model. Finance/Accounting must approve financial record classes and reconciliation needs. The fiscal operator must confirm technical receipt/correction capabilities. The audit-control owner must approve evidence, access controls, audit payload minimization and how retention/erasure applies to audit copies. DBA/Platform must validate FK, `RESTRICT`, backup/replica and restore feasibility, but does not choose retention periods or legal policy. This ADR does not interpret law or set a retention period.

## Constraints pending approval

- Do not define tax behavior, fiscal schema, fiscal retention, correction sequence or legal basis by assumption.
- Do not enable fiscal production behavior or collect fiscal payloads for checkout orders.
- Preserve the specification’s immutable audit and no-destructive-history requirements.
- Do not put address, phone or other PII into immutable audit-event old/new payloads. The representation (allowlist, reference or hash) and retention/erasure treatment of audit copies remain open for Legal/Privacy, Security and audit-control-owner approval.
- Do not treat financial/fiscal/audit erasure or retention as complete until backup/replica and restore behavior is approved; DBA/Platform review is technical only and does not set legal policy.
- Keep checkout and reservation disabled; this ADR grants no feature authorization.

## Relationships

ADR-PII-04 is coupled to [ADR-PII-02](ADR-PII-02-quote-and-order-retention.md), which needs financial retention inputs before it can set separate quote/order lifecycles, and [ADR-PII-03](ADR-PII-03-account-deletion-and-erasure.md), which must respect approved financial/fiscal holds and records.
