import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  RelationId,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { AttributeDefinition } from './attribute-definition.entity.js';
import { CategoryLocale } from './category-locale.js';

@Entity('attribute_translations')
@Unique('UQ_attribute_translations_definition_locale', [
  'attributeDefinition',
  'locale',
])
@Check(
  'CHK_attribute_translations_locale',
  '"locale" IN (\'uz-Latn\', \'uz-Cyrl\', \'ru\', \'en\')',
)
@Check(
  'CHK_attribute_translations_name_not_blank',
  'length(trim("name")) > 0',
)
export class AttributeTranslation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(
    () => AttributeDefinition,
    (attribute) => attribute.translations,
    { nullable: false, onDelete: 'CASCADE' },
  )
  @JoinColumn({ name: 'attribute_definition_id', referencedColumnName: 'id' })
  attributeDefinition: Relation<AttributeDefinition>;

  @RelationId(
    (translation: AttributeTranslation) => translation.attributeDefinition,
  )
  attributeDefinitionId: string;

  @Column({ name: 'locale', type: 'varchar', length: 7 })
  locale: CategoryLocale;

  @Column({ name: 'name', type: 'text' })
  name: string;

  @Column({ name: 'description', type: 'text', nullable: true })
  description: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
