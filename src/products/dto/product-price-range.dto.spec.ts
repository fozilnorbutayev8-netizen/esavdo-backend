import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CreateProductVariantDto } from './create-product-variant.dto.js';
import { CreateProductDto } from './create-product.dto.js';
import {
  UpdateVariantOperationsDto,
  UpdateVariantPriceDto,
} from './update-variant-operations.dto.js';

const POSTGRES_INTEGER_MAX = 2_147_483_647;

function priceDtos(priceUzs: number): object[] {
  return [
    plainToInstance(CreateProductDto, {
      categoryId: '22222222-2222-4222-8222-222222222222',
      name: 'Mahsulot',
      priceUzs,
    }),
    plainToInstance(CreateProductVariantDto, { name: 'Variant', priceUzs }),
    plainToInstance(UpdateVariantPriceDto, { priceUzs }),
    plainToInstance(UpdateVariantOperationsDto, { priceUzs }),
  ];
}

describe('Product price DTO range', () => {
  it('accepts the largest PostgreSQL integer price in every write DTO', async () => {
    for (const dto of priceDtos(POSTGRES_INTEGER_MAX)) {
      expect(await validate(dto)).toHaveLength(0);
    }
  });

  it('rejects prices outside the PostgreSQL integer range in every write DTO', async () => {
    for (const dto of priceDtos(POSTGRES_INTEGER_MAX + 1)) {
      const errors = await validate(dto);
      expect(errors.find((error) => error.property === 'priceUzs')?.constraints).toHaveProperty('max');
    }
  });
});
