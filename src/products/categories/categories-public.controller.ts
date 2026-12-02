import { Controller, Get, Headers, Param, ParseUUIDPipe } from '@nestjs/common';
import { negotiateCategoryLocale } from './category-locale-negotiator.js';
import { CategoriesService } from './categories.service.js';

@Controller('categories')
export class CategoriesPublicController {
  constructor(private readonly categoriesService: CategoriesService) {}

  @Get()
  list(
    @Headers('accept-language') acceptLanguage: string | undefined,
  ) {
    const locale = negotiateCategoryLocale(acceptLanguage);
    return this.categoriesService.listPublicTree(locale);
  }

  @Get(':id')
  getById(
    @Headers('accept-language') acceptLanguage: string | undefined,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const locale = negotiateCategoryLocale(acceptLanguage);
    return this.categoriesService.getPublicById(id, locale);
  }
}
