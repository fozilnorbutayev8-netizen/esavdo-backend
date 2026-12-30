import { BadRequestException, ConflictException, ForbiddenException, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { SellerAccountStatus, SellerApprovalStatus } from '../modules/sellers/seller-profile.entity.js';
import { ProductStatus } from './product.entity.js';
import { ProductRevisionStatus, type ProductRevisionSnapshot } from './product-revision.entity.js';
import { ProductRevisionsService } from './product-revisions.service.js';

const product = {
  id: 'product-1', seller_id: 'seller-profile-1', name: 'Old name', description: 'Old description',
  category_id: 'category-1', status: ProductStatus.APPROVED,
};
const variant = {
  id: 'variant-1', name: 'Standart', sku: 'ESV-OLD', priceUzs: 1000,
  stock: 4, inventorySource: 'legacy' as const, sellerWarehouseCode: null, manufacturerBarcode: null,
  isDefault: true, isArchived: false,
};
const snapshot: ProductRevisionSnapshot = {
  name: 'New name', description: 'Old description', categoryId: 'category-1',
  variants: [variant], attributes: [],
};

function fixture(options: {
  owner?: boolean;
  pending?: boolean;
  failProductApply?: boolean;
  variantLimit?: number;
  variantLimitUnlimited?: boolean;
  existingVariants?: Array<{
    id: string;
    sku: string;
    name?: string;
    priceUzs?: number;
    stock?: number;
    inventorySource?: 'legacy' | 'warehouse';
    isDefault?: boolean;
    is_archived?: boolean;
  }>;
  stagedSnapshot?: ProductRevisionSnapshot;
  sellerBlocked?: boolean;
  warehouseStock?: unknown;
  cutoverCompleted?: boolean;
  productStatus?: ProductStatus;
} = {}) {
  let currentRevisionStatus = ProductRevisionStatus.PENDING_REVIEW;
  let currentProductName = 'Old name';
  const calls: Array<{ sql: string; parameters?: unknown[] }> = [];
  const existingVariants = options.existingVariants ?? [{ id: variant.id, sku: variant.sku, is_archived: false }];
  const activeSnapshot = options.stagedSnapshot ?? snapshot;
  const sellerRow = {
    id: 'seller-profile-1',
    approval_status: SellerApprovalStatus.APPROVED,
    seller_status: options.sellerBlocked ? SellerAccountStatus.BLOCKED : SellerAccountStatus.ACTIVE,
    archived_at: null,
    variant_limit: options.variantLimit ?? 10,
    variant_limit_unlimited: options.variantLimitUnlimited ?? false,
    inventory_cutover_completed: options.cutoverCompleted ?? false,
  };
  const query = vi.fn(async (sql: string, parameters?: unknown[]) => {
    calls.push({ sql, parameters });
    if (sql.startsWith('SELECT category_id FROM products WHERE id=')) {
      return options.owner === false ? [] : [{ category_id: product.category_id }];
    }
    if (sql.includes('WITH RECURSIVE category_chain')) return [{ id: product.category_id }];
    if (sql.includes('SELECT id, parent_id, is_active FROM categories')) {
      return [{ id: product.category_id, parent_id: null, is_active: true }];
    }
    if (sql.includes('FROM seller_profiles WHERE user_id')) return [sellerRow];
    if (sql.includes('SELECT id FROM seller_profiles WHERE id=$1 FOR UPDATE')) return [{ id: sellerRow.id }];
    if (sql.includes('FROM seller_profiles seller')) return [sellerRow];
    if (sql.includes('FROM products product JOIN product_revisions revision')) {
      return [{ seller_id: product.seller_id, current_category: product.category_id, snapshot: activeSnapshot }];
    }
    if (sql.includes('FROM products product JOIN seller_profiles')) return options.owner === false ? [] : [product];
    if (sql.includes('SELECT id, name, sku, price_uzs')) {
      return existingVariants.map((row, index) => ({
        ...variant,
        id: row.id,
        sku: row.sku,
        name: row.name ?? (index === 0 ? 'Standart' : `Variant ${index + 1}`),
        priceUzs: row.priceUzs ?? 1000,
        stock: options.warehouseStock ?? row.stock ?? 4,
        inventorySource: row.inventorySource ?? 'legacy',
        isDefault: row.isDefault ?? index === 0,
        isArchived: Boolean(row.is_archived),
      }));
    }
    if (sql.includes('FROM product_attribute_values value')) return [];
    if (sql.includes('SELECT id FROM product_revisions WHERE product_id')) return options.pending ? [{ id: 'revision-existing' }] : [];
    if (sql.includes('SELECT product_id FROM product_revisions')) return [{ product_id: product.id }];
    if (sql.includes('SELECT id, product_id, snapshot, status FROM product_revisions')) {
      return [{ id: 'revision-1', product_id: product.id, snapshot: activeSnapshot, status: currentRevisionStatus }];
    }
    if (sql.includes('SELECT id,seller_id,category_id FROM products WHERE id=$1')) return [{ id: product.id, seller_id: product.seller_id, category_id: product.category_id }];
    if (sql.includes('SELECT id, seller_id, name, description, category_id, status FROM products')) {
      return [{ ...product, status: options.productStatus ?? product.status }];
    }
    if (sql.includes('SELECT id, name, description, category_id, status FROM products')) {
      return [{ ...product, status: options.productStatus ?? product.status }];
    }
    if (sql.includes('FROM product_variants WHERE product_id')) {
      return existingVariants.map((row) => ({
        price_uzs: row.priceUzs ?? 1000,
        stock: options.warehouseStock ?? row.stock ?? 4,
        inventorySource: row.inventorySource ?? 'legacy',
        seller_warehouse_code: null,
        ...row,
      }));
    }
    if (sql.includes('SELECT id, sku FROM product_variants WHERE sku')) {
      return existingVariants.map((row) => ({ id: row.id, sku: row.sku }));
    }
    if (sql.includes('SELECT id FROM categories')) return [{ id: 'category-1' }];
    if (sql.startsWith('UPDATE products SET name')) currentProductName = String(parameters?.[1]);
    if (sql.startsWith('UPDATE product_variants SET name') && options.failProductApply) throw new Error('variant update failed');
    if (sql.startsWith('UPDATE product_revisions SET status')) {
      currentRevisionStatus = parameters?.[1] as ProductRevisionStatus;
      return [{ id: 'revision-1' }];
    }
    if (sql.includes('SELECT id, category_id, status FROM products')) return [{ id: product.id, category_id: product.category_id, status: ProductStatus.PENDING_REVIEW }];
    if (sql.startsWith('UPDATE products SET status')) return [{ id: product.id }];
    return [];
  });
  const savedRevision = {
    id: 'revision-1', productId: product.id, snapshot, status: ProductRevisionStatus.PENDING_REVIEW,
    rejectionReason: null, reviewedAt: null, createdAt: new Date('2026-01-01T00:00:00Z'),
  };
  const revisionRepository = {
    create: vi.fn((input) => input),
    save: vi.fn(async (input) => ({ ...savedRevision, ...input, productId: product.id })),
    update: vi.fn(),
  };
  const manager = {
    query,
    getRepository: vi.fn(() => revisionRepository),
  } as unknown as EntityManager;
  let tail = Promise.resolve();
  const transaction = vi.fn((callback) => {
    const run = tail.then(async () => {
      const beforeName = currentProductName;
      const beforeRevisionStatus = currentRevisionStatus;
      try {
        return await callback(manager);
      } catch (error) {
        currentProductName = beforeName;
        currentRevisionStatus = beforeRevisionStatus;
        throw error;
      }
    });
    tail = run.then(() => undefined, () => undefined);
    return run;
  });
  const attributeValues = {
    normalizeSnapshotValues: vi.fn(async (_manager: EntityManager, _categoryId: string, values: unknown[]) => values),
    validateRequired: vi.fn().mockResolvedValue(undefined),
  };
  return {
    service: new ProductRevisionsService({ transaction, query } as unknown as DataSource, attributeValues as never),
    transaction, query, calls, revisionRepository, attributeValues,
    get revisionStatus() { return currentRevisionStatus; },
    get currentProductName() { return currentProductName; },
  };
}

describe('ProductRevisionsService', () => {
  it('keeps warehouse stock above int32 exact in revision snapshots', async () => {
    const f = fixture({ warehouseStock: '3000000000' });
    const result = await f.service.create('seller-user-1', product.id, { name: 'Renamed' });
    expect(result.snapshot.variants[0]?.stock).toBe(3_000_000_000);
    const aggregateQueries = f.calls.filter(({ sql }) => sql.includes('SUM(wi.on_hand_quantity'));
    expect(aggregateQueries.length).toBeGreaterThan(0);
    expect(aggregateQueries.every(({ sql }) => sql.includes('wi.on_hand_quantity::numeric') && !sql.includes('::integer'))).toBe(true);
  });

  it('rejects warehouse aggregate values above Number.MAX_SAFE_INTEGER while validating a revision', async () => {
    const f = fixture({ warehouseStock: '9007199254740992' });
    await expect(f.service.create('seller-user-1', product.id, { name: 'Renamed' }))
      .rejects.toBeInstanceOf(InternalServerErrorException);
    const approval = fixture({ warehouseStock: '9007199254740992' });
    await expect(approval.service.approveRevision('revision-1', 'admin-1'))
      .rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('stages a full revision snapshot and leaves the approved product untouched', async () => {
    const f = fixture();
    const result = await f.service.create('seller-user-1', product.id, { name: 'New name' });
    expect(result).toMatchObject({ status: ProductRevisionStatus.PENDING_REVIEW, snapshot: expect.objectContaining({ name: 'New name', variants: [variant], attributes: [] }) });
    expect(result.snapshot.variants[0]?.inventorySource).toBe('legacy');
    expect(f.revisionRepository.save).toHaveBeenCalledOnce();
    expect(f.calls.some(({ sql }) => sql.startsWith('UPDATE products SET name'))).toBe(false);
  });

  it('stages new revision variants with the seller cutover inventory source', async () => {
    const createInput = {
      variants: [
        { id: variant.id, name: variant.name, isDefault: true, isArchived: false },
        { name: 'Blue', priceUzs: 1200, stock: 0, isDefault: false, isArchived: false },
      ],
    };
    const legacy = await fixture().service.create('seller-user-1', product.id, createInput);
    expect(legacy.snapshot.variants[1]).toMatchObject({ inventorySource: 'legacy', stock: 0 });

    const cutover = await fixture({ cutoverCompleted: true }).service.create('seller-user-1', product.id, createInput);
    expect(cutover.snapshot.variants[1]).toMatchObject({ inventorySource: 'warehouse', stock: 0 });
  });

  it('requires ownership and prevents a second pending revision for the product', async () => {
    await expect(fixture({ owner: false }).service.create('seller-user-2', product.id, { name: 'Changed' }))
      .rejects.toBeInstanceOf(NotFoundException);
    await expect(fixture({ pending: true }).service.create('seller-user-1', product.id, { name: 'Changed' }))
      .rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects empty revision edits and client supplied SKU for a new variant', async () => {
    await expect(fixture().service.create('seller-user-1', product.id, {}))
      .rejects.toBeInstanceOf(BadRequestException);
    const f = fixture();
    await expect(f.service.create('seller-user-1', product.id, {
      variants: [{ name: 'Blue', sku: 'CLIENT-SKU', priceUzs: 100, stock: 1, isDefault: false, isArchived: false }],
    })).rejects.toThrow('Yangi variant SKU’sini tizim yaratadi');
  });

  it('applies an approved snapshot transactionally and preserves variant SKU', async () => {
    const f = fixture();
    await expect(f.service.approveRevision('revision-1', 'admin-1')).resolves.toMatchObject({
      status: ProductRevisionStatus.APPROVED,
    });
    expect(f.calls.find(({ sql }) => sql.startsWith('UPDATE products SET name'))?.parameters)
      .toEqual([product.id, 'New name', 'Old description', 'category-1']);
    const variantUpdate = f.calls.find(({ sql }) => sql.startsWith('UPDATE product_variants SET name='));
    expect(variantUpdate?.sql).toBeDefined();
    expect(variantUpdate?.sql).not.toContain('price_uzs');
    expect(variantUpdate?.sql).not.toContain('stock');
    expect(variantUpdate?.sql).not.toContain('seller_warehouse_code');
    expect(f.calls.some(({ sql }) => sql.includes('SET sku'))).toBe(false);
    expect(f.revisionStatus).toBe(ProductRevisionStatus.APPROVED);
  });

  it('applies a pre-cutover staged new variant as warehouse-managed after cutover', async () => {
    const f = fixture({
      cutoverCompleted: true,
      stagedSnapshot: {
        ...snapshot,
        variants: [
          variant,
          {
            id: null,
            name: 'Blue',
            sku: 'ESV-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
            priceUzs: 1200,
            stock: 0,
            inventorySource: 'legacy',
            sellerWarehouseCode: null,
            manufacturerBarcode: null,
            isDefault: false,
            isArchived: false,
          },
        ],
      },
    });

    await expect(f.service.approveRevision('revision-1', 'admin-1')).resolves.toMatchObject({
      status: ProductRevisionStatus.APPROVED,
    });
    const insert = f.calls.find(({ sql }) => sql.includes('INSERT INTO product_variants'));
    expect(insert?.parameters).toEqual([
      product.id, 'Blue', 'ESV-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 1200, 0,
      'warehouse', null, null, false, false,
    ]);
    expect(f.revisionStatus).toBe(ProductRevisionStatus.APPROVED);
  });

  it('rejects post-cutover approval of a new variant with nonzero legacy stock atomically', async () => {
    const f = fixture({
      cutoverCompleted: true,
      stagedSnapshot: {
        ...snapshot,
        name: 'Must not apply',
        variants: [
          variant,
          {
            id: null,
            name: 'Blue',
            sku: 'ESV-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
            priceUzs: 1200,
            stock: 3,
            inventorySource: 'legacy',
            sellerWarehouseCode: null,
            manufacturerBarcode: null,
            isDefault: false,
            isArchived: false,
          },
        ],
      },
    });

    await expect(f.service.approveRevision('revision-1', 'admin-1')).rejects.toBeInstanceOf(ConflictException);
    expect(f.calls.some(({ sql }) => sql.startsWith('UPDATE products SET name'))).toBe(false);
    expect(f.calls.some(({ sql }) => sql.includes('INSERT INTO product_variants'))).toBe(false);
    expect(f.currentProductName).toBe('Old name');
    expect(f.revisionStatus).toBe(ProductRevisionStatus.PENDING_REVIEW);
  });

  it('rejects ambiguous legacy snapshots with a new variant but accepts existing-only snapshots', async () => {
    const legacyExistingVariant: ProductRevisionSnapshot['variants'][number] = { ...variant };
    delete legacyExistingVariant.inventorySource;
    const existingOnly = fixture({
      cutoverCompleted: true,
      stagedSnapshot: { ...snapshot, variants: [legacyExistingVariant] },
    });
    await expect(existingOnly.service.approveRevision('revision-1', 'admin-1')).resolves.toMatchObject({
      status: ProductRevisionStatus.APPROVED,
    });
    expect(existingOnly.calls.some(({ sql }) => sql.includes('INSERT INTO product_variants'))).toBe(false);

    const ambiguous = fixture({
      cutoverCompleted: true,
      stagedSnapshot: {
        ...snapshot,
        variants: [
          variant,
          {
            id: null,
            name: 'Blue',
            sku: 'ESV-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
            priceUzs: 1200,
            stock: 0,
            sellerWarehouseCode: null,
            manufacturerBarcode: null,
            isDefault: false,
            isArchived: false,
          },
        ],
      },
    });
    await expect(ambiguous.service.approveRevision('revision-1', 'admin-1')).rejects.toThrow(
      'Eski Revision snapshotida yangi Variant inventorySource qiymati yo‘q; qayta yuboring',
    );
    expect(ambiguous.revisionStatus).toBe(ProductRevisionStatus.PENDING_REVIEW);
    expect(ambiguous.calls.some(({ sql }) => sql.startsWith('UPDATE products SET name'))).toBe(false);
  });

  it('preserves live price, stock, and warehouse code when staging and approving existing variant revisions', async () => {
    const f = fixture({
      cutoverCompleted: true,
      existingVariants: [{
        id: variant.id,
        sku: variant.sku,
        priceUzs: 55000,
        stock: 9,
        inventorySource: 'warehouse',
        is_archived: false,
      }],
    });
    const staged = await f.service.create('seller-user-1', product.id, {
      variants: [{
        id: variant.id,
        name: 'Renamed Standart',
        priceUzs: 1000,
        stock: 1,
        sellerWarehouseCode: 'STALE-BIN',
        isDefault: true,
        isArchived: false,
      }],
    });
    expect(staged.snapshot).toMatchObject({
      variants: [expect.objectContaining({
        id: variant.id,
        name: 'Renamed Standart',
        priceUzs: 55000,
        stock: 9,
        inventorySource: 'warehouse',
        sellerWarehouseCode: null,
      })],
    });

    await expect(fixture({
      existingVariants: [{
        id: variant.id,
        sku: variant.sku,
        priceUzs: 55000,
        stock: 9,
        inventorySource: 'warehouse',
        is_archived: false,
      }],
      cutoverCompleted: true,
    }).service.create('seller-user-1', product.id, {
      variants: [{ id: variant.id, name: 'Renamed without price', isDefault: true, isArchived: false }],
    })).resolves.toMatchObject({ status: ProductRevisionStatus.PENDING_REVIEW });

    const g = fixture({
      cutoverCompleted: true,
      existingVariants: [{
        id: variant.id,
        sku: variant.sku,
        priceUzs: 55000,
        stock: 9,
        inventorySource: 'warehouse',
        is_archived: false,
      }],
      stagedSnapshot: {
        name: 'New name',
        description: null,
        categoryId: 'category-1',
        variants: [{
          ...variant,
          name: 'Updated Standart',
          priceUzs: 1000,
          stock: 4,
          sellerWarehouseCode: 'OLD-BIN',
        }],
        attributes: [],
      },
    });
    await g.service.approveRevision('revision-1', 'admin-1');
    const variantUpdate = g.calls.find(({ sql }) => sql.startsWith('UPDATE product_variants SET name='));
    expect(variantUpdate?.sql).not.toContain('price_uzs');
    expect(variantUpdate?.sql).not.toContain('stock');
    expect(variantUpdate?.sql).not.toContain('inventory_source');
    expect(variantUpdate?.sql).not.toContain('seller_warehouse_code');
  });

  it('rejects with a required reason without applying product data', async () => {
    const f = fixture();
    await expect(f.service.rejectRevision('revision-1', 'admin-1', '  '))
      .rejects.toBeInstanceOf(BadRequestException);
    await f.service.rejectRevision('revision-1', 'admin-1', 'Incorrect details');
    expect(f.calls.some(({ sql }) => sql.startsWith('UPDATE products SET name'))).toBe(false);
    expect(f.revisionStatus).toBe(ProductRevisionStatus.REJECTED);
  });

  it('rolls back apply errors and serializes parallel approval attempts with product row locks', async () => {
    const broken = fixture({ failProductApply: true });
    await expect(broken.service.approveRevision('revision-1', 'admin-1')).rejects.toThrow('variant update failed');
    expect(broken.revisionStatus).toBe(ProductRevisionStatus.PENDING_REVIEW);
    expect(broken.currentProductName).toBe('Old name');

    const concurrent = fixture();
    const results = await Promise.allSettled([
      concurrent.service.approveRevision('revision-1', 'admin-1'),
      concurrent.service.approveRevision('revision-1', 'admin-2'),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({
      status: 'rejected', reason: expect.any(ConflictException),
    });
    const productLock = concurrent.calls.findIndex(({ sql }) => sql.includes('FROM products WHERE id = $1 FOR UPDATE'));
    const revisionLock = concurrent.calls.findIndex(({ sql }) => sql.includes('FROM product_revisions WHERE id = $1 AND product_id = $2 FOR UPDATE'));
    expect(productLock).toBeLessThan(revisionLock);
  });

  it('rechecks required values before first product approval and requires product rejection reason', async () => {
    const f = fixture({ productStatus: ProductStatus.PENDING_REVIEW });
    await f.service.approveProduct(product.id, 'admin-1');
    expect(f.attributeValues.validateRequired).toHaveBeenCalled();
    await expect(f.service.rejectProduct(product.id, 'admin-1', '')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('applies revision variants and attribute values when approved', async () => {
    const f = fixture();
    snapshot.attributes = [{ attributeDefinitionId: 'attribute-1', value: 'linen' }];
    try {
      await f.service.approveRevision('revision-1', 'admin-1');
      expect(f.calls.some(({ sql }) =>
        sql.includes('UPDATE product_attribute_values SET is_archived = true'),
      )).toBe(true);
      expect(f.calls.some(({ sql }) =>
        sql.includes('INSERT INTO product_attribute_values'),
      )).toBe(true);
      expect(f.calls.some(({ sql }) =>
        sql.startsWith('UPDATE product_variants SET name='),
      )).toBe(true);
    } finally {
      snapshot.attributes = [];
    }
  });

  it('one approve or reject action wins when both are submitted in parallel', async () => {
    const f = fixture();
    const outcomes = await Promise.allSettled([
      f.service.approveRevision('revision-1', 'admin-1'),
      f.service.rejectRevision('revision-1', 'admin-2', 'Incorrect details'),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === 'rejected')).toHaveLength(1);
  });

  it('enforces seller variant limit when adding one or multiple new variants in a revision', async () => {
    await expect(fixture({ variantLimit: 1 }).service.create('seller-user-1', product.id, {
      variants: [
        { id: variant.id, name: 'Standart', priceUzs: 1000, stock: 4, isDefault: true, isArchived: false },
        { name: 'Blue', priceUzs: 1200, stock: 2, isDefault: false, isArchived: false },
      ],
    })).rejects.toThrow(new ConflictException('Variant limiti tugagan'));

    await expect(fixture({ variantLimit: 3 }).service.create('seller-user-1', product.id, {
      variants: [
        { id: variant.id, name: 'Standart', priceUzs: 1000, stock: 4, isDefault: true, isArchived: false },
        { name: 'Blue', priceUzs: 1200, stock: 2, isDefault: false, isArchived: false },
        { name: 'Red', priceUzs: 1300, stock: 2, isDefault: false, isArchived: false },
        { name: 'Green', priceUzs: 1400, stock: 2, isDefault: false, isArchived: false },
      ],
    })).rejects.toThrow(new ConflictException('Variant limiti tugagan'));

    await expect(fixture({ variantLimit: 3 }).service.create('seller-user-1', product.id, {
      variants: [
        { id: variant.id, name: 'Standart', priceUzs: 1000, stock: 4, isDefault: true, isArchived: false },
        { name: 'Blue', priceUzs: 1200, stock: 2, isDefault: false, isArchived: false },
        { name: 'Red', priceUzs: 1300, stock: 2, isDefault: false, isArchived: false },
      ],
    })).resolves.toMatchObject({ status: ProductRevisionStatus.PENDING_REVIEW });
  });

  it('allows resubmitting existing variants at or above limit without consuming extra capacity', async () => {
    const existingVariants = [
      { id: 'variant-1', sku: 'ESV-1', isDefault: true, is_archived: false },
      { id: 'variant-2', sku: 'ESV-2', isDefault: false, is_archived: false },
    ];
    await expect(fixture({ variantLimit: 1, existingVariants }).service.create('seller-user-1', product.id, {
      variants: [
        { id: 'variant-1', name: 'Standart updated', priceUzs: 1100, stock: 4, isDefault: true, isArchived: false },
        { id: 'variant-2', name: 'Blue updated', priceUzs: 1200, stock: 3, isDefault: false, isArchived: false },
      ],
    })).resolves.toMatchObject({ status: ProductRevisionStatus.PENDING_REVIEW });

    await expect(fixture({ variantLimit: 0, existingVariants }).service.create('seller-user-1', product.id, {
      name: 'Only title change',
    })).resolves.toMatchObject({ status: ProductRevisionStatus.PENDING_REVIEW });
  });

  it('frees a slot when archiving a variant, checks limit when restoring, and honors unlimited', async () => {
    await expect(fixture({
      variantLimit: 1,
      existingVariants: [
        { id: 'variant-1', sku: 'ESV-1', isDefault: true, is_archived: false },
      ],
    }).service.create('seller-user-1', product.id, {
      variants: [
        { id: 'variant-1', name: 'Standart', priceUzs: 1000, stock: 0, isDefault: true, isArchived: true },
        { name: 'Blue', priceUzs: 1200, stock: 2, isDefault: false, isArchived: false },
      ],
    })).resolves.toMatchObject({ status: ProductRevisionStatus.PENDING_REVIEW });

    await expect(fixture({
      variantLimit: 1,
      existingVariants: [
        { id: 'variant-1', sku: 'ESV-1', isDefault: true, is_archived: false },
        { id: 'variant-2', sku: 'ESV-2', isDefault: false, is_archived: true },
      ],
    }).service.create('seller-user-1', product.id, {
      variants: [
        { id: 'variant-1', name: 'Standart', priceUzs: 1000, stock: 4, isDefault: true, isArchived: false },
        { id: 'variant-2', name: 'Blue', priceUzs: 1200, stock: 2, isDefault: false, isArchived: false },
      ],
    })).rejects.toThrow(new ConflictException('Variant limiti tugagan'));

    await expect(fixture({ variantLimit: 0, variantLimitUnlimited: true }).service.create('seller-user-1', product.id, {
      variants: [
        { id: variant.id, name: 'Standart', priceUzs: 1000, stock: 4, isDefault: true, isArchived: false },
        { name: 'Blue', priceUzs: 1200, stock: 2, isDefault: false, isArchived: false },
        { name: 'Red', priceUzs: 1300, stock: 2, isDefault: false, isArchived: false },
      ],
    })).resolves.toMatchObject({ status: ProductRevisionStatus.PENDING_REVIEW });
  });

  it('re-checks seller variant capacity when approving a staged revision and blocks blocked sellers', async () => {
    await expect(fixture({ sellerBlocked: true }).service.create('seller-user-1', product.id, {
      name: 'Blocked update',
    })).rejects.toBeInstanceOf(ForbiddenException);

    await expect(fixture({
      variantLimit: 1,
      stagedSnapshot: {
        name: 'Updated',
        description: null,
        categoryId: 'category-1',
        variants: [
          variant,
          {
            id: null,
            name: 'Blue',
            sku: 'ESV-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
            priceUzs: 1200,
            stock: 2,
            inventorySource: 'legacy',
            sellerWarehouseCode: null,
            manufacturerBarcode: null,
            isDefault: false,
            isArchived: false,
          },
        ],
        attributes: [],
      },
    }).service.approveRevision('revision-1', 'admin-1')).rejects.toThrow(new ConflictException('Variant limiti tugagan'));
  });
});
