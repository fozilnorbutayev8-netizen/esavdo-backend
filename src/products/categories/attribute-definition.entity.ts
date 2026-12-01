import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { AttributeTranslation } from './attribute-translation.entity.js';
import { AttributeOption } from './attribute-option.entity.js';

export enum AttributeType {
  TEXT = 'text',
  NUMBER = 'number',
  SELECT = 'select',
  BOOLEAN = 'boolean',
}

export enum AttributeNumberFormat {
  INTEGER = 'integer',
  DECIMAL = 'decimal',
}

@Entity('attribute_definitions')
@Index('IDX_attribute_definitions_type', ['type'])
@Check(
  'CHK_attribute_definitions_key_format',
  'length(trim("key")) > 0',
)
@Check(
  'CHK_attribute_definitions_type',
  '"type" IN (\'text\', \'number\', \'select\', \'boolean\')',
)
@Check(
  'CHK_attribute_definitions_number_format',
  '"number_format" IS NULL OR "number_format" IN (\'integer\', \'decimal\')',
)
@Check(
  'CHK_attribute_definitions_variant_select',
  'NOT "is_variant" OR "type" = \'select\'',
)
export class AttributeDefinition {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100, unique: true })
  key: string;

  @Column({ type: 'varchar', length: 16 })
  type: AttributeType;

  @Column({
    name: 'number_format',
    type: 'varchar',
    length: 16,
    nullable: true,
  })
  numberFormat: AttributeNumberFormat | null;

  @Column({ type: 'varchar', length: 32, nullable: true })
  unit: string | null;

  @Column({ name: 'is_variant', type: 'boolean', default: false })
  isVariant: boolean;

  @OneToMany(
    () => AttributeTranslation,
    (translation) => translation.attributeDefinition,
  )
  translations: Relation<AttributeTranslation[]>;

  @OneToMany(() => AttributeOption, (option) => option.attributeDefinition)
  options: Relation<AttributeOption[]>;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
