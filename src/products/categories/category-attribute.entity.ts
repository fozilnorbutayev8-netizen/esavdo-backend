import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  RelationId,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { AttributeDefinition } from './attribute-definition.entity.js';
import { Category } from './category.entity.js';

@Entity('category_attributes')
@Unique('UQ_category_attributes_category_definition', ['category', 'attributeDefinition'])
@Index('IDX_category_attributes_definition', ['attributeDefinition'])
@Check('CHK_category_attributes_sort_order', '"sort_order" IS NULL OR "sort_order" >= 0')
@Check('CHK_category_attributes_usage', '"usage" IS NULL OR length(trim("usage")) > 0')
export class CategoryAttribute {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Category, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'category_id', referencedColumnName: 'id' })
  category: Relation<Category>;

  @RelationId((row: CategoryAttribute) => row.category)
  categoryId: string;

  @ManyToOne(() => AttributeDefinition, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'attribute_definition_id', referencedColumnName: 'id' })
  attributeDefinition: Relation<AttributeDefinition>;

  @RelationId((row: CategoryAttribute) => row.attributeDefinition)
  attributeDefinitionId: string;

  @Column({ name: 'is_required', type: 'boolean', nullable: true })
  isRequired: boolean | null;

  @Column({ name: 'is_visible', type: 'boolean', nullable: true })
  isVisible: boolean | null;

  @Column({ name: 'is_variant', type: 'boolean', nullable: true })
  isVariant: boolean | null;

  @Column({ name: 'sort_order', type: 'integer', nullable: true })
  sortOrder: number | null;

  @Column({ name: 'usage', type: 'varchar', length: 32, nullable: true })
  usage: string | null;

  // NULL means no local hide/unhide directive; explicit false restores visibility.
  @Column({ name: 'is_hidden', type: 'boolean', nullable: true })
  isHidden: boolean | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
