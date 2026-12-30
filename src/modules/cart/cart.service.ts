import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { ProductStatus } from '../../products/product.entity.js';
import { lockCategoryAncestors } from '../../products/categories/category-locking.js';

const MAX_QUANTITY = 99;
const MAX_DISTINCT_ITEMS = 100;

type VariantRow = {
  id: string;
  variant_name: string;
  price_uzs: number | string;
  stock: number;
  is_archived: boolean;
  product_id: string;
  product_name: string;
  product_status: string;
  category_id: string;
  approval_status: string;
  seller_status: string;
  archived_at: Date | string | null;
};

type CartLineRow = VariantRow & {
  cart_item_id: string;
  quantity: number;
};

export type CartUnavailableReason =
  | 'product_unavailable'
  | 'seller_unavailable'
  | 'category_unavailable'
  | 'variant_unavailable'
  | 'insufficient_stock';

export interface CartResponseItem {
  variantId: string;
  product: { id: string; name: string };
  variant: { id: string; name: string };
  quantity: number;
  unitPriceUzs: number;
  lineTotalUzs: string;
  available: boolean;
  unavailableReason?: CartUnavailableReason;
}

export interface CartResponse {
  currency: 'UZS';
  itemCount: number;
  totalQuantity: number;
  subtotalUzs: string;
  canCheckout: boolean;
  items: CartResponseItem[];
}

@Injectable()
export class CartService {
  constructor(private readonly dataSource: DataSource) {}

  async getCart(userId: string): Promise<CartResponse> {
    const cart = await this.dataSource.query(
      'SELECT "id" FROM "carts" WHERE "user_id" = $1',
      [userId],
    ) as Array<{ id: string }>;
    if (!cart.length) return this.toCartResponse([]);

    const rows = await this.dataSource.query(
      `SELECT ci."id" AS cart_item_id, ci."quantity", variant."id",
        variant."name" AS variant_name, variant."price_uzs",
        CASE WHEN variant."inventory_source"='warehouse' THEN
          (SELECT LEAST(COALESCE(SUM(wi."on_hand_quantity"::numeric), 0), 99)::integer FROM "warehouse_inventories" wi JOIN "warehouses" w ON w."id"=wi."warehouse_id" AND w."is_active"=true WHERE wi."variant_id"=variant."id")
          ELSE variant."stock" END AS "stock",
        variant."is_archived", product."id" AS product_id,
        product."name" AS product_name, product."status" AS product_status,
        product."category_id" AS category_id,
        seller."approval_status", seller."seller_status", seller."archived_at"
      FROM "cart_items" ci
      INNER JOIN "product_variants" variant ON variant."id" = ci."variant_id"
      INNER JOIN "products" product ON product."id" = variant."product_id"
      INNER JOIN "seller_profiles" seller ON seller."id" = product."seller_id"
      WHERE ci."cart_id" = $1
      ORDER BY ci."created_at" ASC, ci."id" ASC`,
      [cart[0].id],
    ) as CartLineRow[];
    if (!rows.length) return this.toCartResponse([]);

    const activeCategories = await this.getActiveCategoryAncestors(
      this.dataSource,
      [...new Set(rows.map((row) => row.category_id))],
    );
    return this.toCartResponse(
      rows.map((row) => this.toResponseItem(row, activeCategories)),
    );
  }

  async addItem(userId: string, variantId: string, quantity: number): Promise<CartResponse> {
    return this.dataSource.transaction(async (manager) => {
      const cartId = await this.lockOrCreateCart(manager, userId);
      const existing = await manager.query(
        'SELECT "id", "quantity" FROM "cart_items" WHERE "cart_id" = $1 AND "variant_id" = $2 FOR UPDATE',
        [cartId, variantId],
      ) as Array<{ id: string; quantity: number }>;
      const variant = await this.lockVariantAfterCartRows(manager, variantId);
      if (!variant) throw new NotFoundException('Variant topilmadi');
      const newQuantity = (existing[0]?.quantity ?? 0) + quantity;
      if (newQuantity > MAX_QUANTITY) {
        throw new ConflictException('Savatdagi miqdor 99 tadan oshmasligi kerak');
      }
      await this.assertVariantSellable(manager, variant, newQuantity);

      if (!existing.length) {
        const count = await manager.query(
          'SELECT count(*)::integer AS count FROM "cart_items" WHERE "cart_id" = $1',
          [cartId],
        ) as Array<{ count: number }>;
        if (count[0].count >= MAX_DISTINCT_ITEMS) {
          throw new ConflictException('Savatda 100 tadan ortiq turli variant bo‘lishi mumkin emas');
        }
        await manager.query(
          'INSERT INTO "cart_items" ("cart_id", "variant_id", "quantity") VALUES ($1, $2, $3)',
          [cartId, variantId, quantity],
        );
      } else {
        await manager.query(
          'UPDATE "cart_items" SET "quantity" = $1, "updated_at" = now() WHERE "id" = $2',
          [newQuantity, existing[0].id],
        );
      }

      return this.getCartWithManager(manager, cartId);
    });
  }

  async updateItem(userId: string, variantId: string, quantity: number): Promise<CartResponse> {
    return this.dataSource.transaction(async (manager) => {
      const cartId = await this.lockExistingCart(manager, userId);
      const existing = await manager.query(
        'SELECT "id", "quantity" FROM "cart_items" WHERE "cart_id" = $1 AND "variant_id" = $2 FOR UPDATE',
        [cartId, variantId],
      ) as Array<{ id: string; quantity: number }>;
      if (!existing.length) throw new NotFoundException('Savat elementi topilmadi');

      const variant = await this.lockVariantAfterCartRows(manager, variantId);
      if (!variant) throw new NotFoundException('Variant topilmadi');
      // Keep cleanup possible for unavailable items. Any increase must pass the
      // same current sellability checks as addItem while the product rows are locked.
      if (quantity > existing[0].quantity) {
        await this.assertVariantSellable(manager, variant, quantity);
      }
      await manager.query(
        'UPDATE "cart_items" SET "quantity" = $1, "updated_at" = now() WHERE "id" = $2',
        [quantity, existing[0].id],
      );
      return this.getCartWithManager(manager, cartId);
    });
  }

  async removeItem(userId: string, variantId: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const cart = await this.lockExistingCartOrNull(manager, userId);
      if (!cart) return;
      await manager.query(
        'SELECT "id" FROM "cart_items" WHERE "cart_id" = $1 AND "variant_id" = $2 ORDER BY "id" FOR UPDATE',
        [cart.id, variantId],
      );
      await manager.query(
        'DELETE FROM "cart_items" WHERE "cart_id" = $1 AND "variant_id" = $2',
        [cart.id, variantId],
      );
    });
  }

  async clearCart(userId: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const cart = await this.lockExistingCartOrNull(manager, userId);
      if (!cart) return;
      const items = await manager.query(
        'SELECT "id" FROM "cart_items" WHERE "cart_id" = $1 ORDER BY "id" FOR UPDATE',
        [cart.id],
      ) as Array<{ id: string }>;
      if (items.length) {
        await manager.query('DELETE FROM "cart_items" WHERE "id" = ANY($1::uuid[])', [items.map((row) => row.id)]);
      }
    });
  }

  private async lockOrCreateCart(manager: EntityManager, userId: string): Promise<string> {
    await manager.query(
      'INSERT INTO "carts" ("user_id") VALUES ($1) ON CONFLICT ("user_id") DO NOTHING',
      [userId],
    );
    const cart = await this.lockExistingCart(manager, userId);
    return cart;
  }

  private async lockExistingCart(manager: EntityManager, userId: string): Promise<string> {
    const cart = await this.lockExistingCartOrNull(manager, userId);
    if (!cart) throw new NotFoundException('Savat topilmadi');
    return cart.id;
  }

  private async lockExistingCartOrNull(
    manager: EntityManager,
    userId: string,
  ): Promise<{ id: string } | null> {
    const rows = await manager.query(
      'SELECT "id" FROM "carts" WHERE "user_id" = $1 FOR UPDATE',
      [userId],
    ) as Array<{ id: string }>;
    return rows[0] ?? null;
  }

  private async lockVariantAfterCartRows(manager: EntityManager, variantId: string): Promise<VariantRow | null> {
    const discovery = await manager.query(
      `SELECT variant."id" AS variant_id, product."id" AS product_id,
        product."seller_id", product."category_id"
       FROM "product_variants" variant
       JOIN "products" product ON product."id"=variant."product_id"
       WHERE variant."id"=$1`,
      [variantId],
    ) as Array<{ variant_id: string; product_id: string; seller_id: string; category_id: string }>;
    const target = discovery[0];
    if (!target) return null;

    // Cart/CartItem are already locked. Take the seller before Category/Product
    // so no cart transaction can hold Product while waiting on SellerProfile.
    const sellers = await manager.query(
      `SELECT "id" FROM "seller_profiles" WHERE "id"=$1 FOR UPDATE`,
      [target.seller_id],
    ) as Array<{ id: string }>;
    if (!sellers.length) return null;
    await lockCategoryAncestors(manager, [target.category_id]);
    const products = await manager.query(
      `SELECT "id", "seller_id", "category_id" FROM "products" WHERE "id"=$1 FOR UPDATE`,
      [target.product_id],
    ) as Array<{ id: string; seller_id: string; category_id: string }>;
    if (!products[0] || products[0].seller_id !== target.seller_id || products[0].category_id !== target.category_id) {
      throw new ConflictException('Mahsulot yoki kategoriya parallel o‘zgardi; qayta urinib ko‘ring');
    }
    const variants = await manager.query(
      `SELECT "id" FROM "product_variants" WHERE "id"=$1 AND "product_id"=$2 FOR UPDATE`,
      [variantId, target.product_id],
    ) as Array<{ id: string }>;
    if (!variants.length) return null;

    const rows = await manager.query(
      `SELECT variant."id", variant."name" AS variant_name,
        variant."price_uzs", CASE WHEN variant."inventory_source"='warehouse' THEN
          (SELECT LEAST(COALESCE(SUM(wi."on_hand_quantity"::numeric), 0), 99)::integer FROM "warehouse_inventories" wi JOIN "warehouses" w ON w."id"=wi."warehouse_id" AND w."is_active"=true WHERE wi."variant_id"=variant."id")
          ELSE variant."stock" END AS "stock", variant."is_archived",
        product."id" AS product_id, product."name" AS product_name,
        product."status" AS product_status, product."category_id" AS category_id,
        seller."approval_status", seller."seller_status", seller."archived_at"
      FROM "product_variants" variant
      INNER JOIN "products" product ON product."id" = variant."product_id"
      INNER JOIN "seller_profiles" seller ON seller."id" = product."seller_id"
      WHERE variant."id" = $1
      `,
      [variantId],
    ) as VariantRow[];
    return rows[0] ?? null;
  }

  private async assertVariantSellable(
    manager: EntityManager,
    variant: VariantRow,
    quantity: number,
  ): Promise<void> {
    const categoryStatus = await this.getActiveCategoryAncestors(manager, [variant.category_id]);
    const item = this.toResponseItem(
      { ...variant, cart_item_id: '', quantity },
      categoryStatus,
    );
    if (!item.available) {
      throw new ConflictException('Mahsulot hozir sotuvga yaroqli emas');
    }
  }

  private async getActiveCategoryAncestors(
    executor: Pick<DataSource, 'query'> | Pick<EntityManager, 'query'>,
    categoryIds: string[],
  ): Promise<Map<string, boolean>> {
    if (!categoryIds.length) return new Map();
    const rows = await executor.query(
      `WITH RECURSIVE category_ancestors AS (
        SELECT category."id" AS root_id, category."id", category."parent_id", category."is_active"
        FROM "categories" category WHERE category."id" = ANY($1::uuid[])
        UNION
        SELECT ancestors.root_id, parent."id", parent."parent_id", parent."is_active"
        FROM category_ancestors ancestors
        INNER JOIN "categories" parent ON parent."id" = ancestors."parent_id"
      )
      SELECT root_id, bool_and("is_active") AS all_active
      FROM category_ancestors GROUP BY root_id`,
      [categoryIds],
    ) as Array<{ root_id: string; all_active: boolean }>;
    return new Map(rows.map((row) => [row.root_id, row.all_active]));
  }

  private toResponseItem(
    row: CartLineRow,
    activeCategories: Map<string, boolean>,
  ): CartResponseItem {
    const price = Number(row.price_uzs);
    const reason = this.getUnavailableReason(row, activeCategories);
    const lineTotal = BigInt(price) * BigInt(row.quantity);
    return {
      variantId: row.id,
      product: { id: row.product_id, name: row.product_name },
      variant: { id: row.id, name: row.variant_name },
      quantity: row.quantity,
      unitPriceUzs: price,
      lineTotalUzs: lineTotal.toString(),
      available: reason === null,
      ...(reason ? { unavailableReason: reason } : {}),
    };
  }

  private getUnavailableReason(
    row: VariantRow & { quantity: number },
    activeCategories: Map<string, boolean>,
  ): CartUnavailableReason | null {
    if (row.product_status !== ProductStatus.APPROVED) return 'product_unavailable';
    if (
      row.approval_status !== 'approved' ||
      row.seller_status !== 'active' ||
      row.archived_at !== null
    ) return 'seller_unavailable';
    if (activeCategories.get(row.category_id) !== true) return 'category_unavailable';
    if (row.is_archived) return 'variant_unavailable';
    if (row.stock < row.quantity) return 'insufficient_stock';
    return null;
  }

  private async getCartWithManager(manager: EntityManager, cartId: string): Promise<CartResponse> {
    const rows = await manager.query(
      `SELECT ci."id" AS cart_item_id, ci."quantity", variant."id",
        variant."name" AS variant_name, variant."price_uzs",
        CASE WHEN variant."inventory_source"='warehouse' THEN
          (SELECT LEAST(COALESCE(SUM(wi."on_hand_quantity"::numeric), 0), 99)::integer FROM "warehouse_inventories" wi JOIN "warehouses" w ON w."id"=wi."warehouse_id" AND w."is_active"=true WHERE wi."variant_id"=variant."id")
          ELSE variant."stock" END AS "stock",
        variant."is_archived", product."id" AS product_id,
        product."name" AS product_name, product."status" AS product_status,
        product."category_id" AS category_id,
        seller."approval_status", seller."seller_status", seller."archived_at"
      FROM "cart_items" ci
      INNER JOIN "product_variants" variant ON variant."id" = ci."variant_id"
      INNER JOIN "products" product ON product."id" = variant."product_id"
      INNER JOIN "seller_profiles" seller ON seller."id" = product."seller_id"
      WHERE ci."cart_id" = $1
      ORDER BY ci."created_at" ASC, ci."id" ASC`,
      [cartId],
    ) as CartLineRow[];
    const activeCategories = await this.getActiveCategoryAncestors(
      manager,
      [...new Set(rows.map((row) => row.category_id))],
    );
    return this.toCartResponse(rows.map((row) => this.toResponseItem(row, activeCategories)));
  }

  private toCartResponse(items: CartResponseItem[]): CartResponse {
    const subtotal = items.reduce(
      (sum, item) => sum + (item.available ? BigInt(item.lineTotalUzs) : 0n),
      0n,
    );
    return {
      currency: 'UZS',
      itemCount: items.length,
      totalQuantity: items.reduce((sum, item) => sum + item.quantity, 0),
      subtotalUzs: subtotal.toString(),
      canCheckout: items.length > 0 && items.every((item) => item.available),
      items,
    };
  }
}
