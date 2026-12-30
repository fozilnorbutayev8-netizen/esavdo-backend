import { BadRequestException, ConflictException, ForbiddenException, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { Category } from './categories/category.entity.js';
import { SellerAccountStatus, SellerApprovalStatus, SellerProfile } from '../modules/sellers/seller-profile.entity.js';
import { Product, ProductStatus } from './product.entity.js';
import { ProductVariant } from './product-variant.entity.js';
import { ProductsService } from './products.service.js';

const seller = Object.assign(new SellerProfile(), {
  id: 'seller-profile-1', userId: 'seller-user-1', approvalStatus: SellerApprovalStatus.APPROVED,
  sellerStatus: SellerAccountStatus.ACTIVE, archivedAt: null, productLimit: 10,
  productLimitUnlimited: false, variantLimit: 10, variantLimitUnlimited: false,
  inventoryCutoverCompleted: false,
});

function fixture(options: { owner?: SellerProfile; product?: Product | null; failVariantSave?: boolean; realVariants?: number; hasPrimaryImage?: boolean } = {}) {
  const productValue = Object.assign(new Product(), {
    id: 'product-1', sellerId: seller.id, categoryId: 'category-1',
    seller, category: { id: 'category-1' }, name: 'Camera', description: null,
    status: ProductStatus.DRAFT, createdAt: new Date(), updatedAt: new Date(),
  });
  const variantValue = Object.assign(new ProductVariant(), {
    id: 'variant-1', product: productValue, name: 'Standart', sku: 'ESV-ABC',
    priceUzs: 1000, stock: 2, isDefault: true, isArchived: false,
    sellerWarehouseCode: null, manufacturerBarcode: null,
  });
  const sellerRepo = {
    findOne: vi.fn().mockResolvedValue(options.owner ?? seller),
    findOneBy: vi.fn().mockResolvedValue(options.owner ?? seller),
  };
  const categoryRepo = { findOneBy: vi.fn().mockResolvedValue({ id: 'category-1', isActive: true }) };
  const productsRepo = {
    count: vi.fn().mockResolvedValue(0),
    findOne: vi.fn().mockResolvedValue(options.product === undefined ? productValue : options.product),
    update: vi.fn().mockResolvedValue({ affected: 1 }),
    create: vi.fn((values) => Object.assign(new Product(), values, { sellerId: seller.id, categoryId: 'category-1' })),
    save: vi.fn(async (value) => Object.assign(value, { id: productValue.id, createdAt: productValue.createdAt, updatedAt: productValue.updatedAt })),
  };
  const variantsRepo = {
    count: vi.fn().mockResolvedValue(options.realVariants ?? 0),
    findOne: vi.fn().mockResolvedValue(variantValue),
    create: vi.fn((values) => Object.assign(new ProductVariant(), values)),
    save: vi.fn(async (value) => {
      if (options.failVariantSave) throw new Error('variant insert failed');
      return Object.assign(value, { id: variantValue.id });
    }),
    update: vi.fn().mockResolvedValue({ affected: 1 }),
  };
  const manager = {
    query: vi.fn(async (sql: string) => {
      const normalizedSql = sql.replace(/\s+/g, ' ').trim().toLowerCase();
      if (normalizedSql.startsWith('select id from seller_profiles')) {
        return [{ id: (options.owner ?? seller).id }];
      }
      if (normalizedSql.startsWith('with recursive category_chain')) {
        return [{ id: 'category-1' }];
      }
      if (normalizedSql.startsWith('select id, parent_id, is_active from categories')) {
        return [{ id: 'category-1', parent_id: null, is_active: true }];
      }
      if (normalizedSql.startsWith('select category_id, seller_id from products')) {
        return [{ category_id: 'category-1', seller_id: seller.id }];
      }
      if (normalizedSql.startsWith('select id from product_images')) {
        return options.hasPrimaryImage === false ? [] : [{ id: 'image-primary' }];
      }
      return [];
    }),
    getRepository: vi.fn((entity) => entity === SellerProfile ? sellerRepo
      : entity === Category ? categoryRepo : entity === Product ? productsRepo : variantsRepo),
  } as unknown as EntityManager;
  const transaction = vi.fn(async (callback) => callback(manager));
  const productAttributeValues = { validateRequired: vi.fn().mockResolvedValue(undefined) };
  return {
    service: new ProductsService(
      { transaction } as unknown as DataSource,
      productAttributeValues as never,
    ),
    transaction, manager, sellerRepo, categoryRepo, productsRepo, variantsRepo, productAttributeValues,
    productValue, variantValue,
  };
}

describe('ProductsService', () => {
  it('creates the product and its Standart variant in one transaction', async () => {
    const f = fixture();
    const created = await f.service.createProduct('seller-user-1', {
      categoryId: 'category-1', name: ' Camera ', priceUzs: 125000, stock: 3,
    });
    expect(f.transaction).toHaveBeenCalledOnce();
    expect(f.productsRepo.save).toHaveBeenCalledOnce();
    expect(f.variantsRepo.save).toHaveBeenCalledOnce();
    expect(f.variantsRepo.create).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Standart', isDefault: true, product: expect.any(Product), priceUzs: 125000,
    }));
    expect(created.status).toBe(ProductStatus.DRAFT);
    expect(created.variants).toHaveLength(1);
  });

  it('post-cutover createProduct uses warehouse source and zero stock', async () => {
    const cutoverSeller = Object.assign(new SellerProfile(), seller, { inventoryCutoverCompleted: true });
    const f = fixture({ owner: cutoverSeller });
    await f.service.createProduct('seller-user-1', {
      categoryId: 'category-1', name: 'Camera', priceUzs: 100,
    });
    expect(f.variantsRepo.create).toHaveBeenCalledWith(expect.objectContaining({
      inventorySource: 'warehouse', stock: 0,
    }));
  });

  it('post-cutover createProduct rejects positive stock', async () => {
    const cutoverSeller = Object.assign(new SellerProfile(), seller, { inventoryCutoverCompleted: true });
    const f = fixture({ owner: cutoverSeller });
    await expect(f.service.createProduct('seller-user-1', {
      categoryId: 'category-1', name: 'Camera', priceUzs: 100, stock: 5,
    })).rejects.toBeInstanceOf(ConflictException);
  });

  it('pre-cutover createProduct keeps legacy source and provided stock', async () => {
    const f = fixture();
    await f.service.createProduct('seller-user-1', {
      categoryId: 'category-1', name: 'Camera', priceUzs: 100, stock: 5,
    });
    expect(f.variantsRepo.create).toHaveBeenCalledWith(expect.objectContaining({
      inventorySource: 'legacy', stock: 5,
    }));
  });

  it('post-cutover addVariant uses warehouse source and zero stock', async () => {
    const cutoverSeller = Object.assign(new SellerProfile(), seller, { inventoryCutoverCompleted: true });
    const f = fixture({ owner: cutoverSeller });
    await f.service.addVariant('seller-user-1', 'product-1', {
      name: 'Red', priceUzs: 1000,
    });
    expect(f.variantsRepo.create).toHaveBeenCalledWith(expect.objectContaining({
      inventorySource: 'warehouse', stock: 0,
    }));
  });

  it('post-cutover addVariant rejects positive stock', async () => {
    const cutoverSeller = Object.assign(new SellerProfile(), seller, { inventoryCutoverCompleted: true });
    const f = fixture({ owner: cutoverSeller });
    await expect(f.service.addVariant('seller-user-1', 'product-1', {
      name: 'Red', priceUzs: 1000, stock: 2,
    })).rejects.toBeInstanceOf(ConflictException);
  });

  it('rolls product creation back when default variant creation fails', async () => {
    const f = fixture({ failVariantSave: true });
    await expect(f.service.createProduct('seller-user-1', {
      categoryId: 'category-1', name: 'Camera', priceUzs: 100,
    })).rejects.toThrow('variant insert failed');
    expect(f.transaction).toHaveBeenCalledOnce();
    expect(f.productsRepo.save).toHaveBeenCalledOnce();
  });

  it('rejects non-owner access using a seller-scoped product lookup', async () => {
    const f = fixture({ product: null });
    await expect(f.service.addVariant('seller-user-2', 'product-1', {
      name: 'Red', priceUzs: 1000,
    })).rejects.toBeInstanceOf(NotFoundException);
    expect(f.productsRepo.findOne).toHaveBeenCalledWith({
      lock: { mode: 'pessimistic_write' },
      where: { id: 'product-1', seller: { id: seller.id } },
    });
  });

  it('requires an approved, active seller and applies configured capacity limits', async () => {
    const rejectedSeller = Object.assign(new SellerProfile(), seller, { approvalStatus: SellerApprovalStatus.PENDING });
    const f = fixture({ owner: rejectedSeller });
    await expect(f.service.createProduct('seller-user-1', {
      categoryId: 'category-1', name: 'Camera', priceUzs: 1,
    })).rejects.toBeInstanceOf(ForbiddenException);
    const limited = Object.assign(new SellerProfile(), seller, { productLimit: 0 });
    const g = fixture({ owner: limited });
    await expect(g.service.createProduct('seller-user-1', {
      categoryId: 'category-1', name: 'Camera', priceUzs: 1,
    })).rejects.toBeInstanceOf(ConflictException);
  });

  it('only archives the default variant once a real variant exists', async () => {
    const f = fixture({ realVariants: 0 });
    await expect(f.service.archiveVariant('seller-user-1', 'product-1', 'variant-1'))
      .rejects.toBeInstanceOf(ConflictException);
    const g = fixture({ realVariants: 1 });
    await expect(g.service.archiveVariant('seller-user-1', 'product-1', 'variant-1'))
      .resolves.toEqual({ success: true });
    expect(g.variantsRepo.update).toHaveBeenCalledWith(
      { id: 'variant-1', product: { id: 'product-1' } }, { isArchived: true },
    );
  });

  it('updates the seller warehouse code only through the owned product path', async () => {
    const f = fixture();
    await expect(f.service.updateWarehouseCode('seller-user-1', 'product-1', 'variant-1', {
      sellerWarehouseCode: '  BIN-42  ',
    })).resolves.toEqual({ id: 'variant-1', sellerWarehouseCode: 'BIN-42' });
    expect(f.variantsRepo.findOne).toHaveBeenCalledWith({
      where: { id: 'variant-1', product: { id: 'product-1', seller: { id: seller.id } } },
      lock: { mode: 'pessimistic_write' },
    });
  });

  it('updates price, stock, and warehouse code on an approved product without changing product status', async () => {
    const f = fixture();
    f.productValue.status = ProductStatus.APPROVED;

    await expect(f.service.updateVariantPrice('seller-user-1', 'product-1', 'variant-1', {
      priceUzs: 250000,
    })).resolves.toEqual({ id: 'variant-1', priceUzs: 250000 });
    await expect(f.service.updateVariantStock('seller-user-1', 'product-1', 'variant-1', {
      stock: 15,
    })).resolves.toEqual({ id: 'variant-1', stock: 15 });
    await expect(f.service.updateWarehouseCode('seller-user-1', 'product-1', 'variant-1', {
      sellerWarehouseCode: '  WH-9  ',
    })).resolves.toEqual({ id: 'variant-1', sellerWarehouseCode: 'WH-9' });
    await expect(f.service.updateVariantOperations('seller-user-1', 'product-1', 'variant-1', {
      priceUzs: 300000,
      stock: 20,
      sellerWarehouseCode: '  WH-10  ',
    })).resolves.toEqual({
      id: 'variant-1',
      productId: 'product-1',
      priceUzs: 300000,
      stock: 20,
      sellerWarehouseCode: 'WH-10',
    });

    expect(f.productsRepo.update).not.toHaveBeenCalled();
    expect(f.productValue.status).toBe(ProductStatus.APPROVED);
  });

  it('rejects operational variant updates for disallowed states, archived variants, empty payloads, and non-owners', async () => {
    const f = fixture();
    await expect(f.service.updateVariantOperations('seller-user-1', 'product-1', 'variant-1', {}))
      .rejects.toBeInstanceOf(BadRequestException);

    for (const status of [ProductStatus.PENDING_REVIEW, ProductStatus.SUSPENDED, ProductStatus.ARCHIVED]) {
      f.productValue.status = status;
      await expect(f.service.updateVariantPrice('seller-user-1', 'product-1', 'variant-1', { priceUzs: 100 }))
        .rejects.toBeInstanceOf(ConflictException);
    }

    f.productValue.status = ProductStatus.APPROVED;
    f.variantValue.isArchived = true;
    await expect(f.service.updateVariantStock('seller-user-1', 'product-1', 'variant-1', { stock: 5 }))
      .rejects.toBeInstanceOf(ConflictException);

    const foreign = fixture({ product: null });
    await expect(foreign.service.updateVariantPrice('seller-user-2', 'product-1', 'variant-1', { priceUzs: 100 }))
      .rejects.toBeInstanceOf(NotFoundException);
  });

  it('does not allow the legacy stock endpoint to mutate a warehouse-managed variant', async () => {
    const f = fixture();
    f.productValue.status = ProductStatus.APPROVED;
    f.variantValue.inventorySource = 'warehouse';
    await expect(f.service.updateVariantStock('seller-user-1', 'product-1', 'variant-1', { stock: 12 }))
      .rejects.toBeInstanceOf(ConflictException);
    expect(f.variantsRepo.update).not.toHaveBeenCalled();
  });

  it('post-cutover updateVariantStock rejects legacy variant stock mutation', async () => {
    const cutoverSeller = Object.assign(new SellerProfile(), seller, { inventoryCutoverCompleted: true });
    const f = fixture({ owner: cutoverSeller });
    f.productValue.status = ProductStatus.APPROVED;
    f.variantValue.inventorySource = 'legacy';
    await expect(f.service.updateVariantStock('seller-user-1', 'product-1', 'variant-1', { stock: 12 }))
      .rejects.toBeInstanceOf(ConflictException);
    expect(f.variantsRepo.update).not.toHaveBeenCalled();
  });

  it('post-cutover updateVariantOperations rejects mixed payload legacy stock mutation', async () => {
    const cutoverSeller = Object.assign(new SellerProfile(), seller, { inventoryCutoverCompleted: true });
    const f = fixture({ owner: cutoverSeller });
    f.productValue.status = ProductStatus.APPROVED;
    f.variantValue.inventorySource = 'legacy';
    await expect(f.service.updateVariantOperations('seller-user-1', 'product-1', 'variant-1', {
      priceUzs: 300000, stock: 20,
    })).rejects.toBeInstanceOf(ConflictException);
    expect(f.variantsRepo.update).not.toHaveBeenCalled();
  });

  it('post-cutover price-only and warehouse-code-only updates still succeed', async () => {
    const cutoverSeller = Object.assign(new SellerProfile(), seller, { inventoryCutoverCompleted: true });
    const f = fixture({ owner: cutoverSeller });
    f.productValue.status = ProductStatus.APPROVED;
    f.variantValue.inventorySource = 'legacy';
    await expect(f.service.updateVariantPrice('seller-user-1', 'product-1', 'variant-1', { priceUzs: 250000 }))
      .resolves.toEqual({ id: 'variant-1', priceUzs: 250000 });
    await expect(f.service.updateWarehouseCode('seller-user-1', 'product-1', 'variant-1', { sellerWarehouseCode: 'WH-9' }))
      .resolves.toEqual({ id: 'variant-1', sellerWarehouseCode: 'WH-9' });
  });

  it('only returns approved products from active sellers and categories publicly', async () => {
    const publicVariant = Object.assign(new ProductVariant(), {
      id: 'variant-1', productId: 'product-1', name: 'Standart', sku: 'ESV-1',
      priceUzs: 100, stock: 1, sellerWarehouseCode: 'PRIVATE-BIN', isDefault: true, isArchived: false,
      inventorySource: 'warehouse',
    });
    const publicProduct = Object.assign(new Product(), {
      id: 'product-1', sellerId: seller.id, categoryId: 'category-1', name: 'Camera',
      description: null, status: ProductStatus.APPROVED, variants: [publicVariant],
    });
    const builder = {
      innerJoin: vi.fn().mockReturnThis(), leftJoinAndSelect: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(), andWhere: vi.fn().mockReturnThis(),
      getOne: vi.fn().mockResolvedValue(publicProduct),
    };
    const service = new ProductsService({
      query: vi.fn().mockResolvedValue([{ variant_id: 'variant-1', stock: 4 }]),
      getRepository: vi.fn().mockReturnValue({ createQueryBuilder: vi.fn().mockReturnValue(builder) }),
    } as unknown as DataSource, { validateRequired: vi.fn() } as never);
    const result = await service.findPublicProduct('product-1');
    expect(builder.andWhere).toHaveBeenCalledWith('product.status = :productStatus', {
      productStatus: ProductStatus.APPROVED,
    });
    expect(builder.andWhere).toHaveBeenCalledWith('seller.seller_status = :sellerStatus', {
      sellerStatus: SellerAccountStatus.ACTIVE,
    });
    expect(result.variants[0]).not.toHaveProperty('sellerWarehouseCode');
    expect(result.variants[0].stock).toBe(4);
  });

  it('preserves warehouse totals above int32 and rejects totals beyond the safe Number range', async () => {
    const publicVariant = Object.assign(new ProductVariant(), {
      id: 'variant-1', productId: 'product-1', name: 'Standart', sku: 'ESV-1',
      priceUzs: 100, stock: 1, isDefault: true, isArchived: false, inventorySource: 'warehouse',
    });
    const publicProduct = Object.assign(new Product(), {
      id: 'product-1', sellerId: seller.id, categoryId: 'category-1', name: 'Camera',
      description: null, status: ProductStatus.APPROVED, variants: [publicVariant],
    });
    const builder = {
      innerJoin: vi.fn().mockReturnThis(), leftJoinAndSelect: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(), andWhere: vi.fn().mockReturnThis(), getOne: vi.fn().mockResolvedValue(publicProduct),
    };
    const query = vi.fn().mockResolvedValue([{ variant_id: 'variant-1', stock: '3000000000' }]);
    const service = new ProductsService({
      query, getRepository: vi.fn().mockReturnValue({ createQueryBuilder: vi.fn().mockReturnValue(builder) }),
    } as unknown as DataSource, {} as never);

    await expect(service.findPublicProduct('product-1')).resolves.toMatchObject({ variants: [{ stock: 3_000_000_000 }] });
    expect(query.mock.calls[0]?.[0]).toContain('SUM("on_hand_quantity"::numeric)');
    expect(query.mock.calls[0]?.[0]).toContain('::text AS "stock"');

    query.mockResolvedValueOnce([{ variant_id: 'variant-1', stock: '9007199254740992' }]);
    await expect(service.findPublicProduct('product-1')).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('validates product attributes inside the submission transaction', async () => {
    const f = fixture();
    await expect(f.service.submitForReview('seller-user-1', 'product-1'))
      .resolves.toEqual({ id: 'product-1', status: ProductStatus.PENDING_REVIEW });
    expect(f.productAttributeValues.validateRequired).toHaveBeenCalledWith(
      'product-1', 'category-1', f.manager,
    );
    expect(f.productsRepo.update).toHaveBeenCalledWith(
      { id: 'product-1', seller: { id: seller.id } }, { status: ProductStatus.PENDING_REVIEW },
    );
  });

  it('requires a ready primary image before product moderation submission', async () => {
    const f = fixture({ hasPrimaryImage: false });
    await expect(f.service.submitForReview('seller-user-1', 'product-1')).rejects.toBeInstanceOf(BadRequestException);
    expect(f.productsRepo.update).not.toHaveBeenCalled();
  });
});
