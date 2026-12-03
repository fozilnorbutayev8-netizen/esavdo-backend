import type { QueryRunner } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { CreateProductImages1796220000000 } from './1796220000000-CreateProductImages.js';

describe('CreateProductImages1796220000000 migration', () => {
  it('creates only the product image table and its constraints/indexes', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    const runner = { query } as unknown as QueryRunner;

    await new CreateProductImages1796220000000().up(runner);

    const statements = query.mock.calls.map(([sql]) => String(sql));
    expect(statements).toHaveLength(5);
    expect(statements[0]).toContain('CREATE TABLE "product_images"');
    expect(statements[0]).toContain('REFERENCES "products"("id") ON DELETE RESTRICT');
    expect(statements[0]).toContain('CHK_product_images_primary_ready');
    expect(statements.slice(1).every((sql) => sql.includes('product_images'))).toBe(true);
  });

  it('rolls back only the table created by this migration', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    await new CreateProductImages1796220000000().down({ query } as unknown as QueryRunner);
    expect(query).toHaveBeenCalledExactlyOnceWith('DROP TABLE "product_images"');
  });
});
