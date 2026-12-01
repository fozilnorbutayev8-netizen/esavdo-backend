import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../modules/auth/jwt-auth.guard.js';
import { PermissionsGuard } from '../../modules/roles/permissions.guard.js';
import { Permissions, Roles } from '../../modules/roles/roles.decorator.js';
import { RolesGuard } from '../../modules/roles/roles.guard.js';
import { CategoriesService } from './categories.service.js';
import { CategoryQueryDto } from './dto/category-query.dto.js';
import { CreateCategoryDto } from './dto/create-category.dto.js';
import { UpdateCategoryDto } from './dto/update-category.dto.js';
import { CategoryAttributesService } from './category-attributes.service.js';
import { CreateCategoryAttributeDto, UpdateCategoryAttributeDto } from './dto/category-attribute.dto.js';

@Controller('admin/categories')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles('admin')
@Permissions('categories.manage')
export class CategoriesController {
  constructor(
    private readonly categoriesService: CategoriesService,
    private readonly categoryAttributesService: CategoryAttributesService,
  ) {}

  @Get(':id/attributes')
  listAttributes(@Param('id', ParseUUIDPipe) id: string) {
    return this.categoryAttributesService.listEffective(id);
  }

  @Post(':id/attributes')
  attachAttribute(@Param('id', ParseUUIDPipe) id: string, @Body() body: CreateCategoryAttributeDto) {
    return this.categoryAttributesService.create(id, body);
  }

  @Patch(':id/attributes/:attributeId')
  updateAttribute(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attributeId', ParseUUIDPipe) attributeId: string,
    @Body() body: UpdateCategoryAttributeDto,
  ) {
    return this.categoryAttributesService.update(id, attributeId, body);
  }

  @Delete(':id/attributes/:attributeId')
  detachAttribute(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attributeId', ParseUUIDPipe) attributeId: string,
  ) {
    return this.categoryAttributesService.remove(id, attributeId);
  }

  @Get()
  list(@Query() query: CategoryQueryDto) {
    return this.categoriesService.listTree(query.active);
  }

  @Get(':id')
  getById(@Param('id', ParseUUIDPipe) id: string) {
    return this.categoriesService.getById(id);
  }

  @Post()
  create(@Body() body: CreateCategoryDto) {
    return this.categoriesService.createCategory(body);
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateCategoryDto,
  ) {
    return this.categoriesService.updateCategory(id, body);
  }

  @Patch(':id/archive')
  async archive(@Param('id', ParseUUIDPipe) id: string) {
    await this.categoriesService.archiveCategory(id);
    return { success: true };
  }

  @Patch(':id/reactivate')
  async reactivate(@Param('id', ParseUUIDPipe) id: string) {
    await this.categoriesService.reactivateCategory(id);
    return { success: true };
  }
}
