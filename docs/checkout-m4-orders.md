# Checkout M4 seller orders and items

M4 adds seller-scoped orders, immutable item snapshots and the Orders projection
service. Checkout, payment and fulfillment endpoints remain disabled.

- Seller numbers are unique per seller. Their format and generation remain
  open. Commission rates are stored as integer basis points (0–10000);
  the commission calculation base remains a policy decision.
- Actor references use RESTRICT to preserve audit history. Actor retention and
  anonymization policy remain open.
- The payment transaction can call `activateAfterFullPayment` after recording
  verified full payment. It locks the parent and seller scopes, sets each
  pending child's deadline to the persisted payment time plus 30 minutes, and
  recomputes the parent. Repeated activation leaves existing deadlines intact.
- Child transitions must lock the parent first and call `recomputeParent`
  within the same transaction. Payment and fulfillment status remain separate.
- Checkout must call `verifyOrderAmounts` after inserting the children and
  items, before committing. It compares item snapshots and seller/parent totals
  against accepted quote evidence. Return-policy and commission snapshots must
  be supplied by the future checkout writer.
- Snapshot changes and deletes are rejected. Rollback is refused while seller
  orders or items exist.
