import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ListProductsQueryDto } from './dto/list-products-query.dto.js';
import { ProductsService } from './products.service.js';
import { ProductImagesService } from './product-images.service.js';

@Controller('products')
export class ProductsPublicController {
  constructor(private readonly products: ProductsService, private readonly images: ProductImagesService) {}

  @Get()
  list(@Query() query: ListProductsQueryDto) {
    return this.products.listPublicProducts(query).then(async (result) => {
      const byProduct = await this.images.publicImages(result.data.map((item) => item.id));
      return { ...result, data: result.data.map((item) => ({ ...item, images: byProduct.get(item.id) ?? [] })) };
    });
  }

  @Get(':id')
  getById(@Param('id', ParseUUIDPipe) id: string) {
    return this.products.findPublicProduct(id).then(async (product) => ({
      ...product,
      images: (await this.images.publicImages([id])).get(id) ?? [],
    }));
  }
}
