import type { QueryRunner } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { AddCheckoutScopedTargets1796250000000 } from './migrations/1796250000000-AddCheckoutScopedTargets.js';

function fixture(options: { existing?: string; duplicate?: string; active?: boolean; marked?: string } = {}) {
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    if (sql.includes('current_setting')) return [{ lock_timeout: '0', statement_timeout: '0' }];
    if (sql.includes('pg_total_relation_size')) return [{ bytes: '1024' }];
    if (sql.includes('FROM pg_index')) return [{ present: params?.[0] === options.existing }];
    if (sql.startsWith('SELECT 1 FROM') && sql.includes('HAVING count(*) > 1')) {
      return sql.includes(`"${options.duplicate}"`) ? [{ '?column?': 1 }] : [];
    }
    if (sql.includes('obj_description')) {
      return [{ marker: params?.[0] === options.marked ? 'esavdo:checkout-m1:1796250000000' : null }];
    }
    return [];
  });
  const log = vi.fn();
  const runner = {
    isTransactionActive: options.active ?? true,
    connection: { logger: { log } },
    query,
  } as unknown as QueryRunner;
  return { runner, query, log };
}

describe('AddCheckoutScopedTargets1796250000000', () => {
  const migration = new AddCheckoutScopedTargets1796250000000();

  it('adds only missing exact targets and restores transaction settings', async () => {
    const { runner, query, log } = fixture({ existing: 'products' });
    await migration.up(runner);
    const sql = query.mock.calls.map(([statement]) => statement).join('\n');
    expect(sql).toContain('LOCK TABLE "warehouses", "products", "product_variants" IN ACCESS EXCLUSIVE MODE');
    expect(sql).toContain('ADD CONSTRAINT "UQ_product_variants_id_product_id" UNIQUE ("id", "product_id")');
    expect(sql).toContain('ADD CONSTRAINT "UQ_warehouses_id_seller_id" UNIQUE ("id", "seller_id")');
    expect(sql).not.toContain('ADD CONSTRAINT "UQ_products_id_seller_id"');
    expect(log).toHaveBeenCalledTimes(3);
    expect(query.mock.calls.at(-1)?.[1]).toEqual(['0', '0']);
  });

  it('rejects duplicates before adding any constraints', async () => {
    const { runner, query } = fixture({ duplicate: 'products' });
    await expect(migration.up(runner)).rejects.toThrow('M1 duplicate target in products');
    expect(query.mock.calls.some(([sql]) => sql.startsWith('ALTER TABLE'))).toBe(false);
  });

  it('requires an active transaction for both directions', async () => {
    const { runner, query } = fixture({ active: false });
    await expect(migration.up(runner)).rejects.toThrow('M1 requires a migration transaction');
    await expect(migration.down(runner)).rejects.toThrow('M1 requires a migration transaction');
    expect(query).not.toHaveBeenCalled();
  });

  it('drops only migration-owned constraints without cascade', async () => {
    const { runner, query } = fixture({ marked: 'products' });
    await migration.down(runner);
    const drops = query.mock.calls.map(([sql]) => sql).filter((sql) => sql.startsWith('ALTER TABLE'));
    expect(drops).toEqual(['ALTER TABLE "products" DROP CONSTRAINT "UQ_products_id_seller_id"']);
    expect(drops.join('\n')).not.toContain('CASCADE');
  });
});
