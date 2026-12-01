import type { DataSource } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { CategoryAttributesService } from './category-attributes.service.js';

const row = (category_id: string, depth: number, values: Record<string, unknown> = {}) => ({
  category_id, depth, attribute_definition_id: 'attribute-1', key: 'color', type: 'select',
  number_format: null, unit: null, is_required: null, is_visible: null,
  is_variant: null, sort_order: null, usage: null, is_hidden: null,
  locale: 'en', name: 'Color', description: null, ...values,
});

describe('CategoryAttributesService', () => {
  it('resolves deep inheritance, nearest overrides, and propagated hide/unhide directives', async () => {
    const query = vi.fn().mockResolvedValue([
      row('root', 2, { is_required: true, sort_order: 1, is_hidden: true }),
      row('middle', 1, { sort_order: 4 }),
      row('leaf', 0, { is_required: false, is_hidden: false }),
    ]);
    const service = new CategoryAttributesService({ query } as unknown as DataSource);
    const resolved = await service.listEffective('leaf', 'en');
    expect(resolved).toMatchObject([{ isRequired: false, sortOrder: 4, isHidden: false, key: 'color' }]);
    expect(query.mock.calls[0]?.[0]).toContain('WITH RECURSIVE category_chain');
  });

  it('hides an inherited attribute and includes attributes newly inherited after a category move', async () => {
    const query = vi.fn().mockResolvedValueOnce([
      row('root', 1, { is_hidden: true }), row('leaf', 0),
    ]).mockResolvedValueOnce([row('new-parent', 1, { is_visible: false }), row('leaf', 0)]);
    const service = new CategoryAttributesService({ query } as unknown as DataSource);
    await expect(service.listEffective('leaf')).resolves.toEqual([]);
    await expect(service.listEffective('leaf')).resolves.toMatchObject([{ isVisible: false }]);
  });

  it('resets an explicit override to null and preserves existing values on duplicate attachment', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'link-1', isRequired: null }])
      .mockResolvedValueOnce([{ id: 'link-1' }])
      .mockResolvedValueOnce([{ id: 'link-1', isRequired: null }]);
    const service = new CategoryAttributesService({ query } as unknown as DataSource);
    await service.create('category-1', { attributeDefinitionId: 'attribute-1', isRequired: true });
    await service.update('category-1', 'attribute-1', { isRequired: null });
    expect(String(query.mock.calls[0]?.[0])).toContain('ON CONFLICT (category_id, attribute_definition_id) DO NOTHING');
    expect(query.mock.calls[2]?.[1]).toEqual(['category-1', 'attribute-1', null]);
  });
});
