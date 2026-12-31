import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ParentOrder } from './parent-order.entity.js';

@Module({
  imports: [TypeOrmModule.forFeature([ParentOrder])],
  exports: [TypeOrmModule],
})
export class OrdersModule {}
