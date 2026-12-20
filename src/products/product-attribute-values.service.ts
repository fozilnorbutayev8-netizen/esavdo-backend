import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AttributeType } from './categories/attribute-definition.entity.js';
import { CategoryAttributesService, EffectiveCategoryAttribute } from './categories/category-attributes.service.js';
import { ProductAttributeInputDto } from './dto/product-attribute-value.dto.js';
import { lockCategoryAncestors } from './categories/category-locking.js';

type DefinitionRow = { id: string; type: AttributeType; number_format: string | null };
type ExistingValueRow = { attribute_definition_id: string };

@Injectable()
export class ProductAttributeValuesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly categoryAttributes: CategoryAttributesService,
  ) {}

  async list(userId: string, productId: string) {
    const product = await this.requireOwnedProduct(this.dataSource, userId, productId, false);
    const rows = await this.dataSource.query(
      `SELECT value.id, definition.id AS attribute_definition_id, definition.key, definition.type,
        value.text_value, value.number_value, value.boolean_value,
        option.id AS option_id, option.code AS option_code,
        attribute_translation.locale, attribute_translation.name,
        option_translation.label AS option_label
       FROM product_attribute_values value
       JOIN attribute_definitions definition ON definition.id = value.attribute_definition_id
       LEFT JOIN attribute_translations attribute_translation
         ON attribute_translation.attribute_definition_id = definition.id AND attribute_translation.locale = 'uz-Latn'
       LEFT JOIN attribute_options option ON option.id = value.option_id
       LEFT JOIN attribute_option_translations option_translation
         ON option_translation.attribute_option_id = option.id AND option_translation.locale = 'uz-Latn'
       WHERE value.product_id = $1 AND value.is_archived = false ORDER BY definition.key`,
      [product.id],
    ) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: row.id,
      attributeDefinitionId: row.attribute_definition_id,
      key: row.key,
      type: row.type,
      name: row.name,
      value: row.type === AttributeType.SELECT
        ? { optionId: row.option_id, code: row.option_code, label: row.option_label }
        : row.type === AttributeType.TEXT ? row.text_value
          : row.type === AttributeType.NUMBER ? Number(row.number_value)
            : row.boolean_value,
    }));
  }

  async save(userId: string, productId: string, inputs: ProductAttributeInputDto[]) {
    return this.dataSource.transaction(async (manager) => {
      const product = await this.requireOwnedProduct(manager, userId, productId, true);
      if (product.status !== 'draft' && product.status !== 'rejected') {
        throw new ConflictException('Mahsulot moderatsiyada yoki tasdiqlangan; o‘zgarishlar revision orqali yuboriladi');
      }
      const effective = await this.categoryAttributes.listEffectiveIncludingHidden(product.category_id, manager);
      const values = this.validateInputs(inputs, effective, await this.getDefinitions(manager, inputs));
      await this.validateActiveOptions(manager, values);
      // The trigger takes FOR SHARE on attribute_definitions. Sorting these
      // writes makes its implicit locks deterministic across concurrent saves.
      values.sort((left, right) => left.attributeDefinitionId.localeCompare(right.attributeDefinitionId));
      for (const value of values) {
        await manager.query(
          `INSERT INTO product_attribute_values
           (product_id, attribute_definition_id, text_value, number_value, boolean_value, option_id)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (product_id, attribute_definition_id) DO UPDATE SET
             text_value = EXCLUDED.text_value, number_value = EXCLUDED.number_value,
             boolean_value = EXCLUDED.boolean_value, option_id = EXCLUDED.option_id,
             is_archived = false, updated_at = now()`,
          [product.id, value.attributeDefinitionId, value.textValue, value.numberValue,
            value.booleanValue, value.optionId],
        );
      }
      return this.listWithManager(manager, product.id);
    });
  }

  async validateRequired(productId: string, categoryId: string, manager: EntityManager): Promise<void> {
    const effective = await this.categoryAttributes.listEffectiveIncludingHidden(categoryId, manager);
    const allowedIds = new Set(effective.map((attribute) => attribute.attributeDefinitionId));
    const existing = await manager.query(
      `SELECT value.attribute_definition_id, definition.type,
        option.id AS option_id, option.attribute_definition_id AS option_definition_id, option.is_active AS option_active
       FROM product_attribute_values value
       JOIN attribute_definitions definition ON definition.id = value.attribute_definition_id
       LEFT JOIN attribute_options option ON option.id = value.option_id
       WHERE value.product_id = $1 AND value.is_archived = false`,
      [productId],
    ) as Array<ExistingValueRow & { type: AttributeType; option_id: string | null; option_definition_id: string | null; option_active: boolean | null }>;
    const existingIds = new Set(existing.map(({ attribute_definition_id }) => attribute_definition_id));
    for (const id of existingIds) {
      if (!allowedIds.has(id)) throw new BadRequestException('Mahsulotda kategoriyaga ruxsat etilmagan atribut qiymati bor');
      const effectiveAttribute = effective.find((attribute) => attribute.attributeDefinitionId === id);
      if (effectiveAttribute?.isHidden === true) throw new BadRequestException('Yashirilgan atribut qiymatini yuborib bo‘lmaydi');
    }
    if (existing.some((value) => value.type === AttributeType.SELECT &&
      (value.option_id === null || value.option_definition_id !== value.attribute_definition_id || value.option_active !== true))) {
      throw new BadRequestException('Mahsulotdagi select qiymati endi faol option emas');
    }
    const missing = effective.filter((attribute) => attribute.isRequired === true &&
      attribute.isHidden !== true && !existingIds.has(attribute.attributeDefinitionId));
    if (missing.length) {
      throw new BadRequestException(`Majburiy atributlar to‘ldirilmagan: ${missing.map(({ key }) => key).join(', ')}`);
    }
  }

  async normalizeSnapshotValues(
    manager: EntityManager,
    categoryId: string,
    inputs: ProductAttributeInputDto[],
  ): Promise<ProductAttributeInputDto[]> {
    const effective = await this.categoryAttributes.listEffectiveIncludingHidden(categoryId, manager);
    const definitions = await this.getDefinitions(manager, inputs);
    const values = this.validateInputs(inputs, effective, definitions);
    await this.validateActiveOptions(manager, values);
    const present = new Set(values.map(({ attributeDefinitionId }) => attributeDefinitionId));
    const missing = effective.filter((attribute) => attribute.isRequired === true &&
      attribute.isHidden !== true && !present.has(attribute.attributeDefinitionId));
    if (missing.length) {
      throw new BadRequestException(`Majburiy atributlar to‘ldirilmagan: ${missing.map(({ key }) => key).join(', ')}`);
    }
    return values.map((value) => value.optionId
      ? { attributeDefinitionId: value.attributeDefinitionId, optionId: value.optionId }
      : {
          attributeDefinitionId: value.attributeDefinitionId,
          value: definitions.get(value.attributeDefinitionId)?.type === AttributeType.NUMBER
            ? Number(value.numberValue)
            : value.textValue ?? value.booleanValue,
        });
  }

  private async requireOwnedProduct(
    executor: DataSource | EntityManager,
    userId: string,
    productId: string,
    lock: boolean,
  ): Promise<{ id: string; category_id: string; status: string }> {
    if (lock && executor instanceof EntityManager) {
      const discovery = await executor.query(
        `SELECT product.id, product.category_id, product.status, product.seller_id,
          seller.user_id, seller.id AS seller_profile_id
         FROM products product JOIN seller_profiles seller ON seller.id=product.seller_id
         WHERE product.id=$1 AND seller.user_id=$2`,
        [productId, userId],
      ) as Array<{ id: string; category_id: string; status: string; seller_id: string; user_id: string; seller_profile_id: string }>;
      if (!discovery[0]) throw new NotFoundException('Mahsulot topilmadi');
      const sellers = await executor.query(
        'SELECT id FROM seller_profiles WHERE id=$1 FOR UPDATE', [discovery[0].seller_profile_id],
      ) as Array<{ id: string }>;
      if (!sellers.length) throw new NotFoundException('Mahsulot topilmadi');
      await lockCategoryAncestors(executor, [discovery[0].category_id]);
      const locked = await executor.query(
        `SELECT product.id, product.category_id, product.status, product.seller_id, seller.user_id
         FROM products product JOIN seller_profiles seller ON seller.id=product.seller_id
         WHERE product.id=$1 AND seller.user_id=$2 FOR UPDATE OF product`,
        [productId, userId],
      ) as Array<{ id: string; category_id: string; status: string; seller_id: string; user_id: string }>;
      if (!locked[0]) throw new NotFoundException('Mahsulot topilmadi');
      if (locked[0].category_id !== discovery[0].category_id || locked[0].seller_id !== discovery[0].seller_id) {
        throw new ConflictException('Mahsulot yoki kategoriya parallel o‘zgardi; qayta urinib ko‘ring');
      }
      return locked[0];
    }
    const rows = await executor.query(
      `SELECT product.id, product.category_id, product.status FROM products product
       JOIN seller_profiles seller ON seller.id = product.seller_id
       WHERE product.id = $1 AND seller.user_id = $2${lock ? ' FOR UPDATE OF product' : ''}`,
      [productId, userId],
    ) as Array<{ id: string; category_id: string; status: string }>;
    if (!rows[0]) throw new NotFoundException('Mahsulot topilmadi');
    return rows[0];
  }

  private async getDefinitions(manager: EntityManager, inputs: ProductAttributeInputDto[]) {
    const ids = [...new Set(inputs.map(({ attributeDefinitionId }) => attributeDefinitionId))];
    if (!ids.length) return new Map<string, DefinitionRow>();
    const rows = await manager.query(
      'SELECT id, type, number_format FROM attribute_definitions WHERE id = ANY($1::uuid[]) ORDER BY id FOR SHARE',
      [[...new Set(ids)].sort()],
    ) as DefinitionRow[];
    return new Map(rows.map((row) => [row.id, row]));
  }

  private validateInputs(
    inputs: ProductAttributeInputDto[],
    effective: EffectiveCategoryAttribute[],
    definitions: Map<string, DefinitionRow>,
  ) {
    const allowed = new Map(effective.map((attribute) => [attribute.attributeDefinitionId, attribute]));
    const seen = new Set<string>();
    return inputs.map((input) => {
      if (seen.has(input.attributeDefinitionId)) throw new ConflictException('Bitta atribut takroran yuborildi');
      seen.add(input.attributeDefinitionId);
      const categoryAttribute = allowed.get(input.attributeDefinitionId);
      if (!categoryAttribute) throw new BadRequestException('Atribut ushbu kategoriya uchun ruxsat etilmagan');
      if (categoryAttribute.isHidden === true) throw new ForbiddenException('Yashirilgan atributga qiymat berib bo‘lmaydi');
      const definition = definitions.get(input.attributeDefinitionId);
      if (!definition) throw new NotFoundException('Atribut ta’rifi topilmadi');
      const result = {
        attributeDefinitionId: input.attributeDefinitionId,
        textValue: null as string | null,
        numberValue: null as string | null,
        booleanValue: null as boolean | null,
        optionId: null as string | null,
      };
      switch (definition.type) {
        case AttributeType.TEXT:
          if (typeof input.value !== 'string' || input.optionId !== undefined) this.invalidType();
          result.textValue = input.value;
          break;
        case AttributeType.NUMBER:
          if (typeof input.value !== 'number' || !Number.isFinite(input.value) || input.optionId !== undefined ||
            (definition.number_format === 'integer' && !Number.isSafeInteger(input.value))) this.invalidType();
          result.numberValue = String(input.value);
          break;
        case AttributeType.BOOLEAN:
          if (typeof input.value !== 'boolean' || input.optionId !== undefined) this.invalidType();
          result.booleanValue = input.value;
          break;
        case AttributeType.SELECT:
          if (input.value !== undefined || !input.optionId) this.invalidType();
          result.optionId = input.optionId;
          break;
      }
      return result;
    });
  }

  private invalidType(): never {
    throw new BadRequestException('Qiymat turi atribut turiga mos emas');
  }

  private async validateActiveOptions(
    manager: EntityManager,
    values: ReturnType<ProductAttributeValuesService['validateInputs']>,
  ): Promise<void> {
    const optionIds = values.flatMap(({ optionId }) => optionId ? [optionId] : []);
    if (!optionIds.length) return;
    const options = await manager.query(
      `SELECT id, attribute_definition_id FROM attribute_options
       WHERE id = ANY($1::uuid[]) AND is_active = true ORDER BY id FOR SHARE`,
      [[...new Set(optionIds)].sort()],
    ) as Array<{ id: string; attribute_definition_id: string }>;
    const activeOptions = new Map(options.map((option) => [option.id, option.attribute_definition_id]));
    for (const value of values) {
      if (value.optionId && activeOptions.get(value.optionId) !== value.attributeDefinitionId) {
        throw new BadRequestException('Tanlangan qiymat atributga tegishli faol option bo‘lishi kerak');
      }
    }
  }

  private async listWithManager(manager: EntityManager, productId: string) {
    const rows = await manager.query(
      `SELECT value.id, definition.id AS attribute_definition_id, definition.key, definition.type,
        value.text_value, value.number_value, value.boolean_value, option.id AS option_id,
        option.code AS option_code
       FROM product_attribute_values value
       JOIN attribute_definitions definition ON definition.id = value.attribute_definition_id
       LEFT JOIN attribute_options option ON option.id = value.option_id
       WHERE value.product_id = $1 AND value.is_archived = false ORDER BY definition.key`,
      [productId],
    ) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: row.id, attributeDefinitionId: row.attribute_definition_id,
      key: row.key, type: row.type,
      value: row.type === AttributeType.SELECT ? { optionId: row.option_id, code: row.option_code }
        : row.type === AttributeType.TEXT ? row.text_value
          : row.type === AttributeType.NUMBER ? Number(row.number_value) : row.boolean_value,
    }));
  }
}
