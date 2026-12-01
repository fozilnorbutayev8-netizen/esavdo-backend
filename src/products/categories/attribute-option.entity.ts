import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  RelationId,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { AttributeDefinition } from './attribute-definition.entity.js';
import { AttributeOptionTranslation } from './attribute-option-translation.entity.js';

@Entity('attribute_options')
@Unique('UQ_attribute_options_definition_code', [
  'attributeDefinition',
  'code',
])
@Index('IDX_attribute_options_definition_sort', [
  'attributeDefinition',
  'sortOrder',
])
@Check('CHK_attribute_options_code_not_blank', 'length(trim("code")) > 0')
@Check('CHK_attribute_options_sort_order', '"sort_order" >= 0')
export class AttributeOption {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(
    () => AttributeDefinition,
    (attribute) => attribute.options,
    { nullable: false, onDelete: 'RESTRICT' },
  )
  @JoinColumn({ name: 'attribute_definition_id', referencedColumnName: 'id' })
  attributeDefinition: Relation<AttributeDefinition>;

  @RelationId((option: AttributeOption) => option.attributeDefinition)
  attributeDefinitionId: string;

  @Column({ type: 'varchar', length: 100 })
  code: string;

  @Column({ name: 'sort_order', type: 'integer', default: 0 })
  sortOrder: number;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @OneToMany(
    () => AttributeOptionTranslation,
    (translation) => translation.attributeOption,
  )
  translations: Relation<AttributeOptionTranslation[]>;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
