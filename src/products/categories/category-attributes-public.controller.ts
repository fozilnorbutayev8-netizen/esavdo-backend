import { Controller, Get, Headers, Param, ParseUUIDPipe } from '@nestjs/common';
import { CategoryAttributesService } from './category-attributes.service.js';
import { negotiateCategoryLocale } from './category-locale-negotiator.js';

@Controller('categories/:id/attributes')
export class CategoryAttributesPublicController {
  constructor(private readonly categoryAttributesService: CategoryAttributesService) {}

  @Get()
  list(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('accept-language') acceptLanguage?: string,
  ) {
    return this.categoryAttributesService.listPublicEffective(
      id,
      negotiateCategoryLocale(acceptLanguage),
    );
  }
}
