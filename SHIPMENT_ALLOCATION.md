# Shipment allocation and courier assignments

When a seller marks an order ready, the transaction creates one shipment per
accepted quote shipment. Each shipment keeps its warehouse, delivery mode,
route, tariff, fee, ETA and destination snapshot. Shipment items reference
the order items and their warehouse reservations. The planned quantities must
equal the reserved quantities.

The internal `ShipmentAllocationService` supports assignment, courier
acceptance/rejection and pickup. Marketplace pickup requires an accepted
assignment within the two-hour pickup window. Seller delivery can be picked
up directly. Rejected or expired assignments return the shipment to the
pending pool, with assignment history retained. The lifecycle process scans
expired assignments.

Pickup consumes the matching reservation and records the stock movement,
order quantities and fulfillment projection in one transaction. Repeated
pickup does not consume stock again. Separate warehouse shipments can be
picked up independently.

The service expects trusted logistics orchestration to supply courier
references and invoke decisions. Courier partner integration, courier task
HTTP endpoints, delivery proof and delivery completion remain separate work.
No external courier is contacted by this change.

Review and apply migration `1796360000000` before using the flow.
Run the existing payment lifecycle process for assignment expiry.
