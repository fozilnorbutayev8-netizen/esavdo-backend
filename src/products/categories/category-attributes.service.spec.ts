import { NotFoundException } from '@nestjs/common';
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

  it('returns public attributes for active categories using the active-only anchor', async () => {
    const query = vi.fn().mockResolvedValue([row('active-category', 0)]);
    const service = new CategoryAttributesService({ query } as unknown as DataSource);

    await expect(service.listPublicEffective('active-category', 'en'))
      .resolves.toMatchObject([{ key: 'color' }]);
    expect(String(query.mock.calls[0]?.[0])).toContain(
      'WHERE id = $1 AND is_active = true',
    );
    expect(String(query.mock.calls[0]?.[0])).toContain(
      'WHERE parent.is_active = true',
    );
    expect(query.mock.calls[0]?.[1]).toEqual(['active-category', 'en']);
  });

  it.each([
    ['inactive/archived', []],
    ['missing', []],
  ])('returns 404 instead of attributes for a %s category', async (_label, rows) => {
    const query = vi.fn().mockResolvedValueOnce(rows).mockResolvedValueOnce([]);
    const service = new CategoryAttributesService({ query } as unknown as DataSource);

    await expect(service.listPublicEffective('hidden-category'))
      .rejects.toBeInstanceOf(NotFoundException);
    expect(String(query.mock.calls[1]?.[0])).toContain(
      'WHERE id = $1 AND is_active = true',
    );
  });

  it('resets an explicit override to null and preserves existing values on duplicate attachment', async () => {
    let link: { id: string; isRequired: boolean | null } | undefined;
    const query = vi.fn(async (sql: string, parameters: unknown[]) => {
      if (sql.includes('WITH RECURSIVE category_chain')) return [{ id: 'category-1' }];
      if (sql.includes('FROM categories') && sql.includes('FOR UPDATE')) {
        return [{ id: 'category-1', parent_id: null, is_active: true }];
      }
      if (sql.includes('FROM attribute_definitions')) return [{ id: 'attribute-1' }];
      if (sql.includes('INSERT INTO category_attributes')) {
        link ??= { id: 'link-1', isRequired: parameters[2] as boolean | null };
        return [];
      }
      if (sql.includes('SELECT id FROM category_attributes')) return link ? [link] : [];
      if (sql.includes('UPDATE category_attributes')) {
        if (link) link.isRequired = parameters[2] as boolean | null;
        return [];
      }
      if (sql.includes('FROM category_attributes')) return link ? [{ ...link }] : [];
      throw new Error(`Unexpected query: ${sql}`);
    });
    const manager = { query };
    const transaction = async (callback: (executor: typeof manager) => Promise<unknown>) => callback(manager);
    const service = new CategoryAttributesService({ transaction } as unknown as DataSource);
    await service.create('category-1', { attributeDefinitionId: 'attribute-1', isRequired: true });
    await expect(service.create('category-1', { attributeDefinitionId: 'attribute-1', isRequired: false }))
      .resolves.toMatchObject({ isRequired: true });
    await expect(service.update('category-1', 'attribute-1', { isRequired: null }))
      .resolves.toMatchObject({ isRequired: null });
    expect(query.mock.calls.some(([sql]) => sql.includes('ON CONFLICT (category_id, attribute_definition_id) DO NOTHING'))).toBe(true);
    expect(query.mock.calls.find(([sql]) => sql.includes('UPDATE category_attributes'))?.[1])
      .toEqual(['category-1', 'attribute-1', null]);
  });
});
