import {
  Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Req, UseGuards,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../modules/auth/jwt-auth.guard.js';
import { JwtAuthGuard } from '../modules/auth/jwt-auth.guard.js';
import { SellerAccessGuard } from '../modules/sellers/seller-access.guard.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import { CreateProductVariantDto } from './dto/create-product-variant.dto.js';
import {
  UpdateVariantOperationsDto, UpdateVariantPriceDto, UpdateVariantStockDto,
} from './dto/update-variant-operations.dto.js';
import { UpdateVariantWarehouseCodeDto } from './dto/update-variant-warehouse-code.dto.js';
import { ProductsService } from './products.service.js';
import { ProductAttributeValuesService } from './product-attribute-values.service.js';
import { SaveProductAttributeValuesDto } from './dto/product-attribute-value.dto.js';

@Controller('seller/products')
@UseGuards(JwtAuthGuard, SellerAccessGuard)
export class ProductsController {
  constructor(
    private readonly productsService: ProductsService,
    private readonly productAttributeValues: ProductAttributeValuesService,
  ) {}

  @Post()
  create(@Req() request: AuthenticatedRequest, @Body() body: CreateProductDto) {
    return this.productsService.createProduct(request.user.sub, body);
  }

  @Get(':productId/attributes')
  listAttributes(
    @Req() request: AuthenticatedRequest,
    @Param('productId', ParseUUIDPipe) productId: string,
  ) {
    return this.productAttributeValues.list(request.user.sub, productId);
  }

  @Put(':productId/attributes')
  saveAttributes(
    @Req() request: AuthenticatedRequest,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() body: SaveProductAttributeValuesDto,
  ) {
    return this.productAttributeValues.save(request.user.sub, productId, body.values);
  }

  @Post(':productId/submit')
  submitForReview(
    @Req() request: AuthenticatedRequest,
    @Param('productId', ParseUUIDPipe) productId: string,
  ) {
    return this.productsService.submitForReview(request.user.sub, productId);
  }

  @Post(':productId/variants')
  addVariant(
    @Req() request: AuthenticatedRequest,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() body: CreateProductVariantDto,
  ) {
    return this.productsService.addVariant(request.user.sub, productId, body);
  }

  @Patch(':productId/variants/:variantId/archive')
  archiveVariant(
    @Req() request: AuthenticatedRequest,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
  ) {
    return this.productsService.archiveVariant(request.user.sub, productId, variantId);
  }

  @Patch(':productId/variants/:variantId/warehouse-code')
  updateWarehouseCode(
    @Req() request: AuthenticatedRequest,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Body() body: UpdateVariantWarehouseCodeDto,
  ) {
    return this.productsService.updateWarehouseCode(request.user.sub, productId, variantId, body);
  }

  @Patch(':productId/variants/:variantId/price')
  updateVariantPrice(
    @Req() request: AuthenticatedRequest,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Body() body: UpdateVariantPriceDto,
  ) {
    return this.productsService.updateVariantPrice(request.user.sub, productId, variantId, body);
  }

  @Patch(':productId/variants/:variantId/stock')
  updateVariantStock(
    @Req() request: AuthenticatedRequest,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Body() body: UpdateVariantStockDto,
  ) {
    return this.productsService.updateVariantStock(request.user.sub, productId, variantId, body);
  }

  @Patch(':productId/variants/:variantId')
  updateVariantOperations(
    @Req() request: AuthenticatedRequest,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Body() body: UpdateVariantOperationsDto,
  ) {
    return this.productsService.updateVariantOperations(request.user.sub, productId, variantId, body);
  }
}
