import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ParentOrder } from './parent-order.entity.js';
import { SellerOrder } from './seller-order.entity.js';
import { OrderItem } from './order-item.entity.js';
import { OrderProjectionService } from './order-projection.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([ParentOrder, SellerOrder, OrderItem])],
  providers: [OrderProjectionService],
  exports: [TypeOrmModule, OrderProjectionService],
})
export class OrdersModule {}
