import type { QueryRunner } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { CreateProductsAndVariants1796070000000 } from './migrations/1796070000000-CreateProductsAndVariants.js';

describe('CreateProductsAndVariants migration', () => {
  it('creates seller/category foreign keys and guarded variant identity and money fields', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    await new CreateProductsAndVariants1796070000000().up({ query } as unknown as QueryRunner);
    const sql = query.mock.calls.map(([statement]) => String(statement)).join('\n');
    expect(sql).toContain('REFERENCES "seller_profiles"("id") ON DELETE RESTRICT');
    expect(sql).toContain('REFERENCES "categories"("id") ON DELETE RESTRICT');
    expect(sql).toContain('"price_uzs" >= 0');
    expect(sql).toContain('"stock" >= 0');
    expect(sql).toContain('CONSTRAINT "UQ_product_variants_sku" UNIQUE ("sku")');
    expect(sql).toContain('"is_default" = true');
    expect(sql).toContain('Product variant SKU is immutable');
    expect(sql).toContain('Product variants cannot be hard deleted');
    expect(sql).toContain("'suspended'");
  });

  it('drops triggers, functions, and tables in dependency order', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    await new CreateProductsAndVariants1796070000000().down({ query } as unknown as QueryRunner);
    expect(query.mock.calls.map(([statement]) => String(statement))).toEqual([
      'DROP TRIGGER "TRG_product_variants_identity_immutable" ON "product_variants"',
      'DROP FUNCTION prevent_product_variant_identity_mutation()',
      'DROP TABLE "product_variants"',
      'DROP TABLE "products"',
    ]);
  });
});
