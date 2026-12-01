import { getMetadataArgsStorage } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { AttributeDefinition, AttributeType } from './attribute-definition.entity.js';
import { AttributeTranslation } from './attribute-translation.entity.js';
import { AttributeOption } from './attribute-option.entity.js';
import { AttributeOptionTranslation } from './attribute-option-translation.entity.js';

describe('Attribute entity mappings', () => {
  it('defines immutable-key-style attribute types and variant constraints', () => {
    const metadata = getMetadataArgsStorage();
    const keyColumn = metadata.columns.find(
      (item) => item.target === AttributeDefinition && item.propertyName === 'key',
    );
    const typeColumn = metadata.columns.find(
      (item) => item.target === AttributeDefinition && item.propertyName === 'type',
    );
    const variantColumn = metadata.columns.find(
      (item) => item.target === AttributeDefinition && item.propertyName === 'isVariant',
    );

    expect(keyColumn?.options.unique).toBe(true);
    expect(typeColumn?.options.type).toBe('varchar');
    expect(variantColumn?.options.default).toBe(false);
    expect(Object.values(AttributeType)).toEqual([
      'text',
      'number',
      'select',
      'boolean',
    ]);
  });

  it('defines translation and option relations with cascade/restrict delete behavior', () => {
    const metadata = getMetadataArgsStorage();

    const definitionTranslationRelation = metadata.relations.find(
      (item) =>
        item.target === AttributeTranslation
        && item.propertyName === 'attributeDefinition',
    );
    const optionRelation = metadata.relations.find(
      (item) =>
        item.target === AttributeOption
        && item.propertyName === 'attributeDefinition',
    );
    const optionTranslationRelation = metadata.relations.find(
      (item) =>
        item.target === AttributeOptionTranslation
        && item.propertyName === 'attributeOption',
    );

    expect(definitionTranslationRelation?.options.onDelete).toBe('CASCADE');
    expect(optionRelation?.options.onDelete).toBe('RESTRICT');
    expect(optionTranslationRelation?.options.onDelete).toBe('CASCADE');
  });

  it('defines four-locale unique and content constraints', () => {
    const metadata = getMetadataArgsStorage();

    const definitionUnique = metadata.uniques.find(
      (item) => item.name === 'UQ_attribute_translations_definition_locale',
    );
    const optionUnique = metadata.uniques.find(
      (item) => item.name === 'UQ_attribute_option_translations_option_locale',
    );
    const optionCodeUnique = metadata.uniques.find(
      (item) => item.name === 'UQ_attribute_options_definition_code',
    );

    expect(definitionUnique?.columns).toHaveLength(2);
    expect(optionUnique?.columns).toHaveLength(2);
    expect(optionCodeUnique?.columns).toHaveLength(2);

    const localeChecks = metadata.checks
      .filter((item) =>
        item.name === 'CHK_attribute_translations_locale'
        || item.name === 'CHK_attribute_option_translations_locale',
      )
      .map((item) => item.expression);
    expect(localeChecks).toHaveLength(2);
    expect(localeChecks.every((expression) => expression?.includes("'uz-Latn', 'uz-Cyrl', 'ru', 'en'"))).toBe(true);
  });
});
