import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CategoriesModule } from './categories/categories.module.js';
import { ProductsController } from './products.controller.js';
import { ProductsService } from './products.service.js';
import { Product } from './product.entity.js';
import { ProductVariant } from './product-variant.entity.js';
import { Category } from './categories/category.entity.js';
import { SellerProfile } from '../modules/sellers/seller-profile.entity.js';
import { SellersModule } from '../modules/sellers/sellers.module.js';
import { SecurityModule } from '../modules/auth/security.module.js';
import { ProductAttributeValue } from './product-attribute-value.entity.js';
import { ProductAttributeValuesService } from './product-attribute-values.service.js';
import { ProductRevision } from './product-revision.entity.js';
import { ProductRevisionsService } from './product-revisions.service.js';
import { ProductRevisionsController } from './product-revisions.controller.js';
import { ProductModerationController, ProductRevisionModerationController } from './product-moderation.controller.js';
import { ProductsPublicController } from './products-public.controller.js';
import { RolesModule } from '../modules/roles/roles.module.js';
import { StorageModule } from '../modules/storage/storage.module.js';
import { ProductImage } from './product-image.entity.js';
import { ProductImagesService } from './product-images.service.js';
import { AdminProductImagesController, SellerProductImagesController } from './product-images.controller.js';
import { ProductImageUploadAdmission } from './product-image-upload-admission.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([Product, ProductVariant, ProductAttributeValue, ProductRevision, ProductImage, Category, SellerProfile]),
    CategoriesModule,
    SellersModule,
    SecurityModule,
    RolesModule,
    StorageModule,
  ],
  controllers: [ProductsController, ProductsPublicController, ProductRevisionsController, ProductModerationController, ProductRevisionModerationController, SellerProductImagesController, AdminProductImagesController],
  providers: [ProductsService, ProductAttributeValuesService, ProductRevisionsService, ProductImagesService, ProductImageUploadAdmission],
  exports: [ProductsService],
})
export class ProductsModule {}
