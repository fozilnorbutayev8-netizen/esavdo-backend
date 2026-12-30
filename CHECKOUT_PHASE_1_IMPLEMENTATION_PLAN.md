# Checkout Phase 1 — Database Foundation Implementation Plan

**Repository:** `C:\Projects\esavdo\backend`
**Status:** implementation plan only; no source, migration, database, or runtime change is made by this document.
**Normative sources:** `ORDER_CHECKOUT_SPEC.md`, `ORDER_CHECKOUT_SPEC_REVIEW.md`, `ORDER_CHECKOUT_SPEC_FINAL_AUDIT.md`, `LOCK_PROTOCOL_IMPLEMENTATION_PLAN.md`, and `PROJECT_CONTEXT.md`.

## 1. Goal, scope, and repository fit

This plan lays out an additive PostgreSQL/TypeORM foundation for one buyer checkout to create one `ParentOrder`, one `SellerOrder` per seller, immutable `OrderItem` snapshots, durable quote/consent evidence, idempotency claims, and inventory reservations allocated by warehouse. It does not start Checkout or Payment implementation.

The repository is a NestJS modular monolith using TypeScript ESM, TypeORM, PostgreSQL, UUID primary keys, and an existing `src/database/migrations/` migration set. `AppModule` registers existing Users, Sellers, Products, Cart, and Inventory modules. `synchronize: false` is configured both for the application and migration data source; migrations are loaded from compiled `dist/database/migrations/*.js`, run in `migrationsTransactionMode: 'all'`, and current migration SQL uses `uuid_generate_v4()`. New source imports must use `.js` suffixes. New schema ownership should follow the existing domain boundaries: a new Orders domain for order aggregates and a Checkout/Idempotency service boundary; reservation ownership is either a dedicated `InventoryReservationsModule` or an explicitly bounded subdomain of the existing InventoryModule, to be decided before coding.

Existing Order, Payment, Reservation, Shipment, Refund, Ledger, and Outbox entities/services were not found in the reviewed source inventory. This plan therefore treats the five requested foundations as new tables. `PaymentAttempt`, promo usage, delivery shipment/tariff, fiscal, outbox, and notification tables are dependencies or later phases, not silently implied tables in this plan.

### Explicit design conventions

- UUID keys with `uuid_generate_v4()` to match current migrations; `timestamptz` UTC timestamps.
- Status values use `varchar` plus named `CHECK` allowlists, consistent with current entities/migrations. Do not introduce PostgreSQL enum types without an explicit project decision.
- UZS money is `numeric(20,0)` and handled in TypeScript as `BigInt` or validated decimal strings, never lossy JS `number` casts.
- Quantities are PostgreSQL `integer` with bounds and checks matching existing inventory conventions.
- All history-bearing order/reservation records are retained; no soft-delete flag is proposed for these transactional rows.
- Names below are proposed physical table/column names aligned to existing snake_case migration conventions. Exact names and composite target keys are confirmed in migration review before implementation.

### Confirmed business rules this schema must preserve

- One checkout creates one ParentOrder and one SellerOrder per seller; v1 is UZS and one full ParentOrder payment, with no mandatory partial payment.
- Checkout reserves stock for 15 minutes before payment; successful full payment confirms and preserves the reservation rather than expiring it at 15 minutes. Legacy stock is first migrated to the seller’s primary warehouse; there is no legacy checkout fallback. A line may be split across eligible warehouses.
- Buyer must explicitly consent to continue with selected available cart items when another line is unavailable, and explicitly consent to any changed price. Route/delivery pricing uses routing API road distance and configured tariffs; order creation is blocked if route/pricing fails. Allocation ranks feasible plans by lowest buyer delivery price, then faster ETA, then fewer warehouses/shipments; exact ETA metric and limits remain TBD. Marketplace courier partner or seller delivery follows the eligible quoted option.
- Marketplace-wide and seller-specific promo discounts are allocated and snapshotted per item. Seller commission rate/policy version is frozen at checkout.
- Seller response is due 30 minutes after successful payment. Timeout/rejection affects only that seller’s child, releases its remaining reservation, and starts its refund; other seller children continue.
- Earnings become available after buyer delivery confirmation or 3-day auto-confirm only after verified delivery. Open dispute/return blocks the relevant seller funds; failed payout returns the blocked amount to available balance.
- Category-specific return windows are snapshotted. Eligible ordinary returns follow the spec’s automatic approval rule; disputes go first to the seller and then eSavdo Support/admin review. Fiscal receipt is one ParentOrder receipt with seller-specific fiscal data, subject to legal/operator validation.
- Outbound notifications use centralized asynchronous delivery with retries/history across SMS/Telegram/email/push; Uzbek/Russian/English localization remains extensible. These are later domains and do not authorize adding their tables silently to the foundation.

## 2. Entity and table design

### 2.1 Idempotency claims

Purpose: one durable claim per authenticated buyer and idempotency key; prevents duplicate logical checkout creation and binds the key to a canonical request hash.

| Column | PostgreSQL type | Requirements / meaning |
|---|---|---|
| `id` | `uuid` | PK, generated UUID |
| `buyer_user_id` | `uuid` | NOT NULL, FK `users(id) ON DELETE RESTRICT` |
| `idempotency_key` | `varchar(255)` | NOT NULL; trimmed non-empty CHECK; client key, scoped to buyer |
| `request_hash` | `varchar(128)` | NOT NULL; server canonical hash, algorithm/version prefix recommended |
| `parent_order_id` | `uuid` | NOT NULL; deferred FK to `parent_orders(id,buyer_user_id) ON DELETE RESTRICT` |
| `state` | `varchar(16)` | NOT NULL, default `processing`; allowlist `processing`, `completed` |
| `result_version` | `integer` | NOT NULL, default `1`; version of replay response contract |
| `created_at`, `updated_at` | `timestamptz` | NOT NULL, default `now()` |
| `completed_at` | `timestamptz` | Nullable; set when the agreed completion event is persisted |

Constraints/indexes: PK `id`; `UNIQUE(buyer_user_id,idempotency_key)`; `UNIQUE(parent_order_id)`; `UNIQUE(id,buyer_user_id)` and `UNIQUE(parent_order_id,buyer_user_id)` as composite targets for the deferred ParentOrder relationship; CHECK that `length(btrim(idempotency_key)) > 0`; named CHECK for state and positive `result_version`. Key reuse is not allowed; retention follows order financial-history retention. No soft delete.

#### Claim and replay state machine

The allowed states remain exactly the spec’s `processing` and `completed`; payment success/failure is not an Idempotency state. A checkout claim is owned by `(buyer_user_id,idempotency_key)` and bound to a server-canonical request hash. Atomically insert the claim first with the preallocated ParentOrder ID; both directions of the claim/order FK are deferred so the cycle is checked at commit. `UNIQUE(buyer_user_id,idempotency_key)` is the single winner election point. A loser waits for the winner’s transaction; after conflict it opens a fresh READ COMMITTED transaction/snapshot, locks/reads only the winning claim in the Idempotency class, compares hash, and returns the existing result (`202`/in-progress for `processing`, persisted result for `completed`) or `409` for a different hash. It must not lock Cart or create order/payment/outbox rows.

Validation failures before a durable checkout commit roll back the claim and all checkout writes, allowing a corrected request with a new quote/consent to claim. A connection loss after commit replays the same claim and ParentOrder. After checkout commit, provider initiation is owned by a durable PaymentAttempt/outbox record: a definite provider result, including initiation failure, is persisted and then the checkout request claim becomes `completed`; retrying payment is a separate operation on the same ParentOrder, never a second ParentOrder for the same checkout key. Unknown provider outcome stays `processing`/reconciliation-pending until provider reconciliation proves the result; it must not cause a new logical charge. This is the technical meaning already implied by spec §22.1; any HTTP representation beyond the documented replay/error contract remains API-contract work.

All claim state transitions lock the claim row first (Idempotency class). Internal event/command idempotency also needs an Idempotency-class claim before order/inventory locks. Add `order_operation_claims` (or a reviewed equivalent) with `id uuid PK`, `operation_type varchar`, `scope_id uuid`, `operation_key varchar`, `request_hash varchar`, `state varchar CHECK(processing,completed)`, `result_reference uuid NULL`, timestamps, and `UNIQUE(operation_type,scope_id,operation_key)`. `scope_id` and `result_reference` are polymorphic identifiers without an immediate FK: an FK to a later lock class at claim insertion would itself acquire that class too early. The service validates referenced identity after obtaining locks in global order. `operation_type` and key scope are limited to identities already required by the spec (provider event, seller command, reservation transition, expiry job); exact retention is common financial-history TBD. Persisted webhook inbox/event uniqueness remains an additional defense, not a later lock-order substitute. Do not add a new business outcome state.

### 2.2 CheckoutQuote, quote allocation, and accepted consent snapshots

These durable rows close the evidence gap between a read-only quote and the immutable ParentOrder. Routing/provider calls happen before the checkout transaction; order creation consumes only an unexpired quote and its exact stored values. TTL duration and provider-specific fields remain TBD.

| Table | Minimum columns and constraints |
|---|---|
| `checkout_quotes` | `id uuid PK`; `buyer_user_id uuid NOT NULL FK users RESTRICT`; `cart_fingerprint varchar NOT NULL`; `currency char(3) CHECK UZS`; `calculation_version varchar NOT NULL`; `payload_hash varchar NOT NULL`; `delivery_address_snapshot jsonb NOT NULL`; `items_subtotal_amount`, `discount_amount`, `delivery_amount`, nullable `tax_amount`, `grand_total_amount` `numeric(20,0)`; `created_at`, `expires_at timestamptz`; `UNIQUE(id,buyer_user_id)`; lookup index `(buyer_user_id,created_at DESC)` and expiry index. Immutable after insert. |
| `checkout_quote_items` | `id uuid PK`; `quote_id`, `buyer_user_id`; `cart_item_id uuid` as captured identity (not a FK because CartItem is later deleted); `product_id`, `variant_id`, `seller_profile_id` RESTRICT identities; requested quantity; quote availability/reason snapshot; product/variant/SKU/attribute snapshots; old/current unit price; seller/marketplace discount inputs and calculated line totals; `UNIQUE(id,quote_id,seller_profile_id)`, `UNIQUE(id,quote_id)`, `UNIQUE(quote_id,cart_item_id)`; composite FKs to quote/buyer, Product `(id,seller_id)`, and ProductVariant `(id,product_id)`. |
| `checkout_quote_shipments` | `id uuid PK`; `quote_id`, `buyer_user_id`, `seller_profile_id`, `warehouse_id`; delivery mode; `road_distance_m integer`; ETA value/unit and route provider/reference/version; routing result timestamp; tariff ID/version and immutable tariff-input snapshot; exact `delivery_fee numeric(20,0)`; destination/address revision reference; `UNIQUE(id,quote_id,seller_profile_id)`, `UNIQUE(id,quote_id)`; composite FK to quote and seller-owned Warehouse. Unknown required route/pricing data prevents quote acceptance/order creation; never substitute approximate distance/fee. Provider name, ETA metric, tariff input schema, caching and TTL stay TBD. |
| `checkout_quote_shipment_items` | `quote_shipment_id`, `quote_item_id`, `quote_id`, `seller_profile_id`, integer quantity; PK/UNIQUE `(quote_shipment_id,quote_item_id)`; composite FKs `(quote_shipment_id,quote_id,seller_profile_id)` and `(quote_item_id,quote_id,seller_profile_id)` prove same quote **and seller**; `quantity > 0`; each line’s allocation sum equals accepted quantity at final revalidation. |
| `checkout_consents` | `id uuid PK`; `quote_id`, `buyer_user_id`; `quote_hash`; `consent_hash`; `accepted_at timestamptz`; `UNIQUE(id,quote_id,buyer_user_id)`; FK to quote/buyer. Hash is server-generated over exact quote payload plus selected item/quantity and accepted price facts. Immutable. |
| `checkout_consent_items` | `consent_id`, `quote_id`, `quote_item_id`, `selected boolean`, `accepted_unit_price numeric(20,0) nullable`; PK/UNIQUE `(consent_id,quote_item_id)`; composite FKs bind consent and quote item to the same quote. Every quoted cart line receives one choice row. A selected line means its entire quote-requested quantity; selected lines carry the exact accepted unit price, unselected/unavailable lines carry no accepted payable price. The current spec does not approve partial-line quantity consent; any future quantity edit is a separate TBD flow. CHECKs enforce local selected/price shape. |

Consent is explicit, not inferred from quote creation or a hash alone. The consent rows preserve all cart lines, which were selected, unavailable/unselected choices, accepted changed prices, and the exact accepted shipment/warehouse allocations and delivery fees. A quote cannot be edited in place; a changed cart, price, stock plan, routing result, or tariff produces a fresh quote and consent. ParentOrder must reference a non-null accepted quote and consent, with buyer/quote composite FKs and the accepted hashes; its totals must equal this immutable accepted plan. Exact composite FK targets: Quote `UNIQUE(id,buyer_user_id)`; QuoteItem `UNIQUE(id,quote_id,seller_profile_id)`; QuoteShipment `UNIQUE(id,quote_id,seller_profile_id)` and `(warehouse_id,seller_profile_id)` → Warehouse `(id,seller_id)`; QuoteShipmentItem `(quote_shipment_id,quote_id,seller_profile_id)` and `(quote_item_id,quote_id,seller_profile_id)` → rows from the same quote and seller; Consent `UNIQUE(id,quote_id,buyer_user_id)`; ConsentItem `(consent_id,quote_id,buyer_user_id)` → Consent and `(quote_item_id,quote_id)` → QuoteItem; ParentOrder `(accepted_quote_id,buyer_user_id)` → Quote and `(accepted_consent_id,accepted_quote_id,buyer_user_id)` → Consent. All historical FKs are RESTRICT. Retain quote/consent rows at least as long as linked order/financial history; no soft delete. Exact address PII retention/encryption remains TBD.

### 2.3 `parent_orders` — ParentOrder

Purpose: buyer-facing aggregate and the single full-payment obligation for all seller children.

| Column | PostgreSQL type | Requirements / meaning |
|---|---|---|
| `id` | `uuid` | PK, generated before idempotency claim insert |
| `public_order_number` | project-approved type (candidate `varchar`) | NOT NULL, UNIQUE; generation/format is TBD |
| `buyer_user_id` | `uuid` | NOT NULL, FK `users(id) ON DELETE RESTRICT` |
| `checkout_claim_id` | `uuid` | NOT NULL, UNIQUE; composite FK `(checkout_claim_id,buyer_user_id)` → claim `(id,buyer_user_id)` |
| `currency` | `char(3)` | NOT NULL, CHECK `UZS` for v1 |
| `order_status` | `varchar(32)` | NOT NULL; `awaiting_payment`, `cancelled`, `completed`, `partially_completed`, `partially_cancelled`, `in_progress` |
| `payment_status` | `varchar(32)` | NOT NULL; `pending`, `processing`, `paid`, `failed`, `expired`, `partially_refunded`, `refunded`, `reconciliation_required` |
| `items_subtotal_amount` | `numeric(20,0)` | NOT NULL, nonnegative; per §5 formula it represents SUM(net item lines), despite the generic subtotal name |
| `discount_amount` | `numeric(20,0)` | NOT NULL, nonnegative; total item discounts, reconciled to item allocations |
| `delivery_amount` | `numeric(20,0)` | NOT NULL, nonnegative; sum of shipment-level price snapshots; shipment detail is a later table |
| `tax_amount` | `numeric(20,0)` | Nullable until tax/legal behavior is approved; do not interpret NULL as a zero tax rate |
| `grand_total_amount` | `numeric(20,0)` | NOT NULL, nonnegative; checkout total: net item subtotal + shipment fees + approved tax; if tax treatment needed for this order is unresolved, do not persist/enable checkout |
| `accepted_quote_id` | `uuid` | NOT NULL FK to the retained quote `(id,buyer_user_id)` |
| `accepted_consent_id` | `uuid` | NOT NULL FK `(id,quote_id,buyer_user_id)` to the exact accepted buyer consent |
| `accepted_quote_hash`, `accepted_consent_hash` | `varchar(128)` | NOT NULL immutable hashes; bind quote and explicit item/price/shipment consent |
| `delivery_address_snapshot` | `jsonb` | NOT NULL minimal immutable snapshot; PII access/retention/encryption policy is TBD |
| `payment_expires_at` | `timestamptz` | NOT NULL at order creation, DB clock + 15 minutes; immutable historical deadline |
| `paid_at` | `timestamptz` | Nullable; verified successful full-payment time |
| `version` | `integer` | NOT NULL default `1`, optimistic/projection version, > 0 |
| `created_at`, `updated_at` | `timestamptz` | NOT NULL, default `now()` |

FKs: buyer, claim, quote and consent use RESTRICT; both directions of the claim/order cycle are `DEFERRABLE INITIALLY DEFERRED`. ParentOrder provides `UNIQUE(id,buyer_user_id)` for the claim’s `(parent_order_id,buyer_user_id)` FK; the claim provides `UNIQUE(id,buyer_user_id)` for ParentOrder’s `(checkout_claim_id,buyer_user_id)` FK; `UNIQUE(checkout_claim_id)` and `UNIQUE(claim.parent_order_id)` enforce one-to-one ownership. Quote/consent identity must match the ParentOrder buyer. Parent financial/history data is never hard-deleted; no soft delete.

Indexes: unique public number and claim id; `(buyer_user_id,created_at DESC)`; `(order_status,created_at)` for operational queues. Payment status/deadline worker indexes should be added with the actual worker query in a later migration, not speculatively.

Money semantics follow spec §5 exactly: `items_subtotal_amount = SUM(OrderItem.net_line_amount)`; `discount_amount` is informational and must not be subtracted a second time; `delivery_amount = SUM(accepted shipment fees)`; `grand_total_amount = items_subtotal_amount + delivery_amount + approved tax`. Each SellerOrder subtotal is its item net sum and its delivery amount is the accepted quote shipment fees for that seller. Add named row-local CHECKs on OrderItem: `gross_line_amount = unit_price_snapshot * quantity`, `discount_amount = marketplace_discount_amount + seller_discount_amount`, and `net_line_amount = gross_line_amount - discount_amount`; all amounts nonnegative and discount cannot exceed gross. Parent/Seller cross-row equations are verified in the checkout transaction under the owning aggregate locks and by reconciliation. `tax_amount` remains nullable only while tax is not applicable/approved; an order path requiring unknown tax is blocked, never treated as zero tax.

The `order_status` projection is derived only from SellerOrder/item fulfillment outcomes; `payment_status` is independent. A transaction that changes a child recomputes or version-updates ParentOrder status, and a reconciliation query compares the projection with child truth. Dispute/return/refund never implicitly rewrites fulfillment status.

### 2.4 `seller_orders` — SellerOrder

Purpose: seller-scoped child of ParentOrder; one row per `(parent_order,seller_profile)`.

| Column | PostgreSQL type | Requirements / meaning |
|---|---|---|
| `id` | `uuid` | PK, generated UUID |
| `parent_order_id` | `uuid` | NOT NULL, FK to ParentOrder, RESTRICT |
| `seller_profile_id` | `uuid` | NOT NULL, FK to SellerProfile, RESTRICT |
| `seller_order_number` | agreed text/numeric type | NOT NULL; seller-scoped unique; format TBD |
| `fulfillment_status` | `varchar(40)` | NOT NULL allowlist: `awaiting_payment`, `awaiting_seller_confirmation`, `confirmed`, `preparing`, `ready_to_ship`, `partially_shipped`, `shipped`, `partially_delivered`, `delivered`, `completed`, `cancelled` |
| `cancellation_status` | `varchar(16)` | NOT NULL default `none`; `none`, `partial`, `full` |
| `items_subtotal_amount`, `discount_amount`, `delivery_amount` | `numeric(20,0)` | NOT NULL, nonnegative aggregates; reconciled against item/Shipment details |
| `commission_rate_snapshot` | `integer` or agreed fixed-scale `numeric` | NOT NULL snapshot at checkout; basis point representation/range validation is a schema/API decision, base formula remains TBD |
| `commission_policy_version` | `varchar(64)` | NOT NULL snapshot identifier/version |
| `seller_response_deadline_at` | `timestamptz` | NULL while `awaiting_payment`; set exactly once to verified `paid_at + 30 minutes` when full payment is persisted |
| `accepted_at`, `rejected_at`, `cancelled_at` | `timestamptz` | Nullable lifecycle audit timestamps |
| `action_actor_user_id` | `uuid` | Nullable FK User RESTRICT/SET NULL policy requires audit/privacy decision; preserve actor snapshot if anonymization is later required |
| `action_reason` | `text` | Nullable, reason required for rejection/cancellation where spec says so |
| `version` | `integer` | NOT NULL default `1`, > 0 |
| `created_at`, `updated_at` | `timestamptz` | NOT NULL, default `now()` |

Constraints/indexes: `UNIQUE(parent_order_id,seller_profile_id)`; `UNIQUE(seller_profile_id,seller_order_number)`; exact composite targets `(id,seller_profile_id)`, `(id,parent_order_id)`, and `(id,parent_order_id,seller_profile_id)` only where referenced; FK parent and seller use RESTRICT. Add named status/currency/range checks and local deadline check: `awaiting_payment` requires no response deadline; `awaiting_seller_confirmation` requires a non-null deadline. The cross-table requirement that ParentOrder is paid is checked under the locked ParentOrder before SellerOrder enters `awaiting_seller_confirmation`; do not claim a CHECK can enforce it. Terminal seller-only timeout/reject does not alter other children. Index `(seller_profile_id,fulfillment_status,created_at DESC)`, `(parent_order_id)`, and partial `(seller_response_deadline_at,id)` only for awaiting-confirmation rows. No soft delete; cancellation is a lifecycle state, not deletion.

The 30-minute deadline is derived from persisted verified successful full-payment time, not checkout creation time. A duplicate payment webhook cannot reset it. Seller preparation deadlines are a separate policy snapshot and remain subject to the existing spec/admin configuration.

Seller acceptance/rejection/timeout transitions lock the applicable ParentOrder and then SellerProfile/SellerOrder per global order. After the 30-minute deadline only that seller’s child is cancelled; its remaining reservation is released and a child refund starts. Other seller children continue. A timeout worker and seller response race through the same row/version/conditional transition.

### 2.5 `order_items` — OrderItem

Purpose: immutable purchased product/price/discount/return-policy snapshot, linked to one seller child and its seller-owned catalog identities.

| Column | PostgreSQL type | Requirements / meaning |
|---|---|---|
| `id` | `uuid` | PK |
| `seller_order_id`, `seller_profile_id` | `uuid` | NOT NULL; composite FK to SellerOrder `(id,seller_profile_id)` RESTRICT |
| `product_id`, `variant_id` | `uuid` | NOT NULL historical identity FKs; composite seller/product and variant/product FK pairs, all RESTRICT |
| `quantity` | `integer` | NOT NULL, > 0; canonical ordered quantity, no duplicate `ordered_quantity` column |
| `product_name_snapshot`, `variant_name_snapshot` | `varchar` | NOT NULL, length aligned to current catalog limits |
| `sku_snapshot` | `varchar` | NOT NULL; snapshot only, unique is not required |
| `attributes_snapshot` | `jsonb` | NOT NULL default `{}`; only customer-visible attributes required to describe purchased item |
| `unit_price_snapshot` | `numeric(20,0)` | NOT NULL, nonnegative |
| `gross_line_amount` | `numeric(20,0)` | NOT NULL; `unit_price_snapshot * quantity` |
| `marketplace_discount_amount`, `seller_discount_amount`, `discount_amount`, `net_line_amount` | `numeric(20,0)` | NOT NULL/nonnegative; discount funding/allocation snapshot; `discount_amount` reconciles to its sources and `net = gross - discount` |
| `discount_allocation_snapshot` | `jsonb` | NOT NULL; immutable promo code/source/eligibility/rounding allocation facts; exact funding/stacking remains TBD |
| `return_policy_snapshot` | `jsonb` | NOT NULL; category/product policy identity/version and return-window duration as known at checkout; exact values/legal exceptions TBD |
| `pricing_version` | `varchar(64)` | NOT NULL quote/pricing revision |
| `cancelled_quantity`, `remaining_unshipped_quantity`, `shipped_not_delivered_quantity`, `delivered_pending_completion_quantity`, `completed_quantity`, `returned_quantity` | `integer` | Nonnegative counters; CHECK exclusive buckets sum to canonical `quantity`; returned is a subset of delivered/completed and is not added again |
| `created_at` | `timestamptz` | NOT NULL, default `now()` |

The normative equation is `quantity = cancelled_quantity + remaining_unshipped_quantity + shipped_not_delivered_quantity + delivered_pending_completion_quantity + completed_quantity`; all buckets are nonnegative. `returned_quantity` is a subset of delivered/completed. Cross-row shipment/refund totals require order/item locks and reconciliation; a plain CHECK cannot enforce sums across rows.

Required scoped unique targets: SellerOrder `(id,seller_profile_id)`; Product `(id,seller_id)` (existing source property is `seller`, migration column `seller_id`); ProductVariant `(id,product_id)`; OrderItem `(id,seller_order_id,product_id,variant_id)` for ReservationItem. Additive unique constraints/indexes are prerequisites if the exact target key is not already declared. Product/Variant FKs are RESTRICT; catalog is archived rather than hard-deleted. No soft delete.

Indexes: `(seller_order_id,id)` and `(variant_id,created_at)` only if actual history queries require it. Avoid wide snapshot indexes. Order item cannot change seller/product/variant identity when catalog changes.

### 2.6 Reservation tables: `inventory_reservations`, `inventory_reservation_items`, `inventory_reservation_events`

Reservation is a separate logical ledger from `warehouse_inventories.on_hand_quantity` and append-only `inventory_movements`. One Reservation aggregate is proposed per SellerOrder; its item rows represent each OrderItem × warehouse allocation. This grouping is a design proposal consistent with seller-only cancellation and multi-warehouse split; validate it against chosen fulfillment lifecycle before coding.

**`inventory_reservations` aggregate columns:**

| Column | PostgreSQL type | Requirements / meaning |
|---|---|---|
| `id` | `uuid` | PK |
| `parent_order_id`, `seller_order_id`, `seller_profile_id` | `uuid` | NOT NULL; composite FKs bind child to its parent and seller; RESTRICT |
| `status` | `varchar(24)` | NOT NULL aggregate projection: `payment_pending`, `confirmed`, `partially_settled`, `released`, `expired`, `consumed`; allowlist CHECK |
| `created_at`, `updated_at` | `timestamptz` | NOT NULL; one row per SellerOrder via UNIQUE |

Constraints/indexes: `UNIQUE(seller_order_id)`, `UNIQUE(id,seller_order_id)` as item FK target; exact composite ParentOrder/SellerOrder/seller scope FKs; index `(parent_order_id)` if not covered. Aggregate status is a projection from item states and must reconcile to them. No soft delete.

The single authoritative 15-minute expiry is `parent_orders.payment_expires_at`, calculated from DB time at order creation. Reservation aggregate/item rows do not duplicate an expiry timestamp. Expiry candidates are discovered without locks from ParentOrder payment status/deadline, then the worker starts the transaction at Idempotency and locks ParentOrder before any SellerOrder/stock/reservation rows. A successful full payment atomically changes ParentOrder payment state and confirms every affected reservation; it does not clear/restart the original historical deadline field, but confirmed rows are excluded from the pending-expiry query. If expiry wins, it cancels only the unpaid Parent/SellerOrder scope required by the spec and releases remaining reservation. If payment success wins, stale expiry transition fails its conditional recheck. The exact aggregate ParentOrder status is recomputed using the spec table.

**`inventory_reservation_items` allocation columns:**

| Column | PostgreSQL type | Requirements / meaning |
|---|---|---|
| `id` | `uuid` | PK |
| `reservation_id`, `seller_order_id`, `order_item_id` | `uuid` | NOT NULL composite FKs ensure reservation and item belong to this SellerOrder |
| `seller_profile_id`, `warehouse_id`, `product_id`, `variant_id` | `uuid` | NOT NULL; composite FKs enforce same seller’s warehouse, same Product/Variant, and same OrderItem identity |
| `operation_key` | `varchar(255)` | NOT NULL; UNIQUE, stable logical allocation/transition key (scope must be fixed before implementation) |
| `reserved_quantity`, `remaining_quantity`, `consumed_quantity`, `released_quantity` | `integer` | NOT NULL; `reserved_quantity > 0`; other counters >= 0; CHECK `reserved = remaining + consumed + released` |
| `status` | `varchar(24)` | NOT NULL allowlist `payment_pending`, `confirmed`, `partially_settled`, `released`, `expired`, `consumed`; constraints tie terminal states to remaining = 0; `partially_settled` requires remaining > 0 |
| `created_at`, `updated_at` | `timestamptz` | NOT NULL |

Recommended unique/index keys: `UNIQUE(operation_key)` within the chosen order-operation claim scope; `UNIQUE(reservation_id,order_item_id,warehouse_id)` to prevent duplicate allocation lines unless a separately versioned reallocation is explicitly designed. Define the active-set index on `(warehouse_id,variant_id,reservation_id)` with predicate `remaining_quantity > 0 AND status IN ('payment_pending','confirmed','partially_settled')`; the active sum additionally ignores `partially_settled` rows with zero remaining by that predicate. Parent expiry index: `(payment_expires_at,id)` partial for ParentOrder statuses whose payment is still pending/processing. The balance pair `(warehouse_id,variant_id)` references existing `warehouse_inventories` unique pair only when every allocatable variant/warehouse has a balance row; otherwise create the zero-balance row with `INSERT ... ON CONFLICT DO NOTHING`, then lock/re-read it before inserting reservation. All FKs RESTRICT. No soft delete.

Availability is `on_hand_quantity - SUM(active remaining_quantity)`. Active means a reservation item with `remaining_quantity > 0` and status `payment_pending`, `confirmed`, or `partially_settled`. Reservation does not decrement on-hand. Every relevant stock mutation must lock the affected InventoryBalance pair before any Reservation/ReservationItem, then re-read/sum active remaining under that serialization point. Negative adjustment/transfer-out must preserve `new_on_hand >= active_reserved`; receipt/positive adjustment may increase on-hand but must not change reservation counters. Checkout locks all balance pairs sorted, revalidates quote quantity, then inserts reservation allocations before commit. Shipment consume atomically decrements on-hand and reservation remaining/increments consumed plus writes InventoryMovement and ReservationEvent. Cancellation, seller reject/timeout, and expiry only decrement reservation remaining/increment released and write the event; they do not change on-hand. Accepted sellable return restock is an on-hand increment only after inspection and writes its movement; it must not resurrect a reservation.

Every counter transition locks the applicable ParentOrder and follows the global order through SellerProfile → SellerOrder/OrderItem → Warehouse → Category → Product/Variant → InventoryBalance → ReservationItem. It re-reads state after locks, applies a conditional update/check, and inserts the unique event in the same transaction. A duplicate transition claim is taken in the Idempotency class first. All referencing balance rows are created before any reservation is inserted; the balance pair unique index is the serialization key for absent-row races.

#### Reservation-aware stock-writer contract (hard prerequisite to enabling any hold)

For every inventory mutation of key `(warehouse_id,variant_id)`, the balance row is the serialization point. Ensure/create the row with the existing `INSERT ... ON CONFLICT DO NOTHING` pattern, explicitly lock it, then read the active reservation-item sum in the same transaction. The writer computes the proposed result under that lock; no stale pre-lock aggregate is authoritative. Checkout’s new hold is permitted only after the relevant balance lock is held and must satisfy `requested <= on_hand - active_reserved`. For a physical decrement, enforce `new_on_hand >= active_reserved_after_transition`; `active_reserved_after_transition` includes the transition delta where shipment consume happens in the same transaction. Do not use Reservation counters to alter on-hand for hold/confirm/release/expiry.

| Writer class | Reservation-aware transaction requirement |
|---|---|
| Existing `InventoryService.adjustInventory()` | Keep Phase 1 Idempotency/advisory key → Warehouse → Category → Product → Variant → Balance order. After balance lock, sum active ReservationItem.remaining. Positive receipt may proceed without changing counters; negative adjustment is rejected if resulting on-hand is below active reserved. Movement and balance update remain atomic. |
| Existing `InventoryService.transferInventory()` | Claim the transfer key first; lock source/destination warehouses sorted, then category/product/variant, then both balance pairs sorted. Re-read active reserved at source under balance locks; transfer-out cannot make source on-hand less than its active reserved quantity. Transfer-in increments only destination on-hand. Both movements remain atomic. |
| Existing `InventoryService.migrateLegacyStock()` | Legacy inventory is never checkout-eligible and has no reservation fallback. Hold the existing deterministic opening keys, SellerProfile/Warehouse, sorted Category/Product/Variant/Balance locks. Before source flip, assert no reservation row exists for the legacy variant and preserve exact legacy-to-opening-balance comparison; if any reservation/warehouse allocation exists, abort without source flip. Do not double-count legacy stock. |
| New Checkout hold | Idempotency → Cart → CartItems → SellerProfile → SellerOrder/OrderItem (new rows are inserted after lock acquisition) → sorted Warehouse → Category → Product → Variant → sorted Balance → active Reservation read/lock → Reservation insert/event → Outbox last. Quote/consent and available quantities are revalidated while locks are held. |
| New shipment consume | Operation claim → ParentOrder → payment/refund aggregate if relevant → SellerProfile → SellerOrder → OrderItem → Warehouse → Category → Product → Variant → Balance → ReservationItem. Validate `q <= remaining`; atomically `remaining -= q`, `consumed += q`, `on_hand -= q`, write InventoryMovement and ReservationEvent. |
| New expiry/release/seller-only cancellation | Operation claim → ParentOrder → payment/refund aggregate if relevant → SellerProfile → SellerOrder → OrderItem → Warehouse → Category → Product → Variant → Balance → ReservationItem. Recheck ParentOrder/payment/deadline and child status after locks. `remaining -= q`, `released += q`; on-hand unchanged; write event and refund/outbox event atomically. Timeout affects only the due SellerOrder. |
| New accepted return restock | Operation claim → existing ParentOrder/payment/refund → SellerProfile → SellerOrder/OrderItem → Warehouse → Category → Product → Variant → Balance; only after inspection/sellable decision, increment on-hand and append InventoryMovement. Return does not reopen or recreate the original reservation. |

Inventory table rows themselves are not separately locked before their parent class. Warehouse/Category/Product/Variant and balance pair IDs are deduplicated and sorted. All rows in a multi-seller command are locked class-by-class across all sellers; never finish one seller’s Reservation rows before locking another seller’s Balance rows. Product/Variant identity FKs on late InventoryMovement inserts must reference already locked Product/Variant rows for operations that also hold Balance. For pure release where no movement is written, unused catalog classes may be skipped only if no trigger/FK path touches them; confirm this from actual migration trigger/FK inventory before implementation.

**Enablement gate:** reservation schema can be deployed additively with feature flags off, but no checkout hold or expiry/consume/release writer may be enabled until adjustment, transfer, legacy cutover, checkout, shipment consume, cancellation/expiry, accepted-return restock, and any future stock writer all obey this contract and pass pairwise real PostgreSQL tests. If a new writer is added later, it must join this inventory first. This gate closes the design gap but does not claim current Phase 1 code is reservation-aware.

**`inventory_reservation_events` append-only audit table:** `id uuid PK`, `reservation_item_id uuid NOT NULL FK RESTRICT`, `operation_key varchar NOT NULL`, `event_type varchar CHECK` (`hold`, `confirm`, `release`, `expire`, `consume`), `quantity_delta integer`, before/after counter snapshot or JSONB, `actor_user_id uuid nullable` with agreed audit/delete behavior, `reason text nullable`, `correlation_id uuid nullable`, `created_at timestamptz`; `UNIQUE(reservation_item_id,operation_key)` and `(reservation_item_id,created_at,id)` index. Rows are immutable and retained; no soft delete. A physical stock decrement/restock also writes `inventory_movements` atomically; a hold/release/confirm must not create an on-hand movement.

## 3. Relationship diagram

```mermaid
erDiagram
    USERS ||--o{ CHECKOUT_IDEMPOTENCY_CLAIMS : claims
    USERS ||--o{ CHECKOUT_QUOTES : quotes
    CHECKOUT_QUOTES ||--|{ CHECKOUT_QUOTE_ITEMS : captures
    CHECKOUT_QUOTES ||--o{ CHECKOUT_QUOTE_SHIPMENTS : prices
    CHECKOUT_QUOTES ||--o| CHECKOUT_CONSENTS : accepted_by
    CHECKOUT_CONSENTS ||--|{ CHECKOUT_CONSENT_ITEMS : records
    CHECKOUT_QUOTE_ITEMS ||--o{ CHECKOUT_CONSENT_ITEMS : selects
    CHECKOUT_QUOTE_SHIPMENTS ||--o{ CHECKOUT_QUOTE_SHIPMENT_ITEMS : allocates
    CHECKOUT_QUOTE_ITEMS ||--o{ CHECKOUT_QUOTE_SHIPMENT_ITEMS : split_across
    USERS ||--o{ PARENT_ORDERS : buys
    CHECKOUT_IDEMPOTENCY_CLAIMS ||--|| PARENT_ORDERS : creates
    CHECKOUT_QUOTES ||--o{ PARENT_ORDERS : accepted_quote
    CHECKOUT_CONSENTS ||--o| PARENT_ORDERS : accepted_consent
    PARENT_ORDERS ||--|{ SELLER_ORDERS : groups
    SELLER_PROFILES ||--o{ SELLER_ORDERS : fulfills
    SELLER_ORDERS ||--|{ ORDER_ITEMS : contains
    PRODUCTS ||--o{ ORDER_ITEMS : historical_identity
    PRODUCT_VARIANTS ||--o{ ORDER_ITEMS : historical_identity
    SELLER_ORDERS ||--o| INVENTORY_RESERVATIONS : reserves
    PARENT_ORDERS ||--o{ INVENTORY_RESERVATIONS : owns
    INVENTORY_RESERVATIONS ||--|{ INVENTORY_RESERVATION_ITEMS : allocates
    ORDER_ITEMS ||--o{ INVENTORY_RESERVATION_ITEMS : reserves_quantity
    WAREHOUSES ||--o{ INVENTORY_RESERVATION_ITEMS : holds_at
    PRODUCT_VARIANTS ||--o{ INVENTORY_RESERVATION_ITEMS : holds_variant
    INVENTORY_RESERVATION_ITEMS ||--o{ INVENTORY_RESERVATION_EVENTS : audited_by
    WAREHOUSE_INVENTORIES ||--o{ INVENTORY_RESERVATION_ITEMS : availability_serialization_key
```

The diagram shows logical relationships; DB composite FKs, not ORM navigation alone, enforce seller/parent/product/variant consistency. The deferred claim/order FK cycle is intentional and must be verified in real PostgreSQL.

## 4. Database-level business invariants

| Invariant | Database enforcement | Transaction/service enforcement and test |
|---|---|---|
| One ParentOrder per idempotency claim and buyer | `UNIQUE(buyer_user_id,idempotency_key)`, `UNIQUE(parent_order_id)`, `UNIQUE(checkout_claim_id)`, exact composite claim/buyer FK; deferred cycle FK | Atomic claim `INSERT .. ON CONFLICT`; same hash replays, different hash conflicts; race integration test |
| ParentOrder corresponds to buyer’s accepted quote/consent | Non-null composite FKs `(accepted_quote_id,buyer_user_id)` to Quote and `(accepted_consent_id,accepted_quote_id,buyer_user_id)` to Consent; both RESTRICT | Consent hash binds immutable quote hash plus each selected item/accepted price and shipment allocations; order totals revalidated against quote in same transaction |
| Parent has only its seller children | SellerOrder FK `parent_order_id` RESTRICT and `UNIQUE(parent_order_id,seller_profile_id)` | Only create one child per seller group; parent status projection reconciliation |
| Item belongs to same seller child/catalog owner | Exact composite FK OrderItem `(seller_order_id,seller_profile_id)` → SellerOrder `(id,seller_profile_id)`; `(product_id,seller_profile_id)` → Product `(id,seller_id)`; `(variant_id,product_id)` → ProductVariant `(id,product_id)`; all RESTRICT | Authenticated seller/buyer query scope and crossed-ID negative tests |
| Reservation allocation belongs to exact order/item/seller/warehouse/variant | Reservation `(seller_order_id,parent_order_id,seller_profile_id)` → SellerOrder same tuple; ReservationItem `(reservation_id,seller_order_id)` → Reservation `(id,seller_order_id)`; `(order_item_id,seller_order_id,product_id,variant_id)` → OrderItem same tuple; `(warehouse_id,seller_profile_id)` → Warehouse `(id,seller_id)`; `(variant_id,product_id)` → ProductVariant `(id,product_id)`; `(warehouse_id,variant_id)` → WarehouseInventory pair | Eligibility checks under required locks; crossed parent/seller/item/variant/warehouse FK tests; cross-row totals guarded in transaction and reconciliation |
| Reservation quantity conservation | CHECK `reserved = remaining + consumed + released`; local nonnegative/terminal checks | `FOR UPDATE` reservation item after balance lock; conditional transition; event same transaction; concurrent partial consume/release tests |
| Same allocation operation is applied once | Unique stable operation key; event unique `(reservation_item_id,operation_key)` | Stable retry key, duplicate delivery returns prior outcome |
| Parallel reservation cannot oversell | No unique constraint can enforce aggregate available stock by itself | Every stock-mutating writer serializes on balance pair first and re-sums active remaining rows while holding that balance; rejects if new on-hand < active reserved or allocation exceeds available; real PG race test |
| Price and product facts survive catalog edits | Immutable snapshot columns; Product/Variant FKs `RESTRICT`; named BEFORE UPDATE trigger rejects changes to protected columns; no cascade delete | Trigger compares OLD/NEW values only and takes no cross-table lock; lifecycle counters/status fields remain mutable under state transition contract; direct SQL mutation tests |
| Order/item totals reconcile | Local CHECKs for nonnegative and arithmetic where within-row; foreign keys preserve scope | Pro-rata promo allocations and shipment/parent sums are cross-row; calculate deterministically, lock parent/item, reconcile |

PostgreSQL CHECK cannot use aggregate queries across child rows. Do not misrepresent a cross-row sum as a declarative CHECK. Keep row-local equations in constraints and use canonical locks plus transaction invariants for parent/child totals.

### Database-enforced immutability contract

Use narrowly scoped PostgreSQL `BEFORE UPDATE` triggers (or equivalently strong table-owner/role privileges only if migrations prove application roles cannot bypass them) to reject `IS DISTINCT FROM` changes to protected fields. Trigger functions must inspect only `OLD`/`NEW` on the same row: no SELECT/lock of an earlier lock class and no mutation of another table. Raise a constraint-style error; exact SQLSTATE/message is implementation detail. Maintain separate mutable state columns so fulfillment/payment does not require rewriting snapshot facts.

- `checkout_quotes`, quote item/shipment/allocation rows, consent and consent-item rows: immutable after insert; expiry is persisted at quote creation, never extended in place.
- `checkout_idempotency_claims`: immutable buyer/key/hash/ParentOrder binding; only allowed `processing → completed` state/result/timestamp transition. `order_operation_claims` follows the same key/hash binding and an approved transition.
- `parent_orders`: immutable buyer, claim, quote/consent IDs and hashes, currency, address snapshot, original item/discount/delivery/tax/grand-total snapshots, and payment-expiry timestamp. `order_status`, `payment_status`, `paid_at`, and version/projection fields are lifecycle data, updated only by locked transitions.
- `seller_orders`: immutable parent/seller identity, seller number, original seller totals, checkout commission rate/policy snapshot. Fulfillment/cancellation state and actor/reason timestamps remain transition fields. Response deadline is a one-time NULL→value update on payment success, then immutable.
- `order_items`: immutable seller/product/variant identity, purchased `quantity`, product/variant/SKU/attribute, price/discount/promo, pricing-version and return-policy snapshots. Fulfillment/cancellation/return counters may change only as a locked state transition and retain the quantity equation.
- `inventory_reservations`: immutable parent/seller scope. Reservation items: immutable allocation identity, operation key and initial `reserved_quantity`; remaining/consumed/released/status are mutable only by the reservation transition service and checks. `inventory_reservation_events` reject UPDATE and DELETE (append-only).

No trigger may lock a referenced ParentOrder/SellerOrder/Product/etc. to “validate” a snapshot; those FKs and service transaction locks already enforce scope. Correct historical data via compensating event/ledger rows, never rewriting the original snapshot. Trigger DDL and behavior are tested on PostgreSQL before any write path is enabled.

## 5. Migration plan and rollback safety

### Preconditions

1. Pin the supported PostgreSQL version and verify TypeORM/driver support for deferred FK, composite FK, partial index, named CHECKs, and transaction semantics. Production major/minor remains TBD and unverified; repository evidence identifies PostgreSQL 17 only as the isolated Cart integration-test target, not as the production version.
2. Inspect actual deployed schema/migration history and verify UUID extension availability (`uuid_generate_v4()` is used by existing migrations); do not connect to production as part of this plan.
3. Confirm physical target columns/unique keys, actor-retention behavior, idempotency key length/hash algorithm, public number generation, and migration lock/timeout window.
4. Preserve `synchronize: false`, migration-only DDL, compiled `.js` migration discovery, and `migrationsTransactionMode: 'all'`. Do not edit existing production migrations or introduce startup auto-migration.
5. Assign each new migration a unique timestamp later than the latest registered migration at implementation time; confirm the compiled class constructor is included by `dist/database/migrations/*.js`. Do not assume current source migration list or production applied list is identical without an approved schema-history inspection.

### Proposed additive sequence

| Step | New migration scope | Dependency / acceptance gate |
|---|---|---|
| M0 — schema compatibility | No production DDL; CI/schema preflight and migration design approval | Confirm deployed base tables/columns and exact PostgreSQL target; pre/postcondition tests are ready |
| M1 — scoped FK target keys | Add only missing exact composite unique targets on existing SellerProfile/Product/ProductVariant/Warehouse/WarehouseInventory parents; no unrelated index | Duplicate/size preflight and lock plan; validate target tuples on a disposable PG; no old constraint removed/weakened |
| M2 — Quote/consent evidence | Create immutable quote, item, shipment-price, shipment-allocation, consent and consent-item tables, with same-quote/buyer composite keys | Validate unavailable-item and changed-price consent representation; shipment fee is per routing/tariff snapshot; no order writer yet |
| M3 — Idempotency + ParentOrder | Create checkout and operation claims plus ParentOrder; add exact deferred claim/order cycle and quote/consent buyer FKs after both sides exist; add checks/indexes and ParentOrder’s own composite targets | One transactional migration; verify winner/loser/rollback and deferred FK at commit; state/hash/ownership tested; `synchronize:false` |
| M4 — SellerOrder + OrderItem | Create seller child and immutable item snapshot tables, all exact composite scope FK targets/constraints, state/quantity checks, immutability triggers and indexes | Depends M1–M3; verify crossed ownership rejection, direct snapshot UPDATE rejection and RESTRICT behavior |
| M5 — Reservation + events | Create reservation aggregate/allocation/event tables, exact composite FKs, counter and active-state checks, append-only triggers, active sum and ParentOrder-expiry indexes | Depends M1–M4; schema only; feature flags off; do not enable any hold before all stock writers are reservation-aware and PG tests pass |
| M6 — Payment/outbox/worker schemas (later domain phase) | PaymentAttempt/provider inbox/outbox schemas and worker lease/result persistence | Separate approval/migrations; required before enabling checkout’s payment-init flow; obey outbox lock contract below. |

TypeORM currently wraps migrations in one transaction (`migrationsTransactionMode: 'all'`). Keep indexes transactional for this initial plan; do not add `CREATE INDEX CONCURRENTLY` to these migrations. If production scale later requires concurrent index creation, it needs a separately reviewed migration execution mode/runbook because PostgreSQL disallows that operation inside a transaction.

For M1 unique targets, run duplicate detection and table-size/lock-impact review immediately before the DDL window. A duplicate appearing before the constraint is built must make `up` fail atomically; it must never be deleted or deduplicated automatically. The migration must set reviewed lock/statement timeouts and either run while conflicting writes are paused or acquire the DDL lock and validate the table as one atomic operation. On timeout/failure, transaction rollback leaves the old schema/data intact and the operator can remediate/retry. Exact timeout/window is DBA/deployment TBD. Validate on production-shaped non-production PostgreSQL data; do not change global migration transaction mode to make one index convenient.

### Rollback contract

- `up` is additive only: new tables, columns only when strictly required, constraints, and indexes. Never `DROP` existing columns/tables, truncate, rewrite/delete historical data, or weaken the inventory migration’s data-protecting rollback guard.
- `down` is for an isolated, empty, feature-disabled schema only. Before any reverse DDL, check that all newly introduced quote/consent, order, claim, reservation, event, and dependent history tables are empty; abort before changing anything if any row exists. Verify operationally that no external payment/fiscal/notification side effect was emitted. Do not cascade drops through existing User/Product/Inventory data or remove a helper unique key while any dependent feature remains enabled.
- After checkout/reservation data or external payment/fiscal effects exist, schema rollback is prohibited. Disable the feature and use an additive forward-fix; restore from backup only under a separate reviewed recovery plan.
- Test reverse migrations in dependency-reverse order in a disposable PostgreSQL database both when empty (succeeds) and when any new table has data (fails before partial teardown). A migration rollback is not an application-level cancellation. Existing inventory rollback guards remain unchanged.

## 6. Lock protocol compatibility

### Normative sequence

For every new write transaction, use the approved lock classes exactly in this order, skipping unused classes and never returning to an earlier class:

> **Idempotency → Cart → CartItems → existing ParentOrder/payment/refund aggregates → SellerProfile → SellerOrder/OrderItem → Warehouse → Category → Product → Product child/Variant → InventoryBalance → Reservation → Ledger/Outbox**

Within each class, deduplicate and acquire row IDs in deterministic ascending order. For balances sort `(warehouse_id,variant_id)` lexicographically; for configuration/order children use the canonical key specified in `ORDER_CHECKOUT_SPEC.md` and `LOCK_PROTOCOL_IMPLEMENTATION_PLAN.md`. Do not process one seller’s full graph before acquiring the next seller’s IDs. Category ancestors are discovered without locks, locked in canonical ascending order, then re-discovered/revalidated to detect reparenting before Product rows are touched.

Phase 1 source implementation is already mapped in `LOCK_PROTOCOL_IMPLEMENTATION_PLAN.md` §8 and `PROJECT_CONTEXT.md` §8.10: Cart, Products/Variants, Category/attributes, Product revisions/images/attribute values, and Inventory/Warehouse writers. Cart now locks Cart/CartItems before SellerProfile/Category/Product; product/catalog paths lock SellerProfile → Category ancestors → Product → child; inventory adjustment/transfer uses idempotency (or transfer claim) → sorted Warehouse(s) → Category → Product → Variant → sorted Balance(s) → Movement. The earlier Cart Product→SellerProfile versus Product SellerProfile→Product cycle is removed in source. PostgreSQL runtime lock confirmation remains an open prerequisite; this plan does not claim test pass.

Quote creation is a separate pre-checkout operation: perform routing/pricing calls outside a database transaction, persist the immutable quote and all line/shipment allocations, and return its hash. Buyer acceptance is a separate immutable consent write bound to the quote. Checkout then verifies buyer ownership, quote expiry, consent hash, selected line set and current cart fingerprint; it does not call routing while holding locks.

New checkout transaction mapping:

1. Atomically claim `(buyer_user_id,key)` in Idempotency class; preallocate ParentOrder UUID so the claim’s deferred FK can point forward.
2. Lock Cart, then selected/all relevant CartItems in sorted order; compare cart fingerprint and consent.
3. For a new checkout there is no existing ParentOrder/payment/refund row to lock; skip those existing-row classes. Do not lock newly inserted rows out of class order: insert ParentOrder/SellerOrder/OrderItem/reservation rows after all existing rows required for the transaction have been locked.
4. Lock all SellerProfile IDs sorted; revalidate approved/active status and commission snapshot policy.
5. Lock all selected existing SellerOrder/OrderItem rows only for commands that mutate existing orders; new checkout has none.
6. Lock needed Warehouse IDs sorted; then Category/ancestor IDs sorted; Product IDs sorted; Product child classes in the fixed spec order; then InventoryBalance pairs sorted.
7. Lock existing active Reservation/ReservationItem rows only after Balance locks; recompute active remaining quantity. Insert new order and reservation rows only after the pre-existing lock classes; persist ledger/outbox in their fixed final order when those entities are introduced.
8. Commit all order snapshots, reservation counters/events, claim and payment-init outbox event, and purchased CartItem removal atomically in one TypeORM transaction `EntityManager`. Never perform routing/payment/provider calls while locks are held.

#### Outbox worker boundary

Outbox dispatch uses two database transactions around the external call. Transaction A locks/leases only Outbox rows using deterministic event ID order (for a multi-event claim), writes a bounded lease, and commits; it must not also lock an Idempotency or order row. The worker then calls the provider outside any DB transaction using the stable provider idempotency key. Transaction B starts by locking/claiming the operation Idempotency row, then locks ParentOrder → PaymentAttempt (and SellerProfile/SellerOrder/OrderItem only when the transition needs them), revalidates provider result and order state, records the result/claim transition, and updates Outbox/ledger last. If a webhook wins first, Transaction B observes the terminal/persisted provider result and becomes an idempotent no-op. Lease expiry/retry does not create a new logical charge. This ensures no transaction holds Outbox while waiting for an earlier class.

The exact insertion order for newly created rows should not be confused with lock acquisition order. FK validation and unique index conflict waits can create implicit waits even without explicit `FOR UPDATE`; migrations and service code must ensure these wait edges point only forward or are covered by a documented prelocked parent.

### Implicit lock and deadlock review

- FK validation takes key-share locks on referenced rows: claim→User/ParentOrder (the forward ParentOrder FK is initially deferred); ParentOrder→User/claim/Quote/Consent; Quote→User/SellerProfile/Warehouse; Quote shipment allocations→Quote/QuoteItem/QuoteShipment; SellerOrder→ParentOrder/SellerProfile; OrderItem→SellerOrder/Product/Variant; Reservation→SellerOrder/ParentOrder; ReservationItem→Reservation/OrderItem/SellerOrder/Warehouse/ProductVariant/WarehouseInventory. Composite targets enforce matching buyer, quote, parent, seller, product/variant, and warehouse scope. Prelock/revalidate referenced mutable parents in global order where a concurrent writer can create a cycle; deferred constraint checks still occur at commit and must be included in the wait graph.
- Unique and partial unique index conflicts wait for competing inserts/updates. Important conflict keys include buyer+idempotency key, order-operation type/scope/key, one claim per ParentOrder, one SellerOrder per ParentOrder+seller, seller-scoped order number, quote/item/allocation identity, allocation operation key, and event operation key. `ON CONFLICT` is not a substitute for deterministic class order. A conflict recovery path must not obtain an earlier class after later rows are locked.
- CHECK constraints do not take cross-row locks; aggregate total/availability enforcement remains an explicit transaction invariant.
- Trigger locks are part of the lock graph. Current ProductAttributeValue validation has a trigger/definition shared-lock path; the new snapshot and append-only triggers compare only `OLD`/`NEW` columns on that row and take no cross-table lock. Any future cross-table trigger is a new lock protocol change and must be reviewed before deployment.
- `ON DELETE CASCADE` causes implicit child writes/locks and is not appropriate for order, financial, or reservation history. Use `RESTRICT`; no parent-delete cascade is proposed. Any future cascade must first be included in the global lock graph.
- The confirmed historical Cart/Product deadlock was Cart holding Product while waiting for SellerProfile against Product writer holding SellerProfile while waiting for Product. Phase 1 moved Cart’s SellerProfile/Category locks before Product, so both paths now meet at SellerProfile before Product. This breaks that wait cycle. It is source-level reasoning, not runtime proof; retain real PostgreSQL pairwise lock tests and bounded retries only as a last-resort safety net.
- Other residual cycles can arise if a worker locks Reservation before ParentOrder/Balance, if transfer lock order follows request direction, if a unique-conflict recovery re-enters Cart, or if one transaction holds Outbox and then waits for ParentOrder/Idempotency. Prohibit those paths; expiry discovery is lock-free, operation claim is first, and worker result persistence follows §6 Outbox boundary.

## 7. Test strategy and acceptance criteria

Use the repository’s Vitest + TypeORM style and dedicated real PostgreSQL integration harness. Do not use SQLite or mocked repositories for lock/FK/index behavior. Tests may use isolated disposable databases; never production. Pin the target PostgreSQL version before treating CI as authoritative.

| Test group | Planned cases | Acceptance |
|---|---|---|
| Migration apply/schema | Apply each new migration once and rerun as no-op; inspect table/constraint/index definitions; check ESM migration constructor discovery and timestamp uniqueness/order | Clean apply; no duplicate migration names/timestamps; expected FK deferrability, checks, indexes and `synchronize:false` |
| Migration rollback | Empty-schema `down`; populated-schema rollback guard; verify abort is atomic and does not alter existing schema/data | Empty disposable schema rolls back; populated history refuses destructive rollback; existing inventory rollback guard unchanged |
| Constraints/scope | Duplicate buyer key; duplicate claim/order; second SellerOrder same parent+seller; wrong buyer/claim; mismatched seller/parent/item/product/variant/warehouse; zero/negative quantity; bad status; counter mismatch | Expected named PostgreSQL constraint rejects every invalid row; valid control rows persist |
| Idempotency race | Same buyer/key/hash in concurrent transactions; same key/different hash; winner rollback while loser waits; timeout/replay | One logical ParentOrder/claim; same hash returns same result; different hash conflicts; rolled-back claim can be acquired; no duplicate downstream event |
| Parent/Seller invariants | Multi-seller ParentOrder; only one child per seller; child status race; parent derived status truth table and reconciliation | Foreign ownership impossible; parent projection matches all SellerOrder outcomes; payment/refund does not silently change fulfillment status |
| Reservation quantity | 15-minute pending reservation, successful payment confirm with no expiry, expiry race, partial release/consume, duplicate operation key, event insert failure rollback | Counter equation always holds; remaining never negative; each operation/event applied once; confirmed hold persists; failed transaction reverts counter and event |
| Oversell / balance serialization | Two buyers reserve last units; reservation vs negative adjustment/transfer; concurrent same balance | At most available quantity allocated; one operation conflicts/waits; no negative stock or lost updates; active reserved never exceeds on-hand |
| Transaction rollback | Inject failure after Parent, child, item, reservation, event, claim and cart clear writes | Every row in one checkout transaction rolls back; no partial order/reservation/cart mutation remains |
| Deadlock/order | Cart vs Product/Variant, Product creation vs Cart, Inventory adjustment/transfer vs Product and reservation transition; sorted multi-ID inputs reversed | No PostgreSQL `40P01`; lock traces follow global class and ascending ID order; source-level cycle remains absent |
| Snapshot immutability | Product price/name/category and seller commission change after checkout; direct SQL UPDATE attempts against protected snapshot columns and DELETE attempts against audit rows | Named PostgreSQL trigger rejects protected snapshot UPDATE and append-only event UPDATE/DELETE; lifecycle fields remain transitionable; catalog FK is RESTRICT |

Each concurrency test asserts no deadlock, no lost update, nonnegative stock, no inconsistent balance, and exact persisted rows/counters. Capture SQLSTATE and blocker PID where practical. Test timeout/deadlock retry must reuse the same idempotency key and rerun only the DB transaction; no provider call may occur inside the retry. If dedicated PostgreSQL/Docker infrastructure is missing, mark tests blocked/unrun; do not substitute SQLite or claim a pass.

Specific race cases are mandatory: quote/consent vs cart/price/stock/tariff change; same-key winner commit and winner rollback; definite provider initiation failure vs unknown timeout/reconciliation; verified payment success vs 15-minute expiry worker; seller accept/reject vs 30-minute child timeout; partial shipment consume vs seller-only release; expiry vs concurrent checkout for the same balance; and InventoryMovement/ReservationEvent insert failure after tentative balance/counter update. Assert only one terminal winner, only the affected SellerOrder is cancelled, all counter equations and `on_hand >= active_reserved` remain true, and no repeated external logical operation occurs.

Outbox lock tests must cover worker claim vs webhook/expiry transition. A worker claims an event with Outbox-only row locks in a short claim/lease transaction and commits that lease before provider I/O; it must not lock ParentOrder or Idempotency in that transaction. After the network result, a separate DB transaction starts with the operation Idempotency claim, then ParentOrder/PaymentAttempt (and applicable seller child), and updates the outbox result last. No transaction may hold Outbox while waiting for an earlier lock class.

## 8. Small implementation phases

All paths below are proposed future files, not files changed by this plan. Follow current naming, adjacent Vitest specs, TypeORM EntityManager transactions, ESM `.js` import suffixes, and migration discovery rules.

### Phase A — Confirm remaining TBDs and schema targets

- **Files to inspect/update:** `ORDER_CHECKOUT_SPEC.md` only if contract owners approve a specific wording change; `PROJECT_CONTEXT.md` to record approved current status; migration design notes/review artifact.
- **New files:** none required before decisions.
- **Tests:** schema contract checklist; no database migration yet.
- **Acceptance:** PostgreSQL target, public/seller number strategy, exact FK target tuples, idempotency key/hash/retention, PII retention/actor policy, operation-key derivation and Reservation terminal projection are approved or explicitly remain TBD with dependent schema/feature gated. The state machine and snapshot/immutability contracts already specified here are not reopened.
- **Risk:** implementing around unresolved cross-table FK or state semantics causes a later destructive redesign.

### Phase B — Additive schema prerequisites, Quote/Consent, Idempotency + ParentOrder

- **Files:** new migration(s) for scoped target keys, Quote/Consent, checkout/operation claims and ParentOrder; new quote/consent and claim/ParentOrder entities; Orders/Checkout module boundaries and focused schema/PG test setup.
- **Tests:** migration apply/no-op/guarded down; same-quote composite FK; consent selected/unavailable item and price acceptance snapshot; deferred claim/order FK insert+commit/rollback; unique key races and named checks.
- **Acceptance:** no change to old migrations; `synchronize:false`; real PG confirms exact quote/consent ownership, one buyer-key winner, deferred FK validates at commit, and failed validation leaves neither claim nor order.
- **Risk:** high-cardinality order/idempotency indexes and write conflicts; production lock timing must be reviewed.

### Phase C — SellerOrder + OrderItem snapshots

- **Files:** new SellerOrder/OrderItem entities, Orders domain service; additive migration for exact composite FK keys, status/quantity checks, immutable-column triggers and indexes; migration specs.
- **Tests:** same-parent/seller unique, seller scope composite FKs, product/variant identity match, direct SQL snapshot update rejection, deadline NULL→paid+30m race, parent aggregation truth table.
- **Acceptance:** one child per seller; item cannot cross seller/product/variant; immutable amounts/name/discount/commission snapshots survive catalog changes; only mutable lifecycle columns transition; parent projection reconciles.
- **Risk:** cross-row status/quantity summaries cannot be fully expressed with CHECK; service transaction and reconciliation must be demonstrated.

### Phase D — Reservation allocation schema and read model

- **Files:** Reservation/ReservationItem/Event entities and migration; operation-claim schema; Inventory reservation subdomain boundary. Schema/read API only; no reservation writer, checkout endpoint, or active hold.
- **Tests:** row-local counter CHECKs; every exact composite FK; operation/event unique keys; active-set/expiry query semantics; empty/populated rollback; real PG balance-key behavior.
- **Acceptance:** schema deploys with flags off; `on_hand_quantity` remains unchanged; event UPDATE/DELETE is rejected; no reservation data is written until Phase E passes.
- **Risk:** deployed tables alone do not protect inventory. Any app writer must remain disabled until reservation-aware integration is complete.

### Phase E — Reservation core and every stock-writer integration

- **Files:** reservation service/events/workers; update `InventoryService.adjustInventory()`, `transferInventory()`, and `migrateLegacyStock()`; future consume/release/return writers; PG tests. No checkout/order creation endpoint yet.
- **Tests:** adjustment/transfer vs active reservation; no negative availability; partial release/consume; event failure rollback; expiry race with payment state transition; Phase 1 pairwise suite on pinned PostgreSQL.
- **Acceptance:** each existing and new stock writer serializes balance then reservation; `new_on_hand >= active_reserved`; the entire Phase 1 runtime matrix passes. Only then can a controlled internal reservation hold path be enabled for test use.
- **Risk:** current Phase 1 code has no reservation awareness; this phase requires source changes and real-PG evidence, neither is part of this document task.

### Phase F — Checkout orchestration and payment/outbox integration

- **Files:** Checkout/Orders services and controllers, Parent/SellerOrder transitions, quote/consent application flow, PaymentAttempt/inbox/outbox, workers and application module registration; real PG/e2e contract tests.
- **Tests:** §7 complete consent, idempotency, multi-seller, reservation, payment/expiry, outbox lock-order, and rollback matrix.
- **Acceptance:** every earlier phase gate passes; full ParentOrder payment is idempotent; no reservation oversell; seller-only timeout/refund starts correctly; provider/routing/network calls are outside DB transactions; feature flag starts off and rollout is separately approved.
- **Risk:** provider/legal/config TBDs block the dependent behavior; no deployment or activation is implied here.

## 9. Explicit TBDs, risks, and required decisions

No unresolved item below is filled in by this plan. Owners must approve before the dependent migration/service behavior is implemented:

1. **Schema/runtime:** exact PostgreSQL major/minor, TypeORM/pg driver compatibility, migration lock timeout and production index strategy.
2. **Idempotency:** allowed key length/characters, canonical hash algorithm/version, internal operation key derivation, and retention period. State semantics are fixed by §2.1: validation rollback removes claim; unknown provider result remains processing/reconciliation; a persisted definite payment-init result completes the checkout claim; payment retry reuses ParentOrder. Key reuse is disallowed by current spec, but retention/deletion mechanics need an owner decision.
3. **Numbers:** public ParentOrder/SellerOrder number format, allocation sequence strategy, uniqueness scope.
4. **Order lifecycle:** exact handling of every mixed ParentOrder child state and where transition/audit history rows live; status enums are the spec allowlists, but history table scope is not fully defined.
5. **OrderItem lifecycle history:** counters are the canonical item projection in §2.5; exact separate transition-history/event table ownership remains an implementation contract to approve. Retain only one purchased quantity column.
6. **Reservation details:** one aggregate per SellerOrder, allocation per OrderItem × Warehouse, and ParentOrder payment deadline as the only expiry source are the proposed schema contract. Exact mixed-terminal status projection, operation-key derivation and zero-balance row guarantee remain to be confirmed.
7. **Product identity:** confirm item identity FKs/reference behavior for category archive and the exact additive composite unique target keys required by PostgreSQL. Historical product facts must remain available even if catalog is archived.
8. **Snapshot data:** exact customer-visible attribute JSON schema, quote/consent hash format, promo code IDs/source/funding fields and allocation version. Promo stacking, eligibility, limits, funding and rounding remainder are TBD.
9. **Commission:** rate integer scale/range and policy version format; commission base (item net vs delivery/tax), reversal, and funding are TBD. Freeze the rate at checkout as approved.
10. **Tax/fiscal:** tax behavior cannot be inferred as zero; fiscal/legal validation of one ParentOrder receipt with seller-specific fiscal data is open. Block dependent total/receipt behavior until approved.
11. **Delivery:** shipment-level routing distance and admin tariffs are confirmed; provider, ETA aggregation, quote TTL, weight/dimensions units, fees, missing data, retries and fallback are TBD. Order creation must fail if routing/pricing fails per confirmed rule.
12. **Privacy:** delivery address snapshot fields, encryption, retention, access and legal erase policy; actor FK delete/anonymization behavior.
13. **Payment/refund dependencies:** provider-specific authorization/capture/refund contract, timeout/reconciliation, late success, refund retry/partial failure and fiscal correction sequence. One full ParentOrder payment is confirmed; PaymentAttempt/outbox are separate schemas in M6 and are required before checkout can run.
14. **Returns/disputes/payout:** category return window exact values/legal exceptions, seller-first dispute workflow and Support escalation, 3-day auto-confirm only after verified delivery, available/blocked seller funds, payout/failed payout behavior, KYC/compliance and dispute fund blocking. These require later tables/services and legal/vendor review.
15. **Reservation terminal reason:** exact aggregate status mapping when all remaining units reach zero through a mix of consumed and released quantities; counter CHECK is fixed, but a mixed terminal projection is not specified.
16. **Feature control:** owner and operations for feature flags, queue/worker deployment, migration rollback authorization and emergency forward-fix.

### Known risks and gates

- **Phase 1 PostgreSQL proof is still open.** Source-level Cart/Product inversion is fixed, but the reviewed lock plan says PostgreSQL runtime confirmation was not available in that environment. Checkout foundation must not be declared lock-safe based on code review/build alone.
- **Missing write paths:** Checkout/Reservation/Payment/Refund/SellerOrder are not implemented. Existing stock writers cannot enforce reservation availability until integration phase updates every writer.
- **Deferred FK and driver behavior:** validate actual TypeORM schema/migration SQL against the pinned PostgreSQL server; ORM relation decorators alone are not proof of deferrability or composite FK correctness.
- **Implicit locks:** unique/FK/trigger/cascade wait edges may add cycles; inventory each new migration trigger/FK and prohibit destructive cascades on historical records.
- **Large tables/indexes:** current migration runner uses all-transaction mode. Index lock impact and deployment duration require DBA review; do not silently switch transaction mode.
- **No live DB/deploy evidence:** this plan was prepared from repository code and specification only; no database was contacted and no migration was executed.

## 10. Implementation-start checklist

Phase A may begin as design contract work. Do not start Phase B schema implementation until the implementation owner approves these minimum points: target PostgreSQL version; exact migration physical names/composite-key targets; Idempotency key/hash/retention and operation-key derivation; number generation; OrderItem event/history storage; Reservation terminal projection/zero-balance guarantee; PII/actor deletion policy for the applicable PII-bearing schema and functionality; tax/fiscal and commission dependencies that affect persisted amounts; and the migration/rollback operational gate. Quote consent, shipment snapshot and database immutability contracts in this plan are required schema scope, not optional follow-up. Unresolved product/legal/vendor decisions remain explicit feature blockers, not assumed defaults.

DR-21 records the Project Owner’s chat-approved, M1-only exception to the PII gate. It permits only the three M1 composite UNIQUE targets `products (id, seller_id)`, `product_variants (id, product_id)`, and `warehouses (id, seller_id)` to be added. The existing `warehouse_inventories (warehouse_id, variant_id)` UNIQUE remains in place, and `seller_profiles.id` remains the target PRIMARY KEY. This exception does not approve or change any PII ADR. Relevant PII ADR approvals remain required for PII-related M2–M4 schema work and associated functionality. M1 migration execution remains blocked until DBA/Platform review, production PostgreSQL target, timeout and connection budget, lock/window review, duplicate preflight, rollback plan, and PostgreSQL tests are all complete. All other Phase B entry conditions above remain in force. The chat approval is not a certified electronic signature.

## 11. Non-actions and plan result

This deliverable is a proposed plan only. It does not modify source code or existing migrations, create a migration, connect to or execute SQL against a database, implement Checkout/Payment, run tests, deploy, commit, or push. Existing production migration rollback guards, including inventory protections, remain outside the scope of any proposed order-schema rollback.
