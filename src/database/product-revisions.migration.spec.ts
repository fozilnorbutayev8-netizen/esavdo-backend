import type { QueryRunner } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { CreateProductRevisions1796090000000 } from './migrations/1796090000000-CreateProductRevisions.js';

describe('CreateProductRevisions migration', () => {
  it('stores immutable snapshots and allows only one pending revision per product', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    await new CreateProductRevisions1796090000000().up({ query } as unknown as QueryRunner);
    const sql = query.mock.calls.map(([statement]) => String(statement)).join('\n');
    expect(sql).toContain('"snapshot" jsonb NOT NULL');
    expect(sql).toContain('CREATE UNIQUE INDEX "UQ_product_revisions_one_pending"');
    expect(sql).toContain("WHERE \"status\" = 'pending_review'");
    expect(sql).toContain('Product revisions cannot be hard deleted');
    expect(sql).toContain('Product revision snapshot is immutable');
    expect(sql).toContain('rejection_reason" IS NOT NULL');
  });

  it('rolls back the history trigger and table', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    await new CreateProductRevisions1796090000000().down({ query } as unknown as QueryRunner);
    expect(query.mock.calls.map(([statement]) => String(statement))).toEqual([
      'DROP TRIGGER "TRG_product_revisions_immutable" ON "product_revisions"',
      'DROP FUNCTION protect_product_revision_history()',
      'DROP TABLE "product_revisions"',
    ]);
  });
});
