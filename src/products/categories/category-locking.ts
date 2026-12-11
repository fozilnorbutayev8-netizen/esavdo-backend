import { ConflictException, NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

type CategoryLockRow = {
  id: string;
  parent_id: string | null;
  is_active: boolean;
};

/**
 * Category hierarchy is a lock class before Product. Discover first, acquire
 * each Category row in canonical UUID order, then rediscover to reject a
 * concurrent reparent instead of silently validating against a stale chain.
 * Product's category FK takes an implicit KEY SHARE lock; explicit Category
 * locks must therefore precede Product locks. FK checks, unique-index conflict
 * waits, triggers, and cascades still acquire database locks, so writers that
 * reach those constraints must already own every earlier class in the protocol.
 */
export async function lockCategoryAncestors(
  manager: EntityManager,
  rootCategoryIds: string[],
  requireActive = false,
): Promise<Map<string, boolean>> {
  const roots = [...new Set(rootCategoryIds.map((id) => id.toLowerCase()))].sort();
  if (!roots.length) return new Map();

  const discovered = await discoverAncestorIds(manager, roots);
  if (!discovered.length) throw new NotFoundException('Kategoriya topilmadi');

  const rows = await manager.query(
    `SELECT id, parent_id, is_active FROM categories
     WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
    [discovered],
  ) as CategoryLockRow[];
  const lockedIds = rows.map((row) => row.id.toLowerCase()).sort();
  if (roots.some((root) => !lockedIds.includes(root))) throw new NotFoundException('Kategoriya topilmadi');
  if (lockedIds.length !== discovered.length || lockedIds.some((id, index) => id !== discovered[index])) {
    throw new ConflictException('Kategoriya daraxti parallel o‘zgardi; qayta urinib ko‘ring');
  }

  const current = await discoverAncestorIds(manager, roots);
  if (current.length !== discovered.length || current.some((id, index) => id !== discovered[index])) {
    throw new ConflictException('Kategoriya daraxti parallel o‘zgardi; qayta urinib ko‘ring');
  }
  if (requireActive && rows.some((row) => !row.is_active)) {
    throw new ConflictException('Faol bo‘lmagan kategoriya yoki ota kategoriya mavjud');
  }
  return new Map(rows.map((row) => [row.id.toLowerCase(), row.is_active]));
}

/** Caller must already hold the Category/ancestor locks. */
export async function lockCategoryAttributeConfiguration(
  manager: EntityManager,
  lockedCategoryIds: string[],
  additionalDefinitionIds: string[] = [],
  optionIds: string[] = [],
): Promise<void> {
  const categoryIds = [...new Set(lockedCategoryIds.map((id) => id.toLowerCase()))].sort();
  if (!categoryIds.length) return;

  const links = await manager.query(
    `SELECT id, category_id, attribute_definition_id FROM category_attributes
     WHERE category_id = ANY($1::uuid[])
     ORDER BY category_id, attribute_definition_id, id FOR UPDATE`,
    [categoryIds],
  ) as Array<{ attribute_definition_id: string }>;
  const definitionIds = [...new Set([
    ...links.map((row) => row.attribute_definition_id.toLowerCase()),
    ...additionalDefinitionIds.map((id) => id.toLowerCase()),
  ])].sort();
  if (definitionIds.length) {
    await manager.query(
      `SELECT id FROM attribute_definitions WHERE id = ANY($1::uuid[])
       ORDER BY id FOR SHARE`,
      [definitionIds],
    );
  }
  const optionValues = [...new Set(optionIds.map((id) => id.toLowerCase()))].sort();
  if (optionValues.length) {
    await manager.query(
      `SELECT id FROM attribute_options WHERE id = ANY($1::uuid[])
       ORDER BY id FOR SHARE`,
      [optionValues],
    );
  }
}

export async function discoverAncestorIds(
  manager: Pick<EntityManager, 'query'>,
  rootCategoryIds: string[],
): Promise<string[]> {
  if (!rootCategoryIds.length) return [];
  const rows = await manager.query(
    `WITH RECURSIVE category_chain(id, parent_id) AS (
       SELECT id, parent_id FROM categories WHERE id = ANY($1::uuid[])
       UNION
       SELECT parent.id, parent.parent_id
       FROM categories parent JOIN category_chain child ON child.parent_id = parent.id
     )
     SELECT id FROM category_chain ORDER BY id`,
    [rootCategoryIds],
  ) as Array<{ id: string }>;
  return rows.map((row) => row.id.toLowerCase());
}
