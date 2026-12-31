import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { INVENTORY_RESERVATION_ENTITIES } from './inventory-reservation.entity.js';
import { InventoryReservationReader } from './inventory-reservation.reader.js';

@Module({
  imports: [TypeOrmModule.forFeature(INVENTORY_RESERVATION_ENTITIES)],
  providers: [InventoryReservationReader],
  exports: [InventoryReservationReader],
})
export class InventoryReservationsModule {}
