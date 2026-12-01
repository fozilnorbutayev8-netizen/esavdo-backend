import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CategoriesService } from './categories.service.js';
import { CategoriesController } from './categories.controller.js';
import { CategoryTranslation } from './category-translation.entity.js';
import { Category } from './category.entity.js';
import { SecurityModule } from '../../modules/auth/security.module.js';
import { RolesModule } from '../../modules/roles/roles.module.js';
import { CategoriesPublicController } from './categories-public.controller.js';
import { CategoryAttribute } from './category-attribute.entity.js';
import { CategoryAttributesService } from './category-attributes.service.js';
import { CategoryAttributesPublicController } from './category-attributes-public.controller.js';
import { AttributeDefinition } from './attribute-definition.entity.js';
import { AttributeTranslation } from './attribute-translation.entity.js';
import { AttributeOption } from './attribute-option.entity.js';
import { AttributeOptionTranslation } from './attribute-option-translation.entity.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Category, CategoryTranslation, CategoryAttribute,
      AttributeDefinition, AttributeTranslation, AttributeOption, AttributeOptionTranslation,
    ]),
    SecurityModule,
    RolesModule,
  ],
  controllers: [CategoriesController, CategoriesPublicController, CategoryAttributesPublicController],
  providers: [CategoriesService, CategoryAttributesService],
  exports: [CategoriesService, CategoryAttributesService],
})
export class CategoriesModule {}
