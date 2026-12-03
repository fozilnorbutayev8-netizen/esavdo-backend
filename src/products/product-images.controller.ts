import {
  Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Req, UnsupportedMediaTypeException, UseGuards,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../modules/auth/jwt-auth.guard.js';
import { JwtAuthGuard } from '../modules/auth/jwt-auth.guard.js';
import { PermissionsGuard } from '../modules/roles/permissions.guard.js';
import { Permissions, Roles } from '../modules/roles/roles.decorator.js';
import { RolesGuard } from '../modules/roles/roles.guard.js';
import { SellerAccessGuard } from '../modules/sellers/seller-access.guard.js';
import {
  CreateProductImageUploadDto, UpdateProductImageAltTextDto, UpdateProductImageOrderDto,
} from './dto/create-product-image-upload.dto.js';
import { ProductImagesService } from './product-images.service.js';
import { ProductImageUploadAdmission } from './product-image-upload-admission.js';

@Controller('seller/products/:productId/images')
@UseGuards(JwtAuthGuard, SellerAccessGuard)
export class SellerProductImagesController {
  constructor(
    private readonly images: ProductImagesService,
    private readonly uploadAdmission: ProductImageUploadAdmission,
  ) {}

  @Get()
  list(@Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string) {
    return this.images.list(req.user.sub, productId);
  }

  @Post('upload-intents')
  uploadIntent(@Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string, @Body() body: CreateProductImageUploadDto) {
    return this.images.createUploadIntent(req.user.sub, productId, body);
  }

  @Put(':imageId/content')
  @HttpCode(HttpStatus.NO_CONTENT)
  async uploadContent(@Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string): Promise<void> {
    const release = this.uploadAdmission.acquire();
    try {
      const contentEncoding = req.headers['content-encoding'];
      if (contentEncoding && contentEncoding !== 'identity') throw new UnsupportedMediaTypeException('Content-Encoding qo‘llab-quvvatlanmaydi');
      await this.images.uploadContent(req.user.sub, productId, imageId, req, req.headers['content-type'] ?? '', req.headers['content-length']);
    } finally {
      release();
    }
  }

  @Post(':imageId/confirm')
  confirm(@Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string) {
    return this.images.confirmUpload(req.user.sub, productId, imageId);
  }

  @Patch(':imageId/primary')
  primary(@Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string) {
    return this.images.setPrimary(req.user.sub, productId, imageId);
  }

  @Patch(':imageId/order')
  order(@Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string, @Body() body: UpdateProductImageOrderDto) {
    return this.images.updateOrder(req.user.sub, productId, imageId, body);
  }

  @Patch(':imageId/alt-text')
  altText(@Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string, @Body() body: UpdateProductImageAltTextDto) {
    return this.images.updateAltText(req.user.sub, productId, imageId, body);
  }

  @Delete(':imageId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string): Promise<void> {
    await this.images.delete(req.user.sub, productId, imageId);
  }
}

@Controller('admin/products/:productId/images')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles('admin')
@Permissions('products.moderate')
export class AdminProductImagesController {
  constructor(
    private readonly images: ProductImagesService,
    private readonly uploadAdmission: ProductImageUploadAdmission,
  ) {}

  @Get()
  list(@Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string) {
    return this.images.list(req.user.sub, productId, true);
  }

  @Post('upload-intents')
  uploadIntent(@Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string, @Body() body: CreateProductImageUploadDto) {
    return this.images.createUploadIntent(req.user.sub, productId, body, true);
  }

  @Put(':imageId/content')
  @HttpCode(HttpStatus.NO_CONTENT)
  async uploadContent(@Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string): Promise<void> {
    const release = this.uploadAdmission.acquire();
    try {
      const contentEncoding = req.headers['content-encoding'];
      if (contentEncoding && contentEncoding !== 'identity') throw new UnsupportedMediaTypeException('Content-Encoding qo‘llab-quvvatlanmaydi');
      await this.images.uploadContent(req.user.sub, productId, imageId, req, req.headers['content-type'] ?? '', req.headers['content-length'], true);
    } finally {
      release();
    }
  }

  @Post(':imageId/confirm')
  confirm(@Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string) {
    return this.images.confirmUpload(req.user.sub, productId, imageId, true);
  }

  @Patch(':imageId/primary')
  primary(@Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string) {
    return this.images.setPrimary(req.user.sub, productId, imageId, true);
  }

  @Patch(':imageId/order')
  order(@Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string, @Body() body: UpdateProductImageOrderDto) {
    return this.images.updateOrder(req.user.sub, productId, imageId, body, true);
  }

  @Patch(':imageId/alt-text')
  altText(@Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string, @Body() body: UpdateProductImageAltTextDto) {
    return this.images.updateAltText(req.user.sub, productId, imageId, body, true);
  }

  @Delete(':imageId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Req() req: AuthenticatedRequest, @Param('productId', ParseUUIDPipe) productId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string): Promise<void> {
    await this.images.delete(req.user.sub, productId, imageId, true);
  }
}
