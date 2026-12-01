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
import { AttributeOption } from './attribute-option.entity.js';
import { CategoryLocale } from './category-locale.js';

@Entity('attribute_option_translations')
@Unique('UQ_attribute_option_translations_option_locale', [
  'attributeOption',
  'locale',
])
@Check(
  'CHK_attribute_option_translations_locale',
  '"locale" IN (\'uz-Latn\', \'uz-Cyrl\', \'ru\', \'en\')',
)
@Check(
  'CHK_attribute_option_translations_label_not_blank',
  'length(trim("label")) > 0',
)
export class AttributeOptionTranslation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(
    () => AttributeOption,
    (option) => option.translations,
    { nullable: false, onDelete: 'CASCADE' },
  )
  @JoinColumn({ name: 'attribute_option_id', referencedColumnName: 'id' })
  attributeOption: Relation<AttributeOption>;

  @RelationId(
    (translation: AttributeOptionTranslation) => translation.attributeOption,
  )
  attributeOptionId: string;

  @Column({ name: 'locale', type: 'varchar', length: 7 })
  locale: CategoryLocale;

  @Column({ type: 'text' })
  label: string;

  @Column({ name: 'description', type: 'text', nullable: true })
  description: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
