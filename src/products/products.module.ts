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

@Module({
  imports: [
    TypeOrmModule.forFeature([Product, ProductVariant, ProductAttributeValue, ProductRevision, Category, SellerProfile]),
    CategoriesModule,
    SellersModule,
    SecurityModule,
    RolesModule,
  ],
  controllers: [ProductsController, ProductsPublicController, ProductRevisionsController, ProductModerationController, ProductRevisionModerationController],
  providers: [ProductsService, ProductAttributeValuesService, ProductRevisionsService],
  exports: [ProductsService],
})
export class ProductsModule {}
