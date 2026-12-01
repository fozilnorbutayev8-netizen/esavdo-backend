import type { QueryRunner } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { CreateCategoriesAndTranslations1796030000000 } from './migrations/1796030000000-CreateCategoriesAndTranslations.js';

describe('CreateCategoriesAndTranslations migration', () => {
  it('creates category tables with the required constraints and indexes', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    const migration = new CreateCategoriesAndTranslations1796030000000();

    await migration.up({ query } as unknown as QueryRunner);

    const sql = query.mock.calls.map(([statement]) => String(statement)).join('\n');
    expect(sql).toContain('CREATE TABLE "categories"');
    expect(sql).toContain('CREATE TABLE "category_translations"');
    expect(sql).toContain('REFERENCES "categories"("id") ON DELETE RESTRICT');
    expect(sql).toContain('REFERENCES "categories"("id") ON DELETE CASCADE');
    expect(sql).toContain('UNIQUE ("category_id", "locale")');
    expect(sql).toContain("'uz-Latn', 'uz-Cyrl', 'ru', 'en'");
    expect(sql).toContain('CREATE INDEX "IDX_categories_parent_id"');
    expect(sql).toContain('CREATE INDEX "IDX_categories_active_sort_order"');
    expect(sql).not.toContain('synchronize');
  });

  it('rolls back only the two tables created by this migration, in dependency order', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    const migration = new CreateCategoriesAndTranslations1796030000000();

    await migration.down({ query } as unknown as QueryRunner);

    expect(query.mock.calls.map(([statement]) => String(statement))).toEqual([
      'DROP TABLE "category_translations"',
      'DROP TABLE "categories"',
    ]);
  });
});
