import { Controller, Get, Headers, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { negotiateCategoryLocale } from './category-locale-negotiator.js';
import { CategoriesService } from './categories.service.js';
import { CategoryQueryDto } from './dto/category-query.dto.js';

@Controller('categories')
export class CategoriesPublicController {
  constructor(private readonly categoriesService: CategoriesService) {}

  @Get()
  list(
    @Headers('accept-language') acceptLanguage: string | undefined,
    @Query() query: CategoryQueryDto,
  ) {
    const locale = negotiateCategoryLocale(acceptLanguage);
    return this.categoriesService.listTree(query.active, locale);
  }

  @Get(':id')
  getById(
    @Headers('accept-language') acceptLanguage: string | undefined,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const locale = negotiateCategoryLocale(acceptLanguage);
    return this.categoriesService.getById(id, locale);
  }
}
