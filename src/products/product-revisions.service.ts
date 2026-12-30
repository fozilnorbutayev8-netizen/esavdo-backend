import { randomUUID } from 'node:crypto';
import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, InternalServerErrorException, NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { SellerAccountStatus, SellerApprovalStatus, SellerProfile } from '../modules/sellers/seller-profile.entity.js';
import { CreateProductRevisionDto } from './dto/create-product-revision.dto.js';
import { ProductAttributeInputDto } from './dto/product-attribute-value.dto.js';
import { ProductAttributeValuesService } from './product-attribute-values.service.js';
import { lockCategoryAncestors } from './categories/category-locking.js';
import { Product, ProductStatus } from './product.entity.js';
import { ProductRevision, ProductRevisionSnapshot, ProductRevisionStatus } from './product-revision.entity.js';

type ProductRow = { id: string; seller_id?: string; name: string; description: string | null; category_id: string; status: ProductStatus };
type SellerRow = {
  id: string;
  approval_status: SellerApprovalStatus;
  seller_status: SellerAccountStatus;
  archived_at: Date | null;
  variant_limit: number;
  variant_limit_unlimited: boolean;
  inventory_cutover_completed: boolean;
};
type VariantRow = ProductRevisionSnapshot['variants'][number];
type AttributeRow = { attribute_definition_id: string; type: string; text_value: string | null; number_value: string | null; boolean_value: boolean | null; option_id: string | null };

@Injectable()
export class ProductRevisionsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly attributeValues: ProductAttributeValuesService,
  ) {}

  async create(userId: string, productId: string, changes: CreateProductRevisionDto) {
    if (!Object.keys(changes).length) throw new BadRequestException('Revision uchun kamida bitta o‘zgarish yuboring');
    try {
      return await this.dataSource.transaction(async (manager) => {
        const seller = await this.getWritableSeller(manager, userId);
        const categoryRows = await manager.query('SELECT category_id FROM products WHERE id=$1 AND seller_id=$2', [productId, seller.id]) as Array<{ category_id: string }>;
        if (!categoryRows[0]) throw new NotFoundException('Mahsulot topilmadi');
        await lockCategoryAncestors(manager, [categoryRows[0].category_id, ...(changes.categoryId ? [changes.categoryId] : [])]);
        const product = await this.getOwnedProduct(manager, userId, productId, true);
        if (product.status !== ProductStatus.APPROVED) {
          throw new ConflictException('Revision faqat tasdiqlangan mahsulot uchun yaratiladi');
        }
        const pending = await manager.query(
          `SELECT id FROM product_revisions WHERE product_id = $1 AND status = $2`,
          [productId, ProductRevisionStatus.PENDING_REVIEW],
        );
        if (pending.length) throw new ConflictException('Mahsulotda ko‘rib chiqilayotgan revision mavjud');

        const current = await this.loadSnapshot(manager, product);
        const categoryId = changes.categoryId ?? current.categoryId;
        const category = await manager.query('SELECT id FROM categories WHERE id = $1 AND is_active = true', [categoryId]);
        if (!category.length) throw new BadRequestException('Faol kategoriya tanlanishi kerak');
        const variants = await this.validateVariants(manager, productId, changes.variants ?? current.variants, seller);
        const attributes = await this.attributeValues.normalizeSnapshotValues(
          manager, categoryId, changes.attributes ?? current.attributes,
        );
        const name = changes.name === undefined ? current.name : changes.name.trim();
        if (!name) throw new BadRequestException('Mahsulot nomi bo‘sh bo‘lmasligi kerak');
        const snapshot: ProductRevisionSnapshot = {
          name,
          description: changes.description === undefined ? current.description : changes.description?.trim() || null,
          categoryId,
          variants,
          attributes,
        };
        const repository = manager.getRepository(ProductRevision);
        const revision = await repository.save(repository.create({
          product: { id: productId } as Product,
          createdBy: { id: userId } as never,
          snapshot,
          status: ProductRevisionStatus.PENDING_REVIEW,
          rejectionReason: null,
          reviewedBy: null,
          reviewedAt: null,
        }));
        return this.toRevisionResponse({
          ...(revision as unknown as Record<string, unknown>),
          productId,
        });
      });
    } catch (error) {
      if (this.isPendingUniqueViolation(error)) {
        throw new ConflictException('Mahsulotda ko‘rib chiqilayotgan revision mavjud');
      }
      throw error;
    }
  }

  async history(userId: string, productId: string) {
    await this.getOwnedProduct(this.dataSource, userId, productId, false);
    const rows = await this.dataSource.query(
      `SELECT id, product_id, snapshot, status, rejection_reason, reviewed_at, created_at
       FROM product_revisions WHERE product_id = $1 ORDER BY created_at DESC, id DESC`,
      [productId],
    );
    return rows.map((row: Record<string, unknown>) => this.toRevisionResponse(row));
  }

  async pendingRevisions() {
    return this.dataSource.query(
      `SELECT revision.id, revision.product_id, revision.snapshot, revision.created_by_user_id,
        revision.created_at, product.name AS current_name, seller.business_name
       FROM product_revisions revision
       JOIN products product ON product.id = revision.product_id
       JOIN seller_profiles seller ON seller.id = product.seller_id
       WHERE revision.status = $1 ORDER BY revision.created_at, revision.id`,
      [ProductRevisionStatus.PENDING_REVIEW],
    );
  }

  async revisionDetails(revisionId: string) {
    const rows = await this.dataSource.query(
      `SELECT id, product_id, created_by_user_id, snapshot, status, rejection_reason,
        reviewed_by_user_id, reviewed_at, created_at
       FROM product_revisions WHERE id = $1`,
      [revisionId],
    );
    if (!rows[0]) throw new NotFoundException('Revision topilmadi');
    return this.toRevisionResponse(rows[0]);
  }

  async approveRevision(revisionId: string, adminUserId: string) {
    return this.dataSource.transaction(async (manager) => {
      const productId = await this.getRevisionProductId(manager, revisionId);
      const hint = await manager.query(
        `SELECT product.seller_id, product.category_id AS current_category, revision.snapshot
         FROM products product JOIN product_revisions revision ON revision.product_id=product.id
         WHERE product.id=$1 AND revision.id=$2`, [productId, revisionId],
      ) as Array<{ seller_id: string; current_category: string; snapshot: ProductRevisionSnapshot }>;
      if (!hint[0]) throw new NotFoundException('Revision topilmadi');
      const lockedSeller = await manager.query(
        'SELECT id FROM seller_profiles WHERE id=$1 FOR UPDATE', [hint[0].seller_id],
      ) as Array<{ id: string }>;
      if (!lockedSeller[0]) throw new NotFoundException('Seller profili topilmadi');
      await lockCategoryAncestors(manager, [hint[0].current_category, hint[0].snapshot.categoryId]);
      await this.lockProduct(manager, productId);
      const revision = await this.getPendingRevision(manager, revisionId, productId);
      const productRows = await manager.query(
        'SELECT id, seller_id, name, description, category_id, status FROM products WHERE id = $1 FOR UPDATE', [productId],
      ) as ProductRow[];
      const product = productRows[0];
      if (!product || product.status !== ProductStatus.APPROVED && product.status !== ProductStatus.SUSPENDED) {
        throw new ConflictException('Revision faqat approved yoki suspended mahsulotga qo‘llanadi');
      }
      const seller = await this.getSellerByProduct(manager, product);
      const snapshot = await this.validateSnapshotForApply(manager, productId, revision.snapshot as ProductRevisionSnapshot, seller);
      await this.applySnapshot(manager, productId, snapshot);
      await manager.query(
        'UPDATE product_revisions SET status=$2, reviewed_by_user_id=$3, reviewed_at=now(), updated_at=now() WHERE id=$1 AND status=$4',
        [revisionId, ProductRevisionStatus.APPROVED, adminUserId, ProductRevisionStatus.PENDING_REVIEW],
      );
      return { id: revisionId, productId, status: ProductRevisionStatus.APPROVED };
    });
  }

  async rejectRevision(revisionId: string, adminUserId: string, reason: string) {
    const rejectionReason = reason?.trim();
    if (!rejectionReason) throw new BadRequestException('Rad etish sababi majburiy');
    return this.dataSource.transaction(async (manager) => {
      const productId = await this.getRevisionProductId(manager, revisionId);
      await this.lockProduct(manager, productId);
      await this.getPendingRevision(manager, revisionId, productId);
      await manager.query(
        'UPDATE product_revisions SET status=$2, rejection_reason=$3, reviewed_by_user_id=$4, reviewed_at=now(), updated_at=now() WHERE id=$1 AND status=$5',
        [revisionId, ProductRevisionStatus.REJECTED, rejectionReason, adminUserId, ProductRevisionStatus.PENDING_REVIEW],
      );
      return { id: revisionId, productId, status: ProductRevisionStatus.REJECTED };
    });
  }

  async pendingProducts() {
    return this.dataSource.query(
      `SELECT id, seller_id, category_id, name, description, status, created_at
       FROM products WHERE status = $1 ORDER BY created_at, id`,
      [ProductStatus.PENDING_REVIEW],
    );
  }

  async approveProduct(productId: string, adminUserId: string) {
    return this.dataSource.transaction(async (manager) => {
      const product = await this.lockProduct(manager, productId);
      if (product.status !== ProductStatus.PENDING_REVIEW) throw new ConflictException('Mahsulot pending_review holatida emas');
      await this.attributeValues.validateRequired(productId, product.category_id, manager);
      await manager.getRepository(Product).update({ id: productId, status: ProductStatus.PENDING_REVIEW }, {
        status: ProductStatus.APPROVED,
        rejectionReason: null,
        reviewedByUserId: adminUserId,
        reviewedAt: new Date(),
      });
      return { id: productId, status: ProductStatus.APPROVED, reviewedBy: adminUserId };
    });
  }

  async rejectProduct(productId: string, adminUserId: string, reason: string) {
    const rejectionReason = reason?.trim();
    if (!rejectionReason) throw new BadRequestException('Rad etish sababi majburiy');
    return this.dataSource.transaction(async (manager) => {
      const product = await this.lockProduct(manager, productId);
      if (product.status !== ProductStatus.PENDING_REVIEW) throw new ConflictException('Mahsulot pending_review holatida emas');
      await manager.query(
        'UPDATE products SET status = $2, rejection_reason = $3, reviewed_by_user_id = $4, reviewed_at = now(), updated_at = now() WHERE id = $1',
        [productId, ProductStatus.REJECTED, rejectionReason, adminUserId],
      );
      return { id: productId, status: ProductStatus.REJECTED, reason: rejectionReason, reviewedBy: adminUserId };
    });
  }

  async suspendProduct(productId: string, adminUserId: string) {
    return this.dataSource.transaction(async (manager) => {
      const product = await this.lockProduct(manager, productId);
      if (product.status !== ProductStatus.APPROVED) throw new ConflictException('Faqat tasdiqlangan mahsulot suspended qilinadi');
      await manager.query(
        'UPDATE products SET status = $2, reviewed_by_user_id = $3, reviewed_at = now(), updated_at = now() WHERE id = $1',
        [productId, ProductStatus.SUSPENDED, adminUserId],
      );
      return { id: productId, status: ProductStatus.SUSPENDED };
    });
  }

  private async loadSnapshot(manager: EntityManager, product: ProductRow): Promise<ProductRevisionSnapshot> {
    const variantRows = await manager.query(
      `SELECT id, name, sku, price_uzs AS "priceUzs",
        CASE WHEN product_variants.inventory_source='warehouse' THEN
          COALESCE((SELECT SUM(wi.on_hand_quantity::numeric) FROM warehouse_inventories wi JOIN warehouses w ON w.id=wi.warehouse_id AND w.is_active=true WHERE wi.variant_id=product_variants.id),0)
          ELSE stock END AS stock,
        inventory_source AS "inventorySource", seller_warehouse_code AS "sellerWarehouseCode",
        manufacturer_barcode AS "manufacturerBarcode",
        is_default AS "isDefault", is_archived AS "isArchived"
       FROM product_variants WHERE product_id = $1 ORDER BY is_default DESC, created_at, id`, [product.id],
    ) as Array<Omit<VariantRow, 'stock'> & { stock: unknown }>;
    const variants: VariantRow[] = variantRows.map((row) => ({ ...row, stock: this.parseSafeWarehouseStock(row.stock) }));
    const attributeRows = await manager.query(
      `SELECT value.attribute_definition_id, definition.type, value.text_value,
        value.number_value, value.boolean_value, value.option_id
       FROM product_attribute_values value
       JOIN attribute_definitions definition ON definition.id = value.attribute_definition_id
       WHERE value.product_id = $1 AND value.is_archived = false`, [product.id],
    ) as AttributeRow[];
    return {
      name: product.name,
      description: product.description,
      categoryId: product.category_id,
      variants,
      attributes: attributeRows.map((row) => row.type === 'select'
        ? { attributeDefinitionId: row.attribute_definition_id, optionId: row.option_id! }
        : {
            attributeDefinitionId: row.attribute_definition_id,
            value: row.type === 'text' ? row.text_value : row.type === 'number' ? Number(row.number_value) : row.boolean_value,
          }),
    };
  }

  private async validateVariants(
    manager: EntityManager,
    productId: string,
    inputs: ProductRevisionSnapshot['variants'] | NonNullable<CreateProductRevisionDto['variants']>,
    seller: SellerProfile,
    allowStagedSku = false,
  ): Promise<ProductRevisionSnapshot['variants']> {
    const currentRows = await manager.query(
      `SELECT id, sku, is_archived, price_uzs, inventory_source AS "inventorySource",
        CASE WHEN product_variants.inventory_source='warehouse' THEN
          COALESCE((SELECT SUM(wi.on_hand_quantity::numeric) FROM warehouse_inventories wi JOIN warehouses w ON w.id=wi.warehouse_id AND w.is_active=true WHERE wi.variant_id=product_variants.id),0)
          ELSE stock END AS stock,
        seller_warehouse_code FROM product_variants WHERE product_id = $1`,
      [productId],
    ) as Array<{
      id: string;
      sku: string;
      is_archived?: boolean;
      price_uzs?: number;
      stock?: unknown;
      inventorySource?: 'legacy' | 'warehouse';
      seller_warehouse_code?: string | null;
    }>;
    const current = new Map(
      currentRows.map((row) => [
        row.id,
        {
          sku: row.sku,
          isArchived: Boolean(row.is_archived),
          priceUzs: row.price_uzs,
          stock: row.stock === undefined ? undefined : this.parseSafeWarehouseStock(row.stock),
          inventorySource: row.inventorySource,
          sellerWarehouseCode: row.seller_warehouse_code,
        },
      ]),
    );
    const seenIds = new Set<string>();
    const variants = inputs.map((input) => {
      if (!input.name?.trim()) throw new BadRequestException('Variant snapshot qiymatlari noto‘g‘ri');
      if (input.priceUzs !== undefined && (!Number.isInteger(input.priceUzs) || input.priceUzs < 0)) {
        throw new BadRequestException('Variant snapshot qiymatlari noto‘g‘ri');
      }
      if (input.stock !== undefined && (!Number.isInteger(input.stock) || input.stock < 0)) {
        throw new BadRequestException('Variant snapshot qiymatlari noto‘g‘ri');
      }
      let sku: string;
      let priceUzs: number;
      let stock: number;
      let inventorySource: 'legacy' | 'warehouse';
      let sellerWarehouseCode: string | null;
      if (input.id) {
        const existingVariant = current.get(input.id);
        if (!existingVariant) throw new BadRequestException('Variant ushbu mahsulotga tegishli emas');
        if (seenIds.has(input.id)) throw new BadRequestException('Variant snapshot’da takrorlangan');
        seenIds.add(input.id);
        if (input.sku !== undefined && input.sku !== existingVariant.sku) throw new BadRequestException('Mavjud variant SKU’si o‘zgarmas');
        sku = existingVariant.sku;
        priceUzs = !allowStagedSku && existingVariant.priceUzs !== undefined
          ? existingVariant.priceUzs
          : (input.priceUzs ?? 0);
        stock = !allowStagedSku && existingVariant.stock !== undefined
          ? existingVariant.stock
          : (input.stock ?? 0);
        if (existingVariant.inventorySource !== 'legacy' && existingVariant.inventorySource !== 'warehouse') {
          throw new InternalServerErrorException('Variant inventory source qiymati yaroqsiz');
        }
        inventorySource = existingVariant.inventorySource;
        sellerWarehouseCode = !allowStagedSku && existingVariant.sellerWarehouseCode !== undefined
          ? existingVariant.sellerWarehouseCode
          : (input.sellerWarehouseCode?.trim() || null);
      } else {
        if (input.priceUzs === undefined) throw new BadRequestException('Variant snapshot qiymatlari noto‘g‘ri');
        if (input.sku) {
          if (!allowStagedSku || !/^ESV-[A-F0-9]{32}$/.test(input.sku)) {
            throw new BadRequestException('Yangi variant SKU’sini tizim yaratadi');
          }
          sku = input.sku;
        } else {
          sku = `ESV-${randomUUID().replaceAll('-', '').toUpperCase()}`;
        }
        priceUzs = input.priceUzs;
        stock = input.stock ?? 0;
        if (allowStagedSku) {
          const snapshotInventorySource = 'inventorySource' in input ? input.inventorySource : undefined;
          if (snapshotInventorySource !== 'legacy' && snapshotInventorySource !== 'warehouse') {
            throw new ConflictException(
              'Eski Revision snapshotida yangi Variant inventorySource qiymati yo‘q; qayta yuboring',
            );
          }
          if (seller.inventoryCutoverCompleted) {
            if (stock > 0) {
              throw new ConflictException('Cutover’dan keyin yangi Variant uchun stock nol bo‘lishi kerak');
            }
            inventorySource = 'warehouse';
          } else {
            inventorySource = snapshotInventorySource;
          }
        } else {
          inventorySource = seller.inventoryCutoverCompleted ? 'warehouse' : 'legacy';
        }
        sellerWarehouseCode = input.sellerWarehouseCode?.trim() || null;
      }
      return {
        id: input.id ?? null, name: input.name.trim(), sku, priceUzs,
        stock, inventorySource, sellerWarehouseCode,
        manufacturerBarcode: input.manufacturerBarcode?.trim() || null,
        isDefault: input.isDefault, isArchived: input.isArchived,
      };
    });
    if (variants.filter((variant) => variant.isDefault).length !== 1 || !variants.some((variant) => !variant.isArchived)) {
      throw new BadRequestException('Snapshot’da bitta default va kamida bitta faol variant bo‘lishi kerak');
    }
    if (variants.find((variant) => variant.isDefault)?.isArchived && !variants.some((variant) => !variant.isDefault)) {
      throw new BadRequestException('Haqiqiy variant bo‘lmasdan default variantni arxivlab bo‘lmaydi');
    }
    const resultingActiveCount = variants.filter((variant) => !variant.isArchived).length;
    const addedActiveCount = variants.filter(
      (variant) => !variant.isArchived && (!variant.id || current.get(variant.id)?.isArchived === true),
    ).length;
    for (let index = 0; index < addedActiveCount; index += 1) {
      const activeCountBeforeAddition = resultingActiveCount - addedActiveCount + index;
      if (!seller.hasVariantCapacity(activeCountBeforeAddition)) {
        throw new ConflictException('Variant limiti tugagan');
      }
    }
    const collisions = await manager.query(
      'SELECT id, sku FROM product_variants WHERE sku = ANY($1::varchar[])',
      [[...new Set(variants.map((variant) => variant.sku))]],
    ) as Array<{ id: string; sku: string }>;
    const bySku = new Map(collisions.map((row) => [row.sku, row.id]));
    for (const variant of variants) {
      const collision = bySku.get(variant.sku);
      if (collision && collision !== variant.id) throw new ConflictException('SKU boshqa variantda ishlatilgan');
    }
    return variants;
  }

  private async validateSnapshotForApply(
    manager: EntityManager,
    productId: string,
    snapshot: ProductRevisionSnapshot,
    seller: SellerProfile,
  ) {
    const normalizedVariants = await this.validateVariants(manager, productId, snapshot.variants, seller, true);
    const category = await manager.query('SELECT id FROM categories WHERE id = $1 AND is_active = true', [snapshot.categoryId]);
    if (!category.length) throw new BadRequestException('Revision kategoriyasi faol emas');
    const attributes = await this.attributeValues.normalizeSnapshotValues(
      manager, snapshot.categoryId, snapshot.attributes as ProductAttributeInputDto[],
    );
    if (!snapshot.name?.trim()) throw new BadRequestException('Mahsulot nomi bo‘sh bo‘lmasligi kerak');
    return { ...snapshot, name: snapshot.name.trim(), variants: normalizedVariants, attributes };
  }

  private async applySnapshot(manager: EntityManager, productId: string, snapshot: ProductRevisionSnapshot) {
    await manager.query(
      'UPDATE products SET name = $2, description = $3, category_id = $4, updated_at = now() WHERE id = $1',
      [productId, snapshot.name, snapshot.description, snapshot.categoryId],
    );
    await manager.query('UPDATE product_variants SET is_default = false WHERE product_id = $1', [productId]);
    const includedIds = snapshot.variants.flatMap((variant) => variant.id ? [variant.id] : []);
    await manager.query(
      'UPDATE product_variants SET is_archived = true WHERE product_id = $1 AND NOT (id = ANY($2::uuid[]))',
      [productId, includedIds],
    );
    for (const variant of snapshot.variants) {
      if (variant.id) {
        await manager.query(
          `UPDATE product_variants SET name=$3,
            manufacturer_barcode=$4, is_default=$5, is_archived=$6, updated_at=now()
           WHERE id=$1 AND product_id=$2`,
          [variant.id, productId, variant.name,
            variant.manufacturerBarcode, variant.isDefault, variant.isArchived],
        );
      } else {
        await manager.query(
          `INSERT INTO product_variants
           (product_id,name,sku,price_uzs,stock,inventory_source,seller_warehouse_code,manufacturer_barcode,is_default,is_archived)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [productId, variant.name, variant.sku, variant.priceUzs, variant.stock, variant.inventorySource,
            variant.sellerWarehouseCode, variant.manufacturerBarcode, variant.isDefault, variant.isArchived],
        );
      }
    }
    await manager.query('UPDATE product_attribute_values SET is_archived = true WHERE product_id = $1', [productId]);
    for (const input of snapshot.attributes as ProductAttributeInputDto[]) {
      const value = input;
      const rawValue = value.value;
      await manager.query(
        `INSERT INTO product_attribute_values
         (product_id,attribute_definition_id,text_value,number_value,boolean_value,option_id,is_archived)
         VALUES ($1,$2,$3,$4,$5,$6,false)
         ON CONFLICT (product_id,attribute_definition_id) DO UPDATE SET
           text_value=EXCLUDED.text_value, number_value=EXCLUDED.number_value,
           boolean_value=EXCLUDED.boolean_value, option_id=EXCLUDED.option_id,
           is_archived=false, updated_at=now()`,
        [productId, value.attributeDefinitionId,
          typeof rawValue === 'string' ? rawValue : null,
          typeof rawValue === 'number' ? String(rawValue) : null,
          typeof rawValue === 'boolean' ? rawValue : null, value.optionId ?? null],
      );
    }
  }

  private async getWritableSeller(manager: EntityManager, userId: string): Promise<SellerProfile> {
    const rows = await manager.query(
      `SELECT id, approval_status, seller_status, archived_at, variant_limit,
        variant_limit_unlimited, inventory_cutover_completed
       FROM seller_profiles WHERE user_id = $1 FOR UPDATE`,
      [userId],
    ) as SellerRow[];
    const row = rows[0];
    if (!row || row.approval_status !== SellerApprovalStatus.APPROVED ||
      row.seller_status !== SellerAccountStatus.ACTIVE || row.archived_at !== null) {
      throw new ForbiddenException('Tasdiqlangan va faol seller profili talab qilinadi');
    }
    return this.toSellerLimitProfile(row);
  }

  private async getSellerByProduct(manager: EntityManager, product: ProductRow): Promise<SellerProfile> {
    const rows = await manager.query(
      `SELECT seller.id, seller.approval_status, seller.seller_status, seller.archived_at,
        seller.variant_limit, seller.variant_limit_unlimited, seller.inventory_cutover_completed
       FROM seller_profiles seller
       WHERE seller.id = $1`,
      [product.seller_id],
    ) as SellerRow[];
    if (!rows[0]) throw new NotFoundException('Seller profili topilmadi');
    return this.toSellerLimitProfile(rows[0]);
  }

  private toSellerLimitProfile(row: SellerRow): SellerProfile {
    return Object.assign(new SellerProfile(), {
      id: row.id,
      approvalStatus: row.approval_status,
      sellerStatus: row.seller_status,
      archivedAt: row.archived_at,
      variantLimit: row.variant_limit,
      variantLimitUnlimited: row.variant_limit_unlimited,
      inventoryCutoverCompleted: row.inventory_cutover_completed,
    });
  }

  /** Revision stock stays a Number; exact totals above MAX_SAFE_INTEGER fail explicitly. */
  private parseSafeWarehouseStock(value: unknown): number {
    let quantity: bigint;
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
      return value;
    }
    if (typeof value === 'bigint' && value >= 0n) {
      quantity = value;
    } else if (typeof value === 'string' && /^\d+$/.test(value)) {
      quantity = BigInt(value);
    } else {
      throw new InternalServerErrorException('Ombor qoldig‘i xavfsiz son chegarasida emas');
    }
    if (quantity > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new InternalServerErrorException('Ombor qoldig‘i xavfsiz son chegarasidan oshdi');
    }
    return Number(quantity);
  }

  private async getOwnedProduct(executor: DataSource | EntityManager, userId: string, productId: string, lock: boolean): Promise<ProductRow> {
    if (lock && executor instanceof EntityManager) {
      const discovery = await executor.query(
        `SELECT product.id, product.seller_id, product.category_id, product.name, product.description, product.status
         FROM products product JOIN seller_profiles seller ON seller.id=product.seller_id
         WHERE product.id=$1 AND seller.user_id=$2`, [productId, userId],
      ) as ProductRow[];
      if (!discovery[0]) throw new NotFoundException('Mahsulot topilmadi');
      await executor.query('SELECT id FROM seller_profiles WHERE id=$1 FOR UPDATE', [discovery[0].seller_id]);
      await lockCategoryAncestors(executor, [discovery[0].category_id]);
      const rows = await executor.query(
        `SELECT product.id, product.seller_id, product.name, product.description, product.category_id, product.status
         FROM products product JOIN seller_profiles seller ON seller.id=product.seller_id
         WHERE product.id=$1 AND seller.user_id=$2 FOR UPDATE OF product`, [productId, userId],
      ) as ProductRow[];
      if (!rows[0]) throw new NotFoundException('Mahsulot topilmadi');
      if (rows[0].seller_id !== discovery[0].seller_id || rows[0].category_id !== discovery[0].category_id) {
        throw new ConflictException('Mahsulot parallel o‘zgardi; qayta urinib ko‘ring');
      }
      return rows[0];
    }
    const rows = await executor.query(
      `SELECT product.id, product.name, product.description, product.category_id, product.status
       FROM products product JOIN seller_profiles seller ON seller.id = product.seller_id
       WHERE product.id = $1 AND seller.user_id = $2${lock ? ' FOR UPDATE OF product' : ''}`,
      [productId, userId],
    ) as ProductRow[];
    if (!rows[0]) throw new NotFoundException('Mahsulot topilmadi');
    return rows[0];
  }

  private async getRevisionProductId(manager: EntityManager, revisionId: string): Promise<string> {
    const rows = await manager.query('SELECT product_id FROM product_revisions WHERE id = $1', [revisionId]);
    if (!rows[0]) throw new NotFoundException('Revision topilmadi');
    return rows[0].product_id as string;
  }

  private async lockProduct(manager: EntityManager, productId: string): Promise<ProductRow> {
    const discovery = await manager.query('SELECT id,seller_id,category_id FROM products WHERE id=$1', [productId]) as Array<{ id: string; seller_id: string; category_id: string }>;
    if (!discovery[0]) throw new NotFoundException('Mahsulot topilmadi');
    await manager.query('SELECT id FROM seller_profiles WHERE id=$1 FOR UPDATE', [discovery[0].seller_id]);
    await lockCategoryAncestors(manager, [discovery[0].category_id]);
    const rows = await manager.query(
      'SELECT id, seller_id, name, description, category_id, status FROM products WHERE id = $1 FOR UPDATE', [productId],
    ) as ProductRow[];
    if (!rows[0]) throw new NotFoundException('Mahsulot topilmadi');
    if (rows[0].seller_id !== discovery[0].seller_id || rows[0].category_id !== discovery[0].category_id) throw new ConflictException('Mahsulot parallel o‘zgardi; qayta urinib ko‘ring');
    return rows[0];
  }

  private async getPendingRevision(manager: EntityManager, revisionId: string, productId: string) {
    const rows = await manager.query(
      'SELECT id, product_id, snapshot, status FROM product_revisions WHERE id = $1 AND product_id = $2 FOR UPDATE',
      [revisionId, productId],
    ) as Array<{ id: string; product_id: string; snapshot: ProductRevisionSnapshot; status: ProductRevisionStatus }>;
    if (!rows[0]) throw new NotFoundException('Revision topilmadi');
    if (rows[0].status !== ProductRevisionStatus.PENDING_REVIEW) throw new ConflictException('Revision allaqachon ko‘rib chiqilgan');
    return rows[0];
  }

  private toRevisionResponse(revision: Record<string, unknown>) {
    return {
      id: revision.id,
      productId: revision.productId ?? revision.product_id,
      snapshot: revision.snapshot,
      status: revision.status,
      rejectionReason: revision.rejectionReason ?? revision.rejection_reason ?? null,
      reviewedAt: revision.reviewedAt ?? revision.reviewed_at ?? null,
      createdAt: revision.createdAt ?? revision.created_at,
    };
  }

  private isPendingUniqueViolation(error: unknown): boolean {
    let current: unknown = error;
    for (let depth = 0; depth < 4 && current; depth++) {
      if (typeof current === 'object' && 'code' in current && 'constraint' in current) {
        const detail = current as { code?: string; constraint?: string };
        if (detail.code === '23505' && detail.constraint === 'UQ_product_revisions_one_pending') return true;
      }
      if (typeof current === 'object') {
        const wrapper = current as { cause?: unknown; driverError?: unknown; originalError?: unknown };
        current = wrapper.cause ?? wrapper.driverError ?? wrapper.originalError ?? null;
      } else {
        current = null;
      }
    }
    return false;
  }
}
