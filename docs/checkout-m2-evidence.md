# Checkout M2 evidence

M2 creates the quote and consent tables and TypeORM metadata. It has no checkout
endpoint, order writer, routing integration, or production migration execution.

## Write contract

- Insert a quote, its items, shipments and shipment allocations in one
  transaction. The database stamps the top-level transaction ID on the quote
  and rejects later additions. Updates, deletes and truncation are rejected.
- Insert a consent and one choice per quote item in one transaction. The
  deferred constraint checks completeness at commit. A selected item must be
  available and its accepted price must equal the quote's current unit price.
- `accepted_shipment_plan` is a JSON array of
  `{"quoteShipmentId":"<uuid>","deliveryFee":"<integer UZS>"}` entries.
  Each selected item's full quantity must be allocated in the quote. The
  accepted plan must contain exactly the shipments carrying selected items,
  at their quoted fees. A different allocation or fee requires a new quote.
- The future writer must generate and verify canonical hashes, reconcile
  aggregate totals, validate expiry and routing, and obtain explicit buyer
  consent. Monetary values are decimal strings or integers represented with
  `BigInt`. TTL, provider details and tax policy remain open decisions.
- Rollback is allowed only while all six evidence tables are empty. The
  migration requires a transaction and restores its DDL timeouts on success.
