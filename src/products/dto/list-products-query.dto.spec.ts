import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import {
  ListProductsQueryDto,
  PublicProductSort,
} from './list-products-query.dto.js';

describe('ListProductsQueryDto', () => {
  it('applies defaults and transforms pagination and price query values', async () => {
    const query = plainToInstance(ListProductsQueryDto, {
      page: '2',
      limit: '25',
      minPriceUzs: '1000',
      maxPriceUzs: '5000',
      search: '  phone  ',
    });

    expect(await validate(query)).toHaveLength(0);
    expect(query).toMatchObject({
      page: 2,
      limit: 25,
      minPriceUzs: 1000,
      maxPriceUzs: 5000,
      search: 'phone',
      sort: PublicProductSort.NEWEST,
    });
  });

  it.each([
    { page: '0' },
    { limit: '101' },
    { categoryId: 'not-a-uuid' },
    { sellerId: 'not-a-uuid' },
    { sort: 'random' },
    { minPriceUzs: '300', maxPriceUzs: '200' },
  ])('rejects invalid listing query %#', async (input) => {
    const query = plainToInstance(ListProductsQueryDto, input);
    expect(await validate(query)).not.toHaveLength(0);
  });
});
