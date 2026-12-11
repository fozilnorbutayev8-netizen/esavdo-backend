# PII ADR Approval Matrix

**Document status:** Proposed

**Purpose:** Track review and formal approval of the five PII-related Architecture Decision Records (ADRs).

## 1. Approval rules

1. All five PII ADRs are currently `Proposed / Pending Approval`.
2. No option or decision is considered Accepted until the required approvers have explicitly approved it.
3. Each approval must record the approver's name, role, decision and date.
4. A reviewer provides technical or domain review but does not automatically become the decision owner for another domain.
5. DBA/Platform approval is limited to technical feasibility. It does not authorize retention periods, legal policy or privacy policy.
6. An ADR must not be marked `Accepted` while required approvals remain pending.
7. Any material change after approval requires review of the affected ADR and related documents.

## 2. Approval matrix

| ADR | Domain | Required approvers | Status |
|---|---|---|---|
| ADR-PII-01 — Address Snapshot Encryption and Key Management | Encryption, key management, address protection | Security, Legal, Privacy, DBA/Platform | Pending |
| ADR-PII-02 — Quote and ParentOrder Retention | Retention, accepted evidence, historical relationships | Legal, Privacy, Finance/Accounting, Product/Operations, DBA/Platform | Pending |
| ADR-PII-03 — Account Deletion, Erasure and Anonymization | Account deletion, lawful erasure, privacy and active-case handling | Legal, Privacy, Finance/Accounting, Security, Support/Operations, Audit-Control Owner, DBA/Platform | Pending |
| ADR-PII-04 — Financial, Fiscal and Audit Retention | Financial history, fiscal records, audit retention | Legal/Tax, Finance/Accounting, Audit/Compliance, Fiscal Operator/Tax Specialist, DBA/Platform | Pending |
| ADR-PII-05 — Snapshot Immutability and Lawful Erasure | Snapshot integrity, immutability, erasure exceptions | Legal, Privacy, Security, Finance/Accounting, Audit-Control Owner, Backend Architect, DBA/Platform | Pending |

## 3. Approval responsibility

| Role | Responsibility |
|---|---|
| Legal / Legal-Tax | Applicable legal requirements, retention obligations, legal holds, lawful deletion and fiscal/legal model |
| Privacy / Data Protection | PII processing, minimization, anonymization and erasure requirements |
| Security | Encryption, key management, access control, replica/backup security and security controls |
| Finance / Accounting | Financial records, refunds, reconciliation and accounting requirements |
| Audit-Control Owner / Audit-Compliance | Audit evidence, audit history, audit payload minimization and compliance requirements |
| DBA / Platform | Technical feasibility of FK constraints, `RESTRICT` behavior, triggers, backups, replicas and restore procedures; no authority to select retention periods or legal/privacy policy |
| Product / Operations / Support | Quote lifecycle, operational cleanup boundaries, support needs and active-case handling |
| Backend Architect | Architecture consistency, data model and implementation-plan compatibility |
| Fiscal Operator / Tax Specialist | Fiscal receipt and fiscal integration requirements, where relevant to ADR-PII-04 |

## 4. Approval register

Record one entry for each required approval. Use `Pending` until the named approver records a decision.

| ADR | Approver role | Approver name | Decision | Date | Notes |
|---|---|---|---|---|---|
| ADR-PII-01 | Security | TBD | Pending | TBD | |
| ADR-PII-01 | Legal | TBD | Pending | TBD | |
| ADR-PII-01 | Privacy | TBD | Pending | TBD | |
| ADR-PII-01 | DBA/Platform | TBD | Pending | TBD | Technical feasibility only |
| ADR-PII-02 | Legal | TBD | Pending | TBD | |
| ADR-PII-02 | Privacy | TBD | Pending | TBD | |
| ADR-PII-02 | Finance/Accounting | TBD | Pending | TBD | |
| ADR-PII-02 | Product/Operations | TBD | Pending | TBD | |
| ADR-PII-02 | DBA/Platform | TBD | Pending | TBD | Technical feasibility only |
| ADR-PII-03 | Legal | TBD | Pending | TBD | |
| ADR-PII-03 | Privacy | TBD | Pending | TBD | |
| ADR-PII-03 | Finance/Accounting | TBD | Pending | TBD | |
| ADR-PII-03 | Security | TBD | Pending | TBD | |
| ADR-PII-03 | Support/Operations | TBD | Pending | TBD | |
| ADR-PII-03 | Audit-Control Owner | TBD | Pending | TBD | |
| ADR-PII-03 | DBA/Platform | TBD | Pending | TBD | Technical backup/replica/restore feasibility only |
| ADR-PII-04 | Legal/Tax | TBD | Pending | TBD | |
| ADR-PII-04 | Finance/Accounting | TBD | Pending | TBD | |
| ADR-PII-04 | Audit/Compliance | TBD | Pending | TBD | |
| ADR-PII-04 | Fiscal Operator/Tax Specialist | TBD | Pending | TBD | |
| ADR-PII-04 | DBA/Platform | TBD | Pending | TBD | Technical feasibility only |
| ADR-PII-05 | Legal | TBD | Pending | TBD | |
| ADR-PII-05 | Privacy | TBD | Pending | TBD | |
| ADR-PII-05 | Security | TBD | Pending | TBD | |
| ADR-PII-05 | Finance/Accounting | TBD | Pending | TBD | |
| ADR-PII-05 | Audit-Control Owner | TBD | Pending | TBD | |
| ADR-PII-05 | Backend Architect | TBD | Pending | TBD | Architecture and plan compatibility |
| ADR-PII-05 | DBA/Platform | TBD | Pending | TBD | Technical trigger/database-role feasibility only |

## 5. Decision values

Use only these values in the approval register:

- `Pending` — no formal decision has been recorded.
- `Approved` — the responsible approver explicitly approved the ADR within their authority.
- `Rejected` — the approver rejected it; record the reason.
- `Changes Requested` — changes are required before approval.

An approval from one domain does not replace another domain's required approval. `Approved` in the register records an approver's domain decision only; the ADR remains `Proposed / Pending Approval` until every required approval is recorded and the ADR status is formally updated through its approval process.

## 6. Cross-cutting approval conditions

The following conditions remain mandatory:

- Accepted ParentOrder-linked Quote, Consent and associated evidence must retain the minimum required by ADR-PII-02.
- Historical foreign-key `ON DELETE RESTRICT` requirements must not be bypassed without an approved specification/plan change.
- Erasure options must not silently remove required financial or consent evidence.
- PII must not be copied into immutable audit `old/new` payloads.
- Backup, replica, restore and cryptographic-key lifecycle decisions require their designated reviews.
- DBA/Platform review does not determine legal retention or privacy policy.
- ADR-PII-05 Option C cannot replace the current address snapshot model without a separately approved specification and/or implementation-plan change.
- No retention period, legal basis, encryption model or erasure mechanism is selected by this matrix.

## 7. Implementation gate

Approval of these ADRs is necessary for the relevant PII policy decisions, but it does not by itself authorize checkout implementation or production activation.

Before checkout/reservation activation:

1. Required PII ADR approvals must be recorded.
2. Relevant decisions must be reflected in the implementation design.
3. All stock writers must comply with the reservation-aware inventory invariant.
4. Required PostgreSQL integration and concurrency tests must pass.
5. Deployment and production activation require separate authorization.

## 8. Current overall status

**Overall status:** Pending Approval

**ADR audit verdict:** READY FOR APPROVAL

**ADR acceptance:** None

**Implementation authorization:** Not granted by this document.

**Last updated:** TBD
