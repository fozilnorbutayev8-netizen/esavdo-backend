import {
  Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne,
  PrimaryGeneratedColumn, RelationId, Unique, UpdateDateColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { AttributeDefinition } from './categories/attribute-definition.entity.js';
import { AttributeOption } from './categories/attribute-option.entity.js';
import { Product } from './product.entity.js';

@Entity('product_attribute_values')
@Unique('UQ_product_attribute_values_product_definition', ['product', 'attributeDefinition'])
@Index('IDX_product_attribute_values_definition', ['attributeDefinition'])
@Index('IDX_product_attribute_values_option', ['option'])
@Check(
  'CHK_product_attribute_values_one_value',
  '(("text_value" IS NOT NULL)::integer + ("number_value" IS NOT NULL)::integer + ("boolean_value" IS NOT NULL)::integer + ("option_id" IS NOT NULL)::integer) = 1',
)
export class ProductAttributeValue {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Product, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'product_id', referencedColumnName: 'id' })
  product: Relation<Product>;

  @RelationId((row: ProductAttributeValue) => row.product)
  productId: string;

  @ManyToOne(() => AttributeDefinition, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'attribute_definition_id', referencedColumnName: 'id' })
  attributeDefinition: Relation<AttributeDefinition>;

  @RelationId((row: ProductAttributeValue) => row.attributeDefinition)
  attributeDefinitionId: string;

  @Column({ name: 'text_value', type: 'text', nullable: true })
  textValue: string | null;

  @Column({ name: 'number_value', type: 'numeric', nullable: true })
  numberValue: string | null;

  @Column({ name: 'boolean_value', type: 'boolean', nullable: true })
  booleanValue: boolean | null;

  @Column({ name: 'is_archived', type: 'boolean', default: false })
  isArchived: boolean;

  @ManyToOne(() => AttributeOption, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'option_id', referencedColumnName: 'id' })
  option: Relation<AttributeOption> | null;

  @RelationId((row: ProductAttributeValue) => row.option)
  optionId: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
