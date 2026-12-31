import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { INVENTORY_RESERVATION_ENTITIES } from './inventory-reservation.entity.js';
import { InventoryReservationService } from './inventory-reservation.service.js';
import { InventoryReservationReader } from './inventory-reservation.reader.js';

@Module({
  imports: [TypeOrmModule.forFeature(INVENTORY_RESERVATION_ENTITIES)],
  providers: [InventoryReservationReader, InventoryReservationService],
  exports: [InventoryReservationReader, InventoryReservationService],
})
export class InventoryReservationsModule {}
