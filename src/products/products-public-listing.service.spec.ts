import { describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import { ProductStatus } from './product.entity.js';
import { ProductsService } from './products.service.js';
import {
  ListProductsQueryDto,
  PublicProductSort,
} from './dto/list-products-query.dto.js';

interface BuilderMock {
  innerJoin: ReturnType<typeof vi.fn>;
  where: ReturnType<typeof vi.fn>;
  andWhere: ReturnType<typeof vi.fn>;
  select: ReturnType<typeof vi.fn>;
  addSelect: ReturnType<typeof vi.fn>;
  groupBy: ReturnType<typeof vi.fn>;
  addGroupBy: ReturnType<typeof vi.fn>;
  orderBy: ReturnType<typeof vi.fn>;
  addOrderBy: ReturnType<typeof vi.fn>;
  skip: ReturnType<typeof vi.fn>;
  take: ReturnType<typeof vi.fn>;
  clone: ReturnType<typeof vi.fn>;
  getRawMany: ReturnType<typeof vi.fn>;
  getCount: ReturnType<typeof vi.fn>;
}

function fixture(rows = [
  {
    id: 'product-approved',
    sellerId: 'seller-profile-1',
    categoryId: 'category-1',
    name: 'Public item',
    description: 'Public description',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    priceFromUzs: '12000',
    priceToUzs: '25000',
    inStock: true,
  },
]) {
  const builders: BuilderMock[] = [];
  const createBuilder = (): BuilderMock => {
    let builder: BuilderMock;
    builder = {
      innerJoin: vi.fn(() => builder),
      where: vi.fn(() => builder),
      andWhere: vi.fn(() => builder),
      select: vi.fn(() => builder),
      addSelect: vi.fn(() => builder),
      groupBy: vi.fn(() => builder),
      addGroupBy: vi.fn(() => builder),
      orderBy: vi.fn(() => builder),
      addOrderBy: vi.fn(() => builder),
      skip: vi.fn(() => builder),
      take: vi.fn(() => builder),
      clone: vi.fn(() => createBuilder()),
      getRawMany: vi.fn().mockResolvedValue(rows),
      getCount: vi.fn().mockResolvedValue(rows.length),
    };
    builders.push(builder);
    return builder;
  };
  const baseBuilder = createBuilder();
  const dataSource = {
    getRepository: vi.fn(() => ({
      createQueryBuilder: vi.fn(() => baseBuilder),
    })),
  } as unknown as DataSource;
  const service = new ProductsService(dataSource, {} as never);
  return { service, baseBuilder, builders };
}

describe('ProductsService public listing', () => {
  it('requires an approved product, approved active seller, active category, and non-archived variant', async () => {
    const f = fixture();

    const result = await f.service.listPublicProducts(new ListProductsQueryDto());

    expect(f.baseBuilder.innerJoin).toHaveBeenCalledWith(
      'product.variants',
      'variant',
      'variant.isArchived = false',
    );
    expect(f.baseBuilder.where).toHaveBeenCalledWith(
      'product.status = :productStatus',
      { productStatus: ProductStatus.APPROVED },
    );
    expect(f.baseBuilder.andWhere).toHaveBeenCalledWith(
      'seller.approvalStatus = :sellerApprovalStatus',
      { sellerApprovalStatus: 'approved' },
    );
    expect(f.baseBuilder.andWhere).toHaveBeenCalledWith(
      'seller.sellerStatus = :sellerStatus',
      { sellerStatus: 'active' },
    );
    expect(f.baseBuilder.andWhere).toHaveBeenCalledWith('seller.archivedAt IS NULL');
    expect(f.baseBuilder.andWhere).toHaveBeenCalledWith('category.isActive = true');
    expect(result.data.map((item) => item.id)).toEqual(['product-approved']);
  });

  it('applies search, category, seller and minimum-price filters and returns only public fields', async () => {
    const f = fixture();
    const query = Object.assign(new ListProductsQueryDto(), {
      page: 2,
      limit: 5,
      search: 'phone%_',
      categoryId: 'category-uuid',
      sellerId: 'seller-uuid',
      minPriceUzs: 10000,
      maxPriceUzs: 30000,
      sort: PublicProductSort.PRICE_ASC,
    });

    const result = await f.service.listPublicProducts(query);

    expect(f.baseBuilder.andWhere).toHaveBeenCalledWith(
      "product.name ILIKE :search ESCAPE E'\\\\'",
      { search: '%phone\\%\\_%' },
    );
    expect(f.baseBuilder.andWhere).toHaveBeenCalledWith(
      'category.id = :categoryId',
      { categoryId: 'category-uuid' },
    );
    expect(f.baseBuilder.andWhere).toHaveBeenCalledWith(
      'seller.id = :sellerId',
      { sellerId: 'seller-uuid' },
    );
    expect(f.baseBuilder.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('MIN(filter_variant.price_uzs)'),
      { minPriceUzs: 10000 },
    );
    expect(f.baseBuilder.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('MIN(filter_variant.price_uzs)'),
      { maxPriceUzs: 30000 },
    );
    expect(f.builders[1]?.orderBy).toHaveBeenCalledWith(
      'MIN(variant.priceUzs)',
      'ASC',
    );
    expect(f.builders[1]?.skip).toHaveBeenCalledWith(5);
    expect(f.builders[1]?.take).toHaveBeenCalledWith(5);
    expect(result).toMatchObject({ page: 2, limit: 5, total: 1, totalPages: 1 });
    expect(result.data[0]).toEqual({
      id: 'product-approved',
      sellerId: 'seller-profile-1',
      categoryId: 'category-1',
      name: 'Public item',
      description: 'Public description',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      priceFromUzs: 12000,
      priceToUzs: 25000,
      inStock: true,
    });
    expect(JSON.stringify(result)).not.toMatch(
      /status|rejectionReason|reviewedBy|sellerWarehouseCode|manufacturerBarcode|sku|password/i,
    );
    expect(f.builders[1]?.addSelect.mock.calls.map(([expression]) => expression)).not.toContain(
      'product.status',
    );
    const stockExpression = f.builders[1]?.addSelect.mock.calls.find(([expression]) => String(expression).includes('BOOL_OR'))?.[0] as string;
    expect(stockExpression).toContain('SUM(wi.on_hand_quantity::numeric)');
    expect(stockExpression).not.toContain('::integer');
  });

  it.each([
    [PublicProductSort.NEWEST, 'product.createdAt', 'DESC'],
    [PublicProductSort.PRICE_ASC, 'MIN(variant.priceUzs)', 'ASC'],
    [PublicProductSort.PRICE_DESC, 'MIN(variant.priceUzs)', 'DESC'],
  ])('supports the %s ordering', async (sort, expression, direction) => {
    const f = fixture();
    await f.service.listPublicProducts(
      Object.assign(new ListProductsQueryDto(), { sort }),
    );
    expect(f.builders[1]?.orderBy).toHaveBeenCalledWith(expression, direction);
    expect(f.builders[1]?.addOrderBy).toHaveBeenCalledWith('product.id', 'ASC');
  });
});
