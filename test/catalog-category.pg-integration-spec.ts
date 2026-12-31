import { randomInt, randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ProductsService } from '../src/products/products.service.js';
import { CategoriesService } from '../src/products/categories/categories.service.js';
import { initializeCartTestDatabase } from './cart-test-data-source.js';

describe('Public catalog category hierarchy on PostgreSQL', () => {
  let dataSource: DataSource;
  let products: ProductsService;

  beforeAll(async () => {
    dataSource = await initializeCartTestDatabase();
    products = new ProductsService(dataSource, {} as never);
  }, 60_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  it('omits products under an inactive ancestor from both list and detail', async () => {
    const [userId, sellerId, rootId, categoryId, productId, variantId] =
      Array.from({ length: 6 }, () => randomUUID());
    await dataSource.query('INSERT INTO users (id,phone,"isActive") VALUES ($1,$2,true)',
      [userId, `+99890${randomInt(1_000_000, 9_999_999)}`]);
    await dataSource.query(`INSERT INTO seller_profiles (id,user_id,business_name,approval_status,seller_status)
      VALUES ($1,$2,'Catalog Test','approved','active')`, [sellerId, userId]);
    await dataSource.query('INSERT INTO categories (id,is_active) VALUES ($1,false)', [rootId]);
    await dataSource.query('INSERT INTO categories (id,parent_id,is_active) VALUES ($1,$2,true)', [categoryId, rootId]);
    await dataSource.query(`INSERT INTO products (id,seller_id,category_id,name,status)
      VALUES ($1,$2,$3,'Catalog Test','approved')`, [productId, sellerId, categoryId]);
    await dataSource.query(`INSERT INTO product_variants (id,product_id,name,sku,price_uzs,stock)
      VALUES ($1,$2,'Test',$3,100,5)`, [variantId, productId, `C-${variantId}`]);

    await expect(products.findPublicProduct(productId)).rejects.toThrow(NotFoundException);
    const categories = new CategoriesService(dataSource);
    await expect(categories.getPublicById(categoryId)).rejects.toThrow(NotFoundException);
    await expect(products.listPublicProducts({ categoryId })).resolves.toMatchObject({ data: [], total: 0 });
    await dataSource.query('UPDATE categories SET is_active=true WHERE id=$1', [rootId]);
    await expect(categories.getPublicById(categoryId)).resolves.toMatchObject({ id: categoryId });
    await expect(products.findPublicProduct(productId)).resolves.toMatchObject({ id: productId });
    await expect(products.listPublicProducts({ categoryId })).resolves.toMatchObject({ data: [{ id: productId }], total: 1 });
  });
});
