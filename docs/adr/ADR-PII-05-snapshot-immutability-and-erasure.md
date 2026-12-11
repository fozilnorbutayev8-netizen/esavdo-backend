# ADR-PII-05: Snapshot Immutability and Lawful Erasure

- **Status:** Proposed / Pending Approval
- **Decision:** None. No option is accepted.
- **Approvers:** Legal/Privacy (erasure and retention exceptions); Security (privileged access, cryptographic erasure and audit); DBA/Platform (trigger and database-role design); Finance/Accounting (financial snapshot integrity).
- **Related ADRs:** [ADR-PII-01](ADR-PII-01-address-snapshot-encryption-and-key-management.md), [ADR-PII-02](ADR-PII-02-quote-and-order-retention.md), [ADR-PII-03](ADR-PII-03-account-deletion-and-erasure.md).
- **Related requirements:** `ORDER_CHECKOUT_SPEC.md` §§24–25, 27, 30; `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` §§2.2–2.6, 4, 5.

## Context and business requirement

The implementation plan proposes PostgreSQL triggers that reject updates to immutable snapshots. The intended table coverage is explicit: `checkout_quotes`, quote items, shipments, shipment allocations, consents, consent items, ParentOrder, SellerOrder and OrderItem. Protected snapshot columns include accepted identity/content, address/route/tariff/pricing/consent and financial/product facts as applicable to each table. Lifecycle state, counters, projection/version fields and timestamps may change only when the specific column is separately designated as mutable by the approved lifecycle contract; the general category of “timestamp” does not make a column mutable. In particular, `checkout_quotes.expires_at` and `parent_orders.payment_expires_at` are immutable snapshot/deadline timestamps. Other creation, acceptance, payment or transition timestamps are mutable only where explicitly designated for that lifecycle. Trigger bodies should compare same-row values only, avoid cross-table locks, and preserve this distinction. The specification also requires immutable audit/history and leaves address erasure/privacy policy TBD. A permitted erasure mechanism must not silently rewrite financial or consent facts, bypass authorization, or make an unreviewed trigger exception.

## Options under consideration

### Option A — Strict row immutability; handle erasure through approved cryptographic erasure

- **Security:** Normal SQL cannot rewrite the snapshot; erasure depends on an approved encryption/key model and complete destruction of relevant key material/copies.
- **Integrity:** Ciphertext and financial facts remain unchanged. This is compatible with same-row immutability but only provides erasure if plaintext copies are also controlled.
- **Operations:** Requires per-scope key design, key inventory, destruction evidence, backup/recovery behavior and ADR-PII-01 approval.

### Option B — Strict ordinary trigger plus narrowly authorized anonymization operation

- **Security:** Ordinary app roles remain unable to alter snapshots; a separately permissioned operation could redact only approved PII fields and emit audit evidence. Any privileged bypass is a high-value attack surface. Redaction must not shorten the ADR-PII-02 retention minimum or remove required evidence from a ParentOrder-linked accepted `CheckoutQuote`, `Consent`, Quote Items, Shipment snapshots, Shipment Allocations or Consent Items.
- **Integrity:** Requires an explicit list of mutable-for-erasure fields and immutable financial/consent fields. Trigger logic must distinguish approved operation without relying on spoofable client-set session state. Any exception affecting the required contents of ParentOrder-linked accepted evidence is possible only through a separately approved change to `ORDER_CHECKOUT_SPEC.md` and/or `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md`, as required by ADR-PII-02.
- **Operations:** Requires controlled ownership/SECURITY DEFINER design or equivalent, authorization, audit, idempotency, failure recovery and real PostgreSQL tests.

### Option C — Keep identifying data outside immutable financial snapshots

- **Security:** PII can follow a separate lifecycle while order/financial facts remain immutable; separate references can still identify a person and require access control.
- **Integrity:** Changes the proposed address snapshot model and needs a durable reference/version contract proving which address the buyer accepted at quote/order time. It must not shorten the ADR-PII-02 retention minimum or remove required evidence from a ParentOrder-linked accepted `CheckoutQuote`, `Consent`, Quote Items, Shipment snapshots, Shipment Allocations or Consent Items.
- **Operations:** Requires separate storage, retention, access/deletion controls and handling when the referenced address record is changed or removed.

Implementation of this option is conditional on a separately approved change to `ORDER_CHECKOUT_SPEC.md` and/or `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md`. Until that change is approved, the current address snapshot model remains in force; this ADR does not authorize replacing it or select a storage/erasure mechanism.

### Option D — Retain PII under an approved exception and prohibit in-place change

- **Security:** Avoids a mutation bypass but retains the protected data; access restrictions and monitoring remain essential.
- **Integrity:** Preserves exact historical facts and simple trigger behavior.
- **Operations:** Requires Legal/Privacy to define when retention is allowed, a hold/exception workflow, access review and a later disposition process.

## Open decisions

1. Which immutable fields are financial/consent facts and which, if any, are PII eligible for redaction?
2. Which erasure mechanism is approved, and how does it depend on ADR-PII-01 encryption/key choices?
3. May a trigger permit a dedicated anonymization operation, or must the trigger reject every row update and rely on key erasure/separate storage?
4. How is authorization for any exceptional operation established and audited without allowing ordinary application code to spoof it? No trigger bypass or privileged mechanism is selected here.
5. What happens to FK references, hashes, signatures and reconciliation when PII is erased or transformed?
6. How do replica propagation, backup expiry/isolation, crypto-key backup/escrow and post-restore enforcement prevent erased PII from being reintroduced? No mechanism is selected here.
7. Which retention/legal hold rules from ADR-PII-02, ADR-PII-03 and ADR-PII-04 prohibit or defer erasure?

## Approval required

Legal/Privacy must approve the erasure/retention model. Security must approve privileged operation and key controls. DBA/Platform must review PostgreSQL trigger, owner and role behavior. Finance/Accounting must confirm that financial facts and correction trails remain intact. No trigger exception or bypass is approved by this draft.

## Constraints pending approval

- Do not create snapshot immutability triggers for quote/consent or ParentOrder address data.
- Do not create trigger bypasses, privileged anonymization procedures, key-destruction workflows or PII redaction jobs.
- Do not copy address/phone or other PII into immutable audit-event old/new payloads. Allowlist/reference/hash representation and audit-copy retention/erasure remain subject to Legal/Privacy, Security and audit-control-owner approval.
- Do not treat backup/replica erasure as complete until propagation, backup expiry/isolation, crypto-key backup/escrow and restore enforcement are decided; no mechanism is chosen here.
- Do not weaken existing checkout-spec requirements for immutable financial snapshots, append-only audit or restrictive historical references.
- Keep address-snapshot schema and linked order/quote migrations blocked pending ADR-PII-01 through ADR-PII-04 approvals.

## Relationships

ADR-PII-05 is coupled to [ADR-PII-01](ADR-PII-01-address-snapshot-encryption-and-key-management.md), which defines whether crypto-erasure is technically possible; to [ADR-PII-02](ADR-PII-02-quote-and-order-retention.md) and [ADR-PII-04](ADR-PII-04-financial-fiscal-and-audit-retention.md), which define when evidence may be removed; and to [ADR-PII-03](ADR-PII-03-account-deletion-and-erasure.md), which defines the account-level erasure operation.
