import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { PermissionsGuard } from '../roles/permissions.guard.js';
import { Permissions, Roles } from '../roles/roles.decorator.js';
import { RolesGuard } from '../roles/roles.guard.js';
import { AdminUpdateWarehouseDto, InventoryListQueryDto } from './dto/warehouse.dto.js';
import { InventoryService } from './inventory.service.js';

@Controller('admin/warehouses')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles('admin')
export class AdminWarehousesController {
  constructor(private readonly inventory: InventoryService) {}

  @Get()
  @Permissions('warehouses.admin.manage')
  list(@Query() query: InventoryListQueryDto) { return this.inventory.adminListWarehouses(query); }

  @Get('inventory')
  @Permissions('inventory.admin.read')
  allInventory(@Query() query: InventoryListQueryDto) { return this.inventory.adminListAllInventory(query); }

  @Patch(':warehouseId')
  @Permissions('warehouses.admin.manage')
  update(@Param('warehouseId', ParseUUIDPipe) warehouseId: string, @Body() dto: AdminUpdateWarehouseDto) {
    return this.inventory.adminUpdateWarehouse(warehouseId, dto);
  }

  @Get(':warehouseId/inventory')
  @Permissions('inventory.admin.read')
  inventoryList(@Param('warehouseId', ParseUUIDPipe) warehouseId: string, @Query() query: InventoryListQueryDto) {
    return this.inventory.adminListInventory(warehouseId, query);
  }

  @Get('movements')
  @Permissions('inventory.admin.read')
  movements(@Query() query: InventoryListQueryDto) {
    return this.inventory.listMovements(query, undefined, true);
  }
}
