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
  UpdateDateColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { ProductVariant } from '../../products/product-variant.entity.js';
import { Cart } from './cart.entity.js';

@Entity('cart_items')
@Index('UQ_cart_items_cart_variant', ['cart', 'variant'], { unique: true })
@Index('IDX_cart_items_variant_id', ['variant'])
@Check('CHK_cart_items_quantity', '"quantity" >= 1 AND "quantity" <= 99')
export class CartItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Cart, (cart) => cart.items, {
    nullable: false,
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'cart_id', referencedColumnName: 'id' })
  cart: Relation<Cart>;

  @RelationId((item: CartItem) => item.cart)
  cartId: string;

  @ManyToOne(() => ProductVariant, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'variant_id', referencedColumnName: 'id' })
  variant: Relation<ProductVariant>;

  @RelationId((item: CartItem) => item.variant)
  variantId: string;

  @Column({ name: 'quantity', type: 'integer' })
  quantity: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
