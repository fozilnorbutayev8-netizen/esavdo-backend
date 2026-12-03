import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SecurityModule } from '../auth/security.module.js';
import { RolesModule } from '../roles/roles.module.js';
import { CartController } from './cart.controller.js';
import { CartItem } from './cart-item.entity.js';
import { Cart } from './cart.entity.js';
import { CartService } from './cart.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([Cart, CartItem]), SecurityModule, RolesModule],
  controllers: [CartController],
  providers: [CartService],
  exports: [CartService],
})
export class CartModule {}
