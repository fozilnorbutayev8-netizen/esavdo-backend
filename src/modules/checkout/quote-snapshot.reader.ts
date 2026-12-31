import { ConflictException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { QuoteBalance, QuoteCartLine } from './quote-policy.js';

@Injectable()
export class QuoteSnapshotReader {
  constructor(private readonly dataSource: DataSource) {}

  async read(buyer: string): Promise<{ lines: QuoteCartLine[]; balances: QuoteBalance[] }> {
    // A consistent snapshot is released before any routing or pricing provider I/O.
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      const lines = await manager.query(`SELECT ci.id AS cart_item_id,ci.variant_id,ci.quantity,
        p.id AS product_id,p.seller_id AS seller_profile_id,p.name AS product_name,
        v.name AS variant_name,v.sku,v.price_uzs,v.inventory_source,v.is_archived AS variant_archived,
        p.status AS product_status,s.approval_status AS seller_approval,s.seller_status,s.archived_at AS seller_archived_at,
        coalesce((WITH RECURSIVE ancestors AS (
          SELECT id,parent_id,is_active FROM categories WHERE id=p.category_id
          UNION
          SELECT c.id,c.parent_id,c.is_active FROM categories c JOIN ancestors a ON c.id=a.parent_id
        ) SELECT bool_and(is_active) FROM ancestors),false) AS category_active,
        coalesce((SELECT jsonb_agg(jsonb_build_object('definitionId',a.attribute_definition_id,
          'optionId',a.option_id,'textValue',a.text_value,'numberValue',a.number_value::text,
          'booleanValue',a.boolean_value) ORDER BY a.attribute_definition_id)
          FROM product_attribute_values a WHERE a.product_id=p.id AND NOT a.is_archived),'[]'::jsonb) AS attributes
        FROM carts c JOIN cart_items ci ON ci.cart_id=c.id
        JOIN product_variants v ON v.id=ci.variant_id JOIN products p ON p.id=v.product_id
        JOIN seller_profiles s ON s.id=p.seller_id WHERE c.user_id=$1 ORDER BY ci.id`, [buyer]) as QuoteCartLine[];
      if (!lines.length) throw new ConflictException('Savat bo‘sh');
      const balances = await manager.query(`SELECT b.warehouse_id,w.seller_id,b.variant_id,
        (b.on_hand_quantity::numeric - coalesce(r.reserved,0))::text AS available,w.latitude,w.longitude,w.priority
        FROM warehouse_inventories b JOIN warehouses w ON w.id=b.warehouse_id
        LEFT JOIN (SELECT warehouse_id,variant_id,sum(remaining_quantity) AS reserved
          FROM inventory_reservation_items WHERE variant_id=ANY($1::uuid[]) AND remaining_quantity>0
          AND status IN ('payment_pending','confirmed','partially_settled') GROUP BY warehouse_id,variant_id
        ) r ON r.warehouse_id=b.warehouse_id AND r.variant_id=b.variant_id
        WHERE b.variant_id=ANY($1::uuid[]) AND w.is_active AND w.latitude IS NOT NULL AND w.longitude IS NOT NULL
          AND b.on_hand_quantity::numeric > coalesce(r.reserved,0)
        ORDER BY w.seller_id,w.priority,w.id,b.variant_id`, [lines.map((l) => l.variant_id)]) as QuoteBalance[];
      return { lines, balances };
    });
  }
}
