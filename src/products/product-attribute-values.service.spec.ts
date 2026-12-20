import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { AttributeType } from './categories/attribute-definition.entity.js';
import type { EffectiveCategoryAttribute } from './categories/category-attributes.service.js';
import { ProductAttributeValuesService } from './product-attribute-values.service.js';

const types = [AttributeType.TEXT, AttributeType.NUMBER, AttributeType.SELECT, AttributeType.BOOLEAN];
const categoryAttributes: EffectiveCategoryAttribute[] = types.map((type, index) => ({
  attributeDefinitionId: `attribute-${index + 1}`, key: `field-${index + 1}`, type,
  numberFormat: type === AttributeType.NUMBER ? 'integer' : null, unit: null, translation: null,
  isRequired: index === 0, isVisible: true, isVariant: false, sortOrder: index,
  usage: null, isHidden: false,
}));

function fixture(options: {
  owned?: boolean;
  effective?: EffectiveCategoryAttribute[];
  definitions?: Array<{ id: string; type: AttributeType; number_format: string | null }>;
  activeOptions?: Array<{ id: string; attribute_definition_id: string }>;
  failInsertAt?: number;
} = {}) {
  let insertCount = 0;
  const query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM products product')) return options.owned === false ? [] : [{ id: 'product-1', category_id: 'category-1', status: 'draft' }];
      if (sql.includes('FROM attribute_definitions')) return options.definitions ?? types.map((type, index) => ({
        id: `attribute-${index + 1}`, type, number_format: type === AttributeType.NUMBER ? 'integer' : null,
      }));
      if (sql.includes('FROM attribute_options')) return options.activeOptions ?? [{ id: 'option-1', attribute_definition_id: 'attribute-3' }];
      if (sql.startsWith('INSERT INTO product_attribute_values')) {
        insertCount++;
        if (insertCount === options.failInsertAt) throw new Error('insert failed');
        return [];
      }
      if (sql.includes('FROM product_attribute_values value')) return [];
      if (sql.includes('FROM product_attribute_values')) return [];
      return [];
    });
  const manager = { query } as unknown as EntityManager;
  const transaction = vi.fn(async (callback) => callback(manager));
  const categoryAttributesService = {
    listEffectiveIncludingHidden: vi.fn().mockResolvedValue(options.effective ?? categoryAttributes),
  };
  return {
    service: new ProductAttributeValuesService({ transaction, query } as unknown as DataSource, categoryAttributesService as never),
    transaction, manager, query, categoryAttributesService,
  };
}

const allValues = [
  { attributeDefinitionId: 'attribute-1', value: 'cotton' },
  { attributeDefinitionId: 'attribute-2', value: 42 },
  { attributeDefinitionId: 'attribute-3', optionId: 'option-1' },
  { attributeDefinitionId: 'attribute-4', value: false },
];

describe('ProductAttributeValuesService', () => {
  it('stores all four value types in one transaction', async () => {
    const f = fixture();
    await f.service.save('seller-user-1', 'product-1', allValues);
    expect(f.transaction).toHaveBeenCalledOnce();
    const inserts = f.query.mock.calls
      .filter(([sql]) => String(sql).startsWith('INSERT INTO product_attribute_values'));
    expect(inserts).toHaveLength(4);
    expect(inserts[0]?.[1]).toEqual(['product-1', 'attribute-1', 'cotton', null, null, null]);
    expect(inserts[1]?.[1]).toEqual(['product-1', 'attribute-2', null, '42', null, null]);
    expect(inserts[2]?.[1]).toEqual(['product-1', 'attribute-3', null, null, null, 'option-1']);
    expect(inserts[3]?.[1]).toEqual(['product-1', 'attribute-4', null, null, false, null]);
  });

  it('rejects a value whose JSON type does not match the definition', async () => {
    const { service, query } = fixture();
    await expect(service.save('seller-user-1', 'product-1', [
      { attributeDefinitionId: 'attribute-1', value: 123 },
    ])).rejects.toBeInstanceOf(BadRequestException);
    expect(query.mock.calls.some(([sql]) =>
      String(sql).startsWith('INSERT INTO product_attribute_values'))).toBe(false);
  });

  it('rejects an integer attribute outside JavaScript safe integer range', async () => {
    const { service, query } = fixture();
    await expect(service.save('seller-user-1', 'product-1', [
      { attributeDefinitionId: 'attribute-2', value: Number.MAX_SAFE_INTEGER + 1 },
    ])).rejects.toBeInstanceOf(BadRequestException);
    expect(query.mock.calls.some(([sql]) =>
      String(sql).startsWith('INSERT INTO product_attribute_values'))).toBe(false);
  });

  it('accepts the largest JavaScript safe integer for an integer attribute', async () => {
    const { service, query } = fixture();
    await service.save('seller-user-1', 'product-1', [
      { attributeDefinitionId: 'attribute-2', value: Number.MAX_SAFE_INTEGER },
    ]);
    const insert = query.mock.calls.find(([sql]) =>
      String(sql).startsWith('INSERT INTO product_attribute_values'));
    expect(insert?.[1]).toEqual(['product-1', 'attribute-2', null, String(Number.MAX_SAFE_INTEGER), null, null]);
  });

  it('rejects select options that are inactive or belong to another attribute', async () => {
    const f = fixture({ activeOptions: [{ id: 'option-1', attribute_definition_id: 'attribute-2' }] });
    await expect(f.service.save('seller-user-1', 'product-1', [allValues[2]!]))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects repeated attributes in the same save request', async () => {
    const { service } = fixture();
    await expect(service.save('seller-user-1', 'product-1', [allValues[0]!, allValues[0]!]))
      .rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects writes for hidden or disallowed inherited attributes', async () => {
    const hidden = categoryAttributes.map((item) => item.attributeDefinitionId === 'attribute-1'
      ? { ...item, isHidden: true } : item);
    await expect(fixture({ effective: hidden }).service.save('seller-user-1', 'product-1', [allValues[0]!]))
      .rejects.toBeInstanceOf(ForbiddenException);
    await expect(fixture({ effective: [] }).service.save('seller-user-1', 'product-1', [allValues[0]!]))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('requires the seller to own the product', async () => {
    const { service } = fixture({ owned: false });
    await expect(service.save('seller-user-2', 'product-1', [allValues[0]!]))
      .rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects submission when a required attribute has no value', async () => {
    const f = fixture();
    await expect(f.service.validateRequired('product-1', 'category-1', f.manager))
      .rejects.toThrow('Majburiy atributlar to‘ldirilmagan');
  });

  it('does not leave a partial batch when a later value insert fails', async () => {
    const f = fixture({ failInsertAt: 2 });
    await expect(f.service.save('seller-user-1', 'product-1', allValues.slice(0, 2)))
      .rejects.toThrow('insert failed');
    expect(f.transaction).toHaveBeenCalledOnce();
  });
});
