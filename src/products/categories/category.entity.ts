import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  RelationId,
  UpdateDateColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { CategoryTranslation } from './category-translation.entity.js';

@Entity('categories')
@Index('IDX_categories_parent_id', ['parent'])
@Index('IDX_categories_active_sort_order', ['isActive', 'sortOrder'])
export class Category {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Category, (category) => category.children, {
    nullable: true,
    onDelete: 'RESTRICT',
  })
  @JoinColumn({ name: 'parent_id', referencedColumnName: 'id' })
  parent: Relation<Category> | null;

  @RelationId((category: Category) => category.parent)
  parentId: string | null;

  @OneToMany(() => Category, (category) => category.parent)
  children: Relation<Category[]>;

  @Column({ name: 'sort_order', type: 'integer', default: 0 })
  sortOrder: number;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @OneToMany(
    () => CategoryTranslation,
    (translation) => translation.category,
  )
  translations: Relation<CategoryTranslation[]>;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
