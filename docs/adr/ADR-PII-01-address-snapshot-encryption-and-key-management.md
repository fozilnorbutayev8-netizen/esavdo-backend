# ADR-PII-01: Address Snapshot Encryption and Key Management

- **Status:** Proposed / Pending Approval
- **Decision:** None. No option is accepted.
- **Approvers:** Security (encryption model, key custody, rotation, access audit and recovery); Legal/Privacy (personal-data handling requirements).
- **Related ADRs:** [ADR-PII-05](ADR-PII-05-snapshot-immutability-and-erasure.md).
- **Related requirements:** `ORDER_CHECKOUT_SPEC.md` §§6, 24, 27, 30; `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` §§2.2–2.3, 4, 9.

## Context and business requirement

The checkout specification requires a buyer-owned address snapshot or versioned reference when quoting and creating an order. The snapshot must remain associated with the exact quote/consent/order facts, be access-controlled, and never appear in logs. The implementation plan currently proposes `delivery_address_snapshot jsonb` on the quote and ParentOrder, while encryption, key management, access, retention and erasure remain TBD. This ADR does not alter those requirements or select a storage policy.

## Options under consideration

### Option A — Application-level field encryption with envelope keys

- **Security:** Ciphertext remains protected if database tables or backups are read without access to the decryption keys. Application access and key-use events can be separately controlled and audited.
- **Integrity:** Ciphertext must be bound to the correct record/context; key version and authenticated-encryption metadata must be preserved. Plaintext equality/search behavior is limited unless separately designed.
- **Operations:** Requires a key service, key rotation/revocation, access audit, backup/restore procedures, failure handling, and a decision on per-record versus shared data keys.

### Option B — Database or storage-layer encryption

- **Security:** Protects storage media and backups according to the chosen platform controls. Database/application principals that can read the row may still see plaintext.
- **Integrity:** Existing JSON/document semantics remain available to the application; field-level cryptographic integrity and selective erasure are not inherently provided.
- **Operations:** Lower application complexity, but depends on platform key management, role separation, backup handling, and operational access controls.

### Option C — Hybrid application and storage-layer encryption

- **Security:** Adds defense in depth across storage and application access paths.
- **Integrity:** Application encryption still needs record binding, key versioning and authenticated decryption behavior.
- **Operations:** Adds configuration, rotation, recovery, incident response and availability dependencies across both layers.

## Open decisions

1. Which option, if any, is approved for address snapshots?
2. Who owns and operates encryption keys, and what key service/custody model is allowed?
3. What rotation, revocation, recovery, restore and key-use audit requirements apply?
4. Which address fields, if any, must be queryable without decryption, and what controls may expose them?
5. How does the selected approach support the approved erasure/anonymization method in ADR-PII-03 and ADR-PII-05?

## Approval required

Security must approve the threat model and key-management controls. Legal/Privacy must approve that the proposed processing and access model meets applicable requirements. No technical option is accepted by this ADR draft.

## Constraints pending approval

- Do not add or populate quote or ParentOrder address-snapshot storage.
- Do not store plaintext address snapshots or choose an encryption/key policy by implementation convention.
- Do not implement key rotation, crypto-erasure or a decryption access path for these snapshots.
- Keep address data out of logs and nonessential telemetry as required by the existing specification.

## Relationships

ADR-PII-01 is coupled to [ADR-PII-05](ADR-PII-05-snapshot-immutability-and-erasure.md): the encryption/key model may determine whether erasure can occur without modifying immutable order facts. Retention and legal erasure are addressed separately by [ADR-PII-02](ADR-PII-02-quote-and-order-retention.md), [ADR-PII-03](ADR-PII-03-account-deletion-and-erasure.md), and [ADR-PII-04](ADR-PII-04-financial-fiscal-and-audit-retention.md).
