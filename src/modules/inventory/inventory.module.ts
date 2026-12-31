import { Module } from '@nestjs/common';
import { InventoryReservationsModule } from './reservations/inventory-reservations.module.js';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SecurityModule } from '../auth/security.module.js';
import { RolesModule } from '../roles/roles.module.js';
import { SellersModule } from '../sellers/sellers.module.js';
import { ProductVariant } from '../../products/product-variant.entity.js';
import { SellerProfile } from '../sellers/seller-profile.entity.js';
import { InventoryMovement } from './inventory-movement.entity.js';
import { WarehouseInventory } from './warehouse-inventory.entity.js';
import { Warehouse } from './warehouse.entity.js';
import { AdminWarehousesController } from './admin-inventory.controller.js';
import { InventoryService } from './inventory.service.js';
import { SellerWarehousesController } from './seller-warehouses.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([Warehouse, WarehouseInventory, InventoryMovement, ProductVariant, SellerProfile]), SecurityModule, RolesModule, SellersModule, InventoryReservationsModule],
  controllers: [SellerWarehousesController, AdminWarehousesController],
  providers: [InventoryService],
  exports: [InventoryService, InventoryReservationsModule],
})
export class InventoryModule {}
