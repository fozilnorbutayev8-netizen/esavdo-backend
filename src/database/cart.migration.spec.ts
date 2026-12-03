import type { QueryRunner } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { CreateCarts1796230000000 } from './migrations/1796230000000-CreateCarts.js';

describe('CreateCarts1796230000000 migration', () => {
  it('creates only carts and cart_items with their ownership and quantity constraints', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    await new CreateCarts1796230000000().up({ query } as unknown as QueryRunner);
    const sql = query.mock.calls.map(([statement]) => String(statement)).join('\n');
    expect(sql).toContain('CREATE TABLE "carts"');
    expect(sql).toContain('CREATE TABLE "cart_items"');
    expect(sql).toContain('UNIQUE ("user_id")');
    expect(sql).toContain('ON DELETE CASCADE');
    expect(sql).toContain('REFERENCES "product_variants"("id") ON DELETE RESTRICT');
    expect(sql).toContain('UNIQUE ("cart_id", "variant_id")');
    expect(sql).toContain('CHECK ("quantity" >= 1 AND "quantity" <= 99)');
    expect(sql).not.toMatch(/(?:ALTER|DROP|UPDATE|DELETE)\s+(?:TABLE|FROM|INTO)\s+"?(?:users|products|product_variants)"?/i);
  });

  it('rolls back only tables created by this migration', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    await new CreateCarts1796230000000().down({ query } as unknown as QueryRunner);
    expect(query.mock.calls.map(([statement]) => String(statement))).toEqual([
      'DROP TABLE "cart_items"',
      'DROP TABLE "carts"',
    ]);
  });
});
