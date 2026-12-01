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
import { Category } from './category.entity.js';
import { CategoryLocale } from './category-locale.js';

@Entity('category_translations')
@Unique('UQ_category_translations_category_locale', [
  'category',
  'locale',
])
@Check(
  'CHK_category_translations_locale',
  '"locale" IN (\'uz-Latn\', \'uz-Cyrl\', \'ru\', \'en\')',
)
@Check(
  'CHK_category_translations_name_not_blank',
  'length(trim("name")) > 0',
)
export class CategoryTranslation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Category, (category) => category.translations, {
    nullable: false,
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'category_id', referencedColumnName: 'id' })
  category: Relation<Category>;

  @RelationId((translation: CategoryTranslation) => translation.category)
  categoryId: string;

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
