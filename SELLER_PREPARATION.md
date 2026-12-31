# Seller preparation

An accepted seller order gets a preparation deadline measured from its
acceptance time. The initial standard is 24 hours. The policy version and
deadline are stored on the order. Later changes affect new acceptances.

Authenticated active sellers can use these endpoints with an
`Idempotency-Key` header.

- `POST /seller/orders/:id/preparation` moves confirmed to preparing.
- `POST /seller/orders/:id/ready-to-ship` moves preparing to ready to ship
  after checking the remaining reservation quantities.
- `POST /seller/orders/:id/preparation/extend` takes `deadline` as an
  ISO 8601 timestamp with timezone and a nonempty `reason` of at most 300
  characters. The new deadline must be later than the existing deadline
  and the current database time. Extensions are audited without a buyer
  notification.

Administrators can read and update the standard at
`GET /admin/order-settings/seller-preparation` and
`PATCH /admin/order-settings/seller-preparation`. The patch body contains
an integer `hours` and an optional `reason`. Each update creates an
immutable policy revision.

Readiness creates the accepted shipment plan and emits `seller.ready_to_ship`.
See `SHIPMENT_ALLOCATION.md` for courier assignments and pickup.
Review and apply migration `1796350000000` before using these endpoints.
No production migration has been run.
