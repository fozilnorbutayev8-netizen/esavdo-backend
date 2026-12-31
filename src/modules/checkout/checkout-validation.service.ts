import { ConflictException, Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { lockCategoryAncestors } from '../../products/categories/category-locking.js';
import { checkoutCartFingerprint } from './checkout-cart-fingerprint.js';
import type { LockedVariant, QuoteItemRow, QuoteRow, ShipmentItemRow, ShipmentRow } from './checkout-policy.js';

const unique = (ids: string[]) => [...new Set(ids)].sort();
const stale = (): never => { throw new ConflictException('Savat yoki checkout ma’lumotlari o‘zgardi. Yangi quote oling.'); };

@Injectable()
export class CheckoutValidationService {
  /** Acquires domain locks in cart, seller, warehouse, category, product, variant, balance order. */
  async lockAndValidate(manager: EntityManager, buyer: string, quote: QuoteRow, allItems: QuoteItemRow[],
    shipments: ShipmentRow[], allocations: ShipmentItemRow[]): Promise<{ cartId: string; variants: LockedVariant[] }> {
    if (!manager.queryRunner?.isTransactionActive) throw new Error('Checkout validation requires an active transaction');
    const [cart] = await manager.query('SELECT id FROM carts WHERE user_id=$1 FOR UPDATE', [buyer]) as Array<{ id: string }>;
    if (!cart) return stale();
    const cartItems = await manager.query(
      'SELECT id,variant_id,quantity FROM cart_items WHERE cart_id=$1 ORDER BY id FOR UPDATE', [cart.id],
    ) as Array<{ id: string; variant_id: string; quantity: number }>;
    if (checkoutCartFingerprint(cartItems) !== quote.cart_fingerprint || cartItems.length !== allItems.length) return stale();
    for (const item of allItems) {
      const line = cartItems.find((c) => c.id === item.cart_item_id);
      if (!line || line.variant_id !== item.variant_id || line.quantity !== item.requested_quantity) return stale();
    }
    const selected = allItems.filter((i) => i.selected);
    if (!selected.length || selected.some((i) => !i.is_available || i.current_unit_price === null)) return stale();
    const sellerIds = unique(selected.map((i) => i.seller_profile_id));
    const sellers = await manager.query(
      'SELECT id,approval_status,seller_status,archived_at FROM seller_profiles WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',
      [sellerIds],
    ) as Array<{ id: string; approval_status: string; seller_status: string; archived_at: Date | null }>;
    if (sellers.length !== sellerIds.length || sellers.some((s) =>
      s.approval_status !== 'approved' || s.seller_status !== 'active' || s.archived_at !== null)) return stale();

    const warehouseIds = unique(shipments.map((s) => s.warehouse_id));
    const warehouses = await manager.query(
      'SELECT id,seller_id,is_active FROM warehouses WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [warehouseIds],
    ) as Array<{ id: string; seller_id: string; is_active: boolean }>;
    if (warehouses.length !== warehouseIds.length || shipments.some((s) =>
      !warehouses.some((w) => w.id === s.warehouse_id && w.seller_id === s.seller_profile_id && w.is_active))) return stale();

    const productIds = unique(selected.map((i) => i.product_id));
    const before = await manager.query(
      'SELECT id,category_id,seller_id FROM products WHERE id=ANY($1::uuid[]) ORDER BY id', [productIds],
    ) as Array<{ id: string; category_id: string; seller_id: string }>;
    if (before.length !== productIds.length) return stale();
    await lockCategoryAncestors(manager, before.map((p) => p.category_id), true);
    const products = await manager.query(
      'SELECT id,category_id,seller_id,name,status FROM products WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [productIds],
    ) as Array<{ id: string; category_id: string; seller_id: string; name: string; status: string }>;
    if (products.length !== before.length || products.some((p, n) =>
      p.category_id !== before[n].category_id || p.seller_id !== before[n].seller_id || p.status !== 'approved') ||
      selected.some((i) => !products.some((p) => p.id === i.product_id &&
        p.seller_id === i.seller_profile_id && p.name === i.product_name_snapshot))) return stale();

    const variantIds = unique(selected.map((i) => i.variant_id));
    const variants = await manager.query(
      'SELECT id,product_id,name,sku,price_uzs,inventory_source,is_archived FROM product_variants ' +
      'WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [variantIds],
    ) as LockedVariant[];
    if (variants.length !== variantIds.length || selected.some((i) => !variants.some((v) =>
      v.id === i.variant_id && v.product_id === i.product_id && !v.is_archived && v.inventory_source === 'warehouse' &&
      v.name === i.variant_name_snapshot && v.sku === i.sku_snapshot))) return stale();

    const pairs = new Map<string, { warehouse: string; variant: string }>();
    for (const a of allocations) {
      const item = selected.find((i) => i.id === a.quote_item_id);
      const shipment = shipments.find((s) => s.id === a.quote_shipment_id);
      if (!item || !shipment || shipment.seller_profile_id !== item.seller_profile_id) return stale();
      pairs.set(shipment.warehouse_id + ':' + item.variant_id, { warehouse: shipment.warehouse_id, variant: item.variant_id });
    }
    for (const item of selected) {
      if (allocations.filter((a) => a.quote_item_id === item.id).reduce((sum, a) => sum + a.quantity, 0) !== item.requested_quantity) return stale();
    }
    const pairList = [...pairs.values()].sort((a, b) => (a.warehouse + a.variant).localeCompare(b.warehouse + b.variant));
    const balances = await manager.query(
      'SELECT b.id FROM warehouse_inventories b JOIN unnest($1::uuid[],$2::uuid[]) AS p(warehouse_id,variant_id) ' +
      'ON p.warehouse_id=b.warehouse_id AND p.variant_id=b.variant_id ORDER BY b.warehouse_id,b.variant_id FOR UPDATE OF b',
      [pairList.map((p) => p.warehouse), pairList.map((p) => p.variant)],
    ) as unknown[];
    if (!pairList.length || balances.length !== pairList.length) return stale();
    return { cartId: cart.id, variants };
  }
}
