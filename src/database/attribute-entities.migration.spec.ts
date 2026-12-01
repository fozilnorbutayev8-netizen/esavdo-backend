import type { QueryRunner } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { CreateAttributesAndTranslations1796050000000 } from './migrations/1796050000000-CreateAttributesAndTranslations.js';

describe('CreateAttributesAndTranslations migration', () => {
  it('creates attribute, translation, option and option translation tables', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    const migration = new CreateAttributesAndTranslations1796050000000();

    await migration.up({ query } as unknown as QueryRunner);

    const sql = query.mock.calls.map(([statement]) => String(statement)).join('\n');
    expect(sql).toContain('CREATE TABLE "attribute_definitions"');
    expect(sql).toContain('CREATE TABLE "attribute_translations"');
    expect(sql).toContain('CREATE TABLE "attribute_options"');
    expect(sql).toContain('CREATE TABLE "attribute_option_translations"');
    expect(sql).toContain('UNIQUE ("attribute_definition_id", "locale")');
    expect(sql).toContain('UNIQUE ("attribute_option_id", "locale")');
    expect(sql).toContain('UNIQUE ("attribute_definition_id", "code")');
    expect(sql).toContain("'uz-Latn', 'uz-Cyrl', 'ru', 'en'");
    expect(sql).toContain("'text', 'number', 'select', 'boolean'");
    expect(sql).toContain('NOT "is_variant" OR "type" = \'select\'');
    expect(sql).toContain('CREATE INDEX "IDX_attribute_options_definition_sort"');
  });

  it('rolls back attribute tables in dependency order', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    const migration = new CreateAttributesAndTranslations1796050000000();

    await migration.down({ query } as unknown as QueryRunner);

    expect(query.mock.calls.map(([statement]) => String(statement))).toEqual([
      'DROP TABLE "attribute_option_translations"',
      'DROP TABLE "attribute_options"',
      'DROP TABLE "attribute_translations"',
      'DROP TABLE "attribute_definitions"',
    ]);
  });
});
