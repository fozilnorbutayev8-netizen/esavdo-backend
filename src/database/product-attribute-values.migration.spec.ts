import type { QueryRunner } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { CreateProductAttributeValues1796080000000 } from './migrations/1796080000000-CreateProductAttributeValues.js';

describe('CreateProductAttributeValues migration', () => {
  it('preserves referenced history and enforces types, options, uniqueness, and immutable used types', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    await new CreateProductAttributeValues1796080000000().up({ query } as unknown as QueryRunner);
    const sql = query.mock.calls.map(([statement]) => String(statement)).join('\n');
    expect(sql).toContain('REFERENCES "attribute_definitions"("id") ON DELETE RESTRICT');
    expect(sql).toContain('REFERENCES "attribute_options"("id") ON DELETE RESTRICT');
    expect(sql).toContain('UNIQUE ("product_id", "attribute_definition_id")');
    expect(sql).toContain('validate_product_attribute_value_type');
    expect(sql).toContain('"is_active" = true');
    expect(sql).toContain('prevent_attribute_type_change_when_used');
    expect(sql).toContain('Attribute type cannot change while product values exist');
    expect(sql).toContain('FOR SHARE');
  });

  it('rolls back triggers and table in dependency order', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    await new CreateProductAttributeValues1796080000000().down({ query } as unknown as QueryRunner);
    expect(query.mock.calls.map(([statement]) => String(statement))).toEqual([
      'DROP TRIGGER "TRG_attribute_definition_type_immutable_when_used" ON "attribute_definitions"',
      'DROP FUNCTION prevent_attribute_type_change_when_used()',
      'DROP TRIGGER "TRG_product_attribute_values_validate_type" ON "product_attribute_values"',
      'DROP FUNCTION validate_product_attribute_value_type()',
      'DROP TABLE "product_attribute_values"',
    ]);
  });
});
