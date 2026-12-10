import {
  Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/jwt-auth.guard.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { SellerAccessGuard } from '../sellers/seller-access.guard.js';
import { CreateWarehouseDto, InventoryAdjustmentDto, InventoryListQueryDto, InventoryTransferDto, LegacyStockMigrationDto, UpdateWarehouseDto } from './dto/warehouse.dto.js';
import { InventoryService } from './inventory.service.js';

@Controller('seller/warehouses')
@UseGuards(JwtAuthGuard, SellerAccessGuard)
export class SellerWarehousesController {
  constructor(private readonly inventory: InventoryService) {}

  @Get()
  list(@Req() request: AuthenticatedRequest) { return this.inventory.listSellerWarehouses(request.user.sub); }

  @Post()
  create(@Req() request: AuthenticatedRequest, @Body() dto: CreateWarehouseDto) { return this.inventory.createWarehouse(request.user.sub, dto); }

  @Get('legacy-stock-preview')
  previewLegacy(@Req() request: AuthenticatedRequest, @Query('warehouseId', new ParseUUIDPipe({ optional: true })) warehouseId?: string) {
    return this.inventory.previewLegacyStock(request.user.sub, warehouseId);
  }

  @Post(':warehouseId/legacy-stock-migrations')
  migrateLegacy(@Req() request: AuthenticatedRequest, @Param('warehouseId', ParseUUIDPipe) warehouseId: string, @Body() dto: LegacyStockMigrationDto) {
    return this.inventory.migrateLegacyStock(request.user.sub, warehouseId, dto.variants);
  }

  @Patch(':warehouseId')
  update(@Req() request: AuthenticatedRequest, @Param('warehouseId', ParseUUIDPipe) warehouseId: string, @Body() dto: UpdateWarehouseDto) {
    return this.inventory.updateSellerWarehouse(request.user.sub, warehouseId, dto);
  }

  @Get(':warehouseId/inventory')
  inventoryList(@Req() request: AuthenticatedRequest, @Param('warehouseId', ParseUUIDPipe) warehouseId: string, @Query() query: InventoryListQueryDto) {
    return this.inventory.listSellerInventory(request.user.sub, warehouseId, query);
  }

  @Post(':warehouseId/inventory-adjustments')
  adjust(@Req() request: AuthenticatedRequest, @Param('warehouseId', ParseUUIDPipe) warehouseId: string, @Body() dto: InventoryAdjustmentDto) {
    return this.inventory.adjustInventory(request.user.sub, warehouseId, dto);
  }

  @Post(':warehouseId/transfers')
  transfer(@Req() request: AuthenticatedRequest, @Param('warehouseId', ParseUUIDPipe) warehouseId: string, @Body() dto: InventoryTransferDto) {
    return this.inventory.transferInventory(request.user.sub, warehouseId, dto);
  }

  @Get('movements')
  movements(@Req() request: AuthenticatedRequest, @Query() query: InventoryListQueryDto) {
    return this.inventory.listMovements(query, request.user.sub);
  }
}
