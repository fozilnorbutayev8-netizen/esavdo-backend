import { Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import type { CreateCategoryAttributeDto, UpdateCategoryAttributeDto } from './dto/category-attribute.dto.js';
import { lockCategoryAncestors } from './category-locking.js';

type ChainRow = {
  category_id: string;
  depth: number;
  attribute_definition_id: string;
  key: string;
  type: string;
  number_format: string | null;
  unit: string | null;
  is_required: boolean | null;
  is_visible: boolean | null;
  is_variant: boolean | null;
  sort_order: number | null;
  usage: string | null;
  is_hidden: boolean | null;
  locale: string | null;
  name: string | null;
  description: string | null;
};

export interface EffectiveCategoryAttribute {
  attributeDefinitionId: string;
  key: string;
  type: string;
  numberFormat: string | null;
  unit: string | null;
  translation: { locale: string; name: string | null; description: string | null } | null;
  isRequired: boolean | null;
  isVisible: boolean | null;
  isVariant: boolean | null;
  sortOrder: number | null;
  usage: string | null;
  isHidden: boolean | null;
}

const OVERRIDES = ['isRequired', 'isVisible', 'isVariant', 'sortOrder', 'usage', 'isHidden'] as const;

@Injectable()
export class CategoryAttributesService {
  constructor(private readonly dataSource: DataSource) {}

  async listEffective(categoryId: string, locale = 'uz-Latn') {
    const attributes = await this.resolveEffective(categoryId, locale);
    return attributes.filter((item) => item.isHidden !== true);
  }

  async listPublicEffective(categoryId: string, locale = 'uz-Latn') {
    const attributes = await this.resolveEffective(
      categoryId,
      locale,
      undefined,
      true,
    );
    return attributes.filter((item) => item.isHidden !== true);
  }

  async listEffectiveIncludingHidden(
    categoryId: string,
    manager?: EntityManager,
  ): Promise<EffectiveCategoryAttribute[]> {
    return this.resolveEffective(categoryId, 'uz-Latn', manager);
  }

  private async resolveEffective(
    categoryId: string,
    locale: string,
    manager?: EntityManager,
    requireActiveCategory = false,
  ): Promise<EffectiveCategoryAttribute[]> {
    const query = manager ? manager.query.bind(manager) : this.dataSource.query.bind(this.dataSource);
    const categoryPredicate = requireActiveCategory
      ? 'WHERE id = $1 AND is_active = true'
      : 'WHERE id = $1';
    const parentPredicate = requireActiveCategory
      ? 'WHERE parent.is_active = true'
      : '';
    const rows = (await query(
      `WITH RECURSIVE category_chain(category_id, parent_id, depth) AS (
         SELECT id, parent_id, 0 AS depth FROM categories ${categoryPredicate}
         UNION ALL
         SELECT parent.id, parent.parent_id, child.depth + 1
         FROM categories parent JOIN category_chain child ON child.parent_id = parent.id
         ${parentPredicate}
       )
       SELECT chain.category_id, chain.depth, definition.id AS attribute_definition_id,
         definition.key, definition.type, definition.number_format, definition.unit,
         link.is_required, link.is_visible, link.is_variant, link.sort_order, link.usage, link.is_hidden,
         translation.locale, translation.name, translation.description
       FROM category_chain chain
       JOIN category_attributes link ON link.category_id = chain.category_id
       JOIN attribute_definitions definition ON definition.id = link.attribute_definition_id
       LEFT JOIN attribute_translations translation
         ON translation.attribute_definition_id = definition.id AND translation.locale = $2
       ORDER BY chain.depth DESC, definition.key ASC`,
      [categoryId, locale],
    )) as ChainRow[];
    if (!rows.length) {
      const category = await query(
        `SELECT id FROM categories ${categoryPredicate}`,
        [categoryId],
      );
      if (!category.length) throw new NotFoundException('Kategoriya topilmadi');
    }

    const result = new Map<string, EffectiveCategoryAttribute>();
    for (const row of rows) {
      const current = result.get(row.attribute_definition_id) ?? {
        attributeDefinitionId: row.attribute_definition_id,
        key: row.key,
        type: row.type,
        numberFormat: row.number_format,
        unit: row.unit,
        translation: row.locale ? { locale: row.locale, name: row.name, description: row.description } : null,
        isRequired: null,
        isVisible: null,
        isVariant: null,
        sortOrder: null,
        usage: null,
        isHidden: null,
      };
      const props = [
        ['isRequired', row.is_required], ['isVisible', row.is_visible],
        ['isVariant', row.is_variant], ['sortOrder', row.sort_order],
        ['usage', row.usage], ['isHidden', row.is_hidden],
      ] as const;
      for (const [property, value] of props) {
        if (value !== null) (current as unknown as Record<string, unknown>)[property] = value;
      }
      result.set(row.attribute_definition_id, current);
    }
    return [...result.values()];
  }

  async create(categoryId: string, input: CreateCategoryAttributeDto) {
    const values = this.values(input);
    return this.dataSource.transaction(async (manager) => {
      await lockCategoryAncestors(manager, [categoryId]);
      const definitions = await manager.query(
        'SELECT id FROM attribute_definitions WHERE id=$1 FOR SHARE', [input.attributeDefinitionId],
      );
      if (!definitions.length) throw new NotFoundException('Atribut ta’rifi topilmadi');
      await manager.query(
        `INSERT INTO category_attributes
         (category_id, attribute_definition_id, is_required, is_visible, is_variant, sort_order, usage, is_hidden)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (category_id, attribute_definition_id) DO NOTHING`,
        [categoryId, input.attributeDefinitionId, ...values],
      );
      return this.getLocal(categoryId, input.attributeDefinitionId, manager);
    });
  }

  async update(categoryId: string, attributeId: string, input: UpdateCategoryAttributeDto) {
    const setParts: string[] = [];
    const parameters: unknown[] = [categoryId, attributeId];
    const columnNames: Record<(typeof OVERRIDES)[number], string> = {
      isRequired: 'is_required', isVisible: 'is_visible', isVariant: 'is_variant',
      sortOrder: 'sort_order', usage: 'usage', isHidden: 'is_hidden',
    };
    for (const field of OVERRIDES) {
      if (Object.hasOwn(input, field)) {
        parameters.push(input[field] ?? null);
        setParts.push(`"${columnNames[field]}" = $${parameters.length}`);
      }
    }
    return this.dataSource.transaction(async (manager) => {
      await lockCategoryAncestors(manager, [categoryId]);
      const rows = await manager.query(
        `SELECT id FROM category_attributes WHERE category_id=$1 AND attribute_definition_id=$2
         ORDER BY id FOR UPDATE`, [categoryId, attributeId],
      );
      if (!rows.length) throw new NotFoundException('Kategoriya atributi topilmadi');
      if (setParts.length) {
        setParts.push('"updated_at" = now()');
        await manager.query(
          `UPDATE category_attributes SET ${setParts.join(', ')} WHERE category_id = $1 AND attribute_definition_id = $2`,
          parameters,
        );
      }
      return this.getLocal(categoryId, attributeId, manager);
    });
  }

  async remove(categoryId: string, attributeId: string) {
    return this.dataSource.transaction(async (manager) => {
      await lockCategoryAncestors(manager, [categoryId]);
      const result = await manager.query(
        'DELETE FROM category_attributes WHERE category_id = $1 AND attribute_definition_id = $2 RETURNING id',
        [categoryId, attributeId],
      );
      if (!result.length) throw new NotFoundException('Kategoriya atributi topilmadi');
      return { success: true };
    });
  }

  private values(input: CreateCategoryAttributeDto): unknown[] {
    return [input.isRequired ?? null, input.isVisible ?? null, input.isVariant ?? null,
      input.sortOrder ?? null, input.usage ?? null, input.isHidden ?? null];
  }

  private async getLocal(categoryId: string, attributeId: string, manager?: EntityManager) {
    const executor = manager ?? this.dataSource.manager;
    const rows = await executor.query(
      `SELECT id, category_id AS "categoryId", attribute_definition_id AS "attributeDefinitionId",
        is_required AS "isRequired", is_visible AS "isVisible", is_variant AS "isVariant",
        sort_order AS "sortOrder", usage, is_hidden AS "isHidden"
       FROM category_attributes WHERE category_id = $1 AND attribute_definition_id = $2`,
      [categoryId, attributeId],
    );
    if (!rows.length) throw new NotFoundException('Kategoriya atributi topilmadi');
    return rows[0];
  }
}
