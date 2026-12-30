import { randomUUID } from 'node:crypto';
import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, InternalServerErrorException, NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager, Not } from 'typeorm';
import { SellerAccountStatus, SellerApprovalStatus, SellerProfile } from '../modules/sellers/seller-profile.entity.js';
import { Category } from './categories/category.entity.js';
import { lockCategoryAncestors } from './categories/category-locking.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import { CreateProductVariantDto } from './dto/create-product-variant.dto.js';
import {
  UpdateVariantOperationsDto, UpdateVariantPriceDto, UpdateVariantStockDto,
} from './dto/update-variant-operations.dto.js';
import { UpdateVariantWarehouseCodeDto } from './dto/update-variant-warehouse-code.dto.js';
import { Product, ProductStatus } from './product.entity.js';
import { ProductVariant } from './product-variant.entity.js';
import { ProductAttributeValuesService } from './product-attribute-values.service.js';
import {
  ListProductsQueryDto,
  PublicProductSort,
} from './dto/list-products-query.dto.js';

export interface PublicProductListItem {
  id: string;
  sellerId: string;
  categoryId: string;
  name: string;
  description: string | null;
  createdAt: Date;
  priceFromUzs: number;
  priceToUzs: number;
  inStock: boolean;
}

export interface PublicProductListResponse {
  data: PublicProductListItem[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

interface PublicProductListRow extends Omit<PublicProductListItem, 'priceFromUzs' | 'priceToUzs' | 'inStock'> {
  priceFromUzs: number | string;
  priceToUzs: number | string;
  inStock: boolean | string;
}

@Injectable()
export class ProductsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly productAttributeValues: ProductAttributeValuesService,
  ) {}

  async createProduct(userId: string, input: CreateProductDto) {
    return this.dataSource.transaction(async (manager) => {
      const seller = await this.getWritableSeller(manager, userId);
      const categoryLocks = await lockCategoryAncestors(manager, [input.categoryId], true);
      const productCount = await manager.getRepository(Product).count({
        where: { seller: { id: seller.id }, status: Not(ProductStatus.ARCHIVED) },
      });
      if (!seller.hasProductCapacity(productCount)) {
        throw new ConflictException('Mahsulot limiti tugagan');
      }
      const category = await manager.getRepository(Category).findOneBy({ id: input.categoryId, isActive: true });
      if (!category) throw new NotFoundException('Faol kategoriya topilmadi');
      if (!categoryLocks.has(category.id.toLowerCase())) {
        throw new ConflictException('Kategoriya daraxti parallel o‘zgardi; qayta urinib ko‘ring');
      }

      const productRepository = manager.getRepository(Product);
      const product = await productRepository.save(productRepository.create({
        seller, category, name: input.name.trim(), description: input.description?.trim() || null,
        status: ProductStatus.DRAFT,
      }));
      const variantRepository = manager.getRepository(ProductVariant);
      const variantStock = input.stock ?? 0;
      const variantInventorySource = seller.inventoryCutoverCompleted ? 'warehouse' : 'legacy';
      if (seller.inventoryCutoverCompleted && variantStock > 0) {
        throw new ConflictException('Cutover’dan keyin yangi Variant uchun stock nol bo‘lishi kerak');
      }
      const variant = await variantRepository.save(variantRepository.create({
        product, name: 'Standart', sku: this.createSku(), priceUzs: input.priceUzs,
        stock: seller.inventoryCutoverCompleted ? 0 : variantStock, inventorySource: variantInventorySource, sellerWarehouseCode: null, manufacturerBarcode: null,
        isDefault: true, isArchived: false,
      }));
      return this.toProductResponse(product, [variant]);
    });
  }

  async addVariant(userId: string, productId: string, input: CreateProductVariantDto) {
    return this.dataSource.transaction(async (manager) => {
      const seller = await this.getWritableSeller(manager, userId);
      const product = await this.getDirectlyEditableProduct(manager, productId, seller.id);
      const activeCount = await manager.getRepository(ProductVariant).count({
        where: { product: { id: product.id }, isArchived: false },
      });
      if (!seller.hasVariantCapacity(activeCount)) throw new ConflictException('Variant limiti tugagan');
      const repository = manager.getRepository(ProductVariant);
      const variantStock = input.stock ?? 0;
      const variantInventorySource = seller.inventoryCutoverCompleted ? 'warehouse' : 'legacy';
      if (seller.inventoryCutoverCompleted && variantStock > 0) {
        throw new ConflictException('Cutover’dan keyin yangi Variant uchun stock nol bo‘lishi kerak');
      }
      const variant = await repository.save(repository.create({
        product, name: input.name.trim(), sku: this.createSku(), priceUzs: input.priceUzs,
        stock: seller.inventoryCutoverCompleted ? 0 : variantStock, inventorySource: variantInventorySource, sellerWarehouseCode: input.sellerWarehouseCode?.trim() || null,
        manufacturerBarcode: input.manufacturerBarcode?.trim() || null,
        isDefault: false, isArchived: false,
      }));
      return this.toVariantResponse(variant);
    });
  }

  async archiveVariant(userId: string, productId: string, variantId: string) {
    return this.dataSource.transaction(async (manager) => {
      const seller = await this.getWritableSeller(manager, userId);
      await this.getDirectlyEditableProduct(manager, productId, seller.id);
      const variants = manager.getRepository(ProductVariant);
      const variant = await variants.findOne({
        where: { id: variantId, product: { id: productId, seller: { id: seller.id } } },
      });
      if (!variant) throw new NotFoundException('Variant topilmadi');
      if (variant.isArchived) return { success: true };
      if (variant.isDefault) {
        const realVariantCount = await variants.count({
          where: { product: { id: productId }, isDefault: false },
        });
        if (realVariantCount === 0) throw new ConflictException('Haqiqiy variant qo‘shilgandan keyin standart variantni arxivlash mumkin');
      }
      await variants.update({ id: variantId, product: { id: productId } }, { isArchived: true });
      return { success: true };
    });
  }

  async updateWarehouseCode(userId: string, productId: string, variantId: string, input: UpdateVariantWarehouseCodeDto) {
    const updated = await this.updateOperationalVariant(userId, productId, variantId, {
      sellerWarehouseCode: input.sellerWarehouseCode ?? null,
    });
    return { id: updated.id, sellerWarehouseCode: updated.sellerWarehouseCode };
  }

  async updateVariantPrice(userId: string, productId: string, variantId: string, input: UpdateVariantPriceDto) {
    const updated = await this.updateOperationalVariant(userId, productId, variantId, {
      priceUzs: input.priceUzs,
    });
    return { id: updated.id, priceUzs: updated.priceUzs };
  }

  async updateVariantStock(userId: string, productId: string, variantId: string, input: UpdateVariantStockDto) {
    const updated = await this.updateOperationalVariant(userId, productId, variantId, {
      stock: input.stock,
    });
    return { id: updated.id, stock: updated.stock };
  }

  async updateVariantOperations(userId: string, productId: string, variantId: string, input: UpdateVariantOperationsDto) {
    if (
      input.priceUzs === undefined &&
      input.stock === undefined &&
      input.sellerWarehouseCode === undefined
    ) {
      throw new BadRequestException('Yangilash uchun kamida bitta maydon yuboring');
    }
    const updated = await this.updateOperationalVariant(userId, productId, variantId, input);
    await this.applyWarehouseStock([updated]);
    return {
      id: updated.id,
      productId,
      priceUzs: updated.priceUzs,
      stock: updated.stock,
      sellerWarehouseCode: updated.sellerWarehouseCode,
    };
  }

  private async updateOperationalVariant(
    userId: string,
    productId: string,
    variantId: string,
    changes: { priceUzs?: number; stock?: number; sellerWarehouseCode?: string | null },
  ): Promise<ProductVariant> {
    return this.dataSource.transaction(async (manager) => {
      const seller = await this.getWritableSeller(manager, userId);
      await this.getOperationallyEditableProduct(manager, productId, seller.id);
      const variants = manager.getRepository(ProductVariant);
      const variant = await variants.findOne({
        where: { id: variantId, product: { id: productId, seller: { id: seller.id } } },
        lock: { mode: 'pessimistic_write' },
      });
      if (!variant) throw new NotFoundException('Variant topilmadi');
      if (variant.isArchived) throw new ConflictException('Arxivlangan variantni yangilab bo‘lmaydi');
      if (changes.stock !== undefined && variant.inventorySource === 'warehouse') {
        throw new ConflictException('Ombor inventarizatsiyasiga o‘tgan variant qoldig‘ini ombor API orqali boshqaring');
      }
      if (changes.stock !== undefined && seller.inventoryCutoverCompleted && variant.inventorySource === 'legacy') {
        throw new ConflictException('Cutover’dan keyin legacy variant qoldig‘ini o‘zgartirib bo‘lmaydi');
      }

      const updateFields: Partial<Pick<ProductVariant, 'priceUzs' | 'stock' | 'sellerWarehouseCode'>> = {};
      if (changes.priceUzs !== undefined) updateFields.priceUzs = changes.priceUzs;
      if (changes.stock !== undefined) updateFields.stock = changes.stock;
      if (changes.sellerWarehouseCode !== undefined) {
        updateFields.sellerWarehouseCode = changes.sellerWarehouseCode?.trim() || null;
      }

      await variants.update({ id: variantId, product: { id: productId } }, updateFields);
      return Object.assign(new ProductVariant(), variant, updateFields);
    });
  }

  async submitForReview(userId: string, productId: string) {
    return this.dataSource.transaction(async (manager) => {
      const seller = await this.getWritableSeller(manager, userId);
      const lockedCategoryId = await this.lockProductCategory(manager, productId, seller.id);
      const product = await manager.getRepository(Product).findOne({
        where: { id: productId, seller: { id: seller.id } },
        relations: { category: true },
        lock: { mode: 'pessimistic_write' },
      });
      if (!product) throw new NotFoundException('Mahsulot topilmadi');
      if (product.categoryId !== lockedCategoryId) throw new ConflictException('Mahsulot kategoriyasi parallel o‘zgardi; qayta urinib ko‘ring');
      if (![ProductStatus.DRAFT, ProductStatus.REJECTED].includes(product.status)) {
        throw new ConflictException('Mahsulot moderatsiyaga yuborish holatida emas');
      }
      const primaryImage = await manager.query(
        'SELECT id FROM product_images WHERE product_id=$1 AND status=$2 AND is_primary=true LIMIT 1',
        [product.id, 'ready'],
      );
      if (!primaryImage.length) throw new BadRequestException('Moderatsiyaga yuborishdan oldin asosiy rasm qo‘shing');
      await this.productAttributeValues.validateRequired(product.id, product.categoryId, manager);
      await manager.getRepository(Product).update({ id: product.id, seller: { id: seller.id } }, {
        status: ProductStatus.PENDING_REVIEW,
      });
      return { id: product.id, status: ProductStatus.PENDING_REVIEW };
    });
  }

  async findPublicProduct(productId: string) {
    const product = await this.dataSource.getRepository(Product)
      .createQueryBuilder('product')
      .innerJoin('product.seller', 'seller')
      .innerJoin('product.category', 'category')
      .leftJoinAndSelect('product.variants', 'variant')
      .where('product.id = :productId', { productId })
      .andWhere('product.status = :productStatus', { productStatus: ProductStatus.APPROVED })
      .andWhere('seller.approval_status = :sellerApproval', { sellerApproval: SellerApprovalStatus.APPROVED })
      .andWhere('seller.seller_status = :sellerStatus', { sellerStatus: SellerAccountStatus.ACTIVE })
      .andWhere('seller.archived_at IS NULL')
      .andWhere('category.is_active = true')
      .getOne();
    if (!product) throw new NotFoundException('Mahsulot topilmadi');
    product.variants = product.variants.filter((variant) => !variant.isArchived);
    await this.applyWarehouseStock(product.variants);
    return this.toProductResponse(product, product.variants, false);
  }

  async listPublicProducts(
    query: ListProductsQueryDto,
  ): Promise<PublicProductListResponse> {
    const repository = this.dataSource.getRepository(Product);
    const baseQuery = repository
      .createQueryBuilder('product')
      .innerJoin('product.seller', 'seller')
      .innerJoin('product.category', 'category')
      .innerJoin('product.variants', 'variant', 'variant.isArchived = false')
      .where('product.status = :productStatus', {
        productStatus: ProductStatus.APPROVED,
      })
      .andWhere('seller.approvalStatus = :sellerApprovalStatus', {
        sellerApprovalStatus: SellerApprovalStatus.APPROVED,
      })
      .andWhere('seller.sellerStatus = :sellerStatus', {
        sellerStatus: SellerAccountStatus.ACTIVE,
      })
      .andWhere('seller.archivedAt IS NULL')
      .andWhere('category.isActive = true');

    if (query.search) {
      const escapedSearch = query.search.replace(/[\\%_]/g, '\\$&');
      baseQuery.andWhere("product.name ILIKE :search ESCAPE E'\\\\'", {
        search: `%${escapedSearch}%`,
      });
    }
    if (query.categoryId) {
      baseQuery.andWhere('category.id = :categoryId', {
        categoryId: query.categoryId,
      });
    }
    if (query.sellerId) {
      baseQuery.andWhere('seller.id = :sellerId', { sellerId: query.sellerId });
    }

    const minimumActiveVariantPrice = `(
      SELECT MIN(filter_variant.price_uzs)
      FROM product_variants filter_variant
      WHERE filter_variant.product_id = product.id
        AND filter_variant.is_archived = false
    )`;
    if (query.minPriceUzs !== undefined) {
      baseQuery.andWhere(`${minimumActiveVariantPrice} >= :minPriceUzs`, {
        minPriceUzs: query.minPriceUzs,
      });
    }
    if (query.maxPriceUzs !== undefined) {
      baseQuery.andWhere(`${minimumActiveVariantPrice} <= :maxPriceUzs`, {
        maxPriceUzs: query.maxPriceUzs,
      });
    }

    const dataQuery = baseQuery
      .clone()
      .select('product.id', 'id')
      .addSelect('seller.id', 'sellerId')
      .addSelect('category.id', 'categoryId')
      .addSelect('product.name', 'name')
      .addSelect('product.description', 'description')
      .addSelect('product.createdAt', 'createdAt')
      .addSelect('MIN(variant.priceUzs)', 'priceFromUzs')
      .addSelect('MAX(variant.priceUzs)', 'priceToUzs')
      .addSelect(`BOOL_OR((CASE WHEN variant.inventory_source = 'warehouse' THEN
        COALESCE((SELECT SUM(wi.on_hand_quantity::numeric) FROM warehouse_inventories wi JOIN warehouses w ON w.id = wi.warehouse_id AND w.is_active = true WHERE wi.variant_id = variant.id), 0)
        ELSE variant.stock END) > 0)`, 'inStock')
      .groupBy('product.id')
      .addGroupBy('seller.id')
      .addGroupBy('category.id');

    switch (query.sort ?? PublicProductSort.NEWEST) {
      case PublicProductSort.PRICE_ASC:
        dataQuery.orderBy('MIN(variant.priceUzs)', 'ASC');
        break;
      case PublicProductSort.PRICE_DESC:
        dataQuery.orderBy('MIN(variant.priceUzs)', 'DESC');
        break;
      default:
        dataQuery.orderBy('product.createdAt', 'DESC');
        break;
    }
    dataQuery.addOrderBy('product.id', 'ASC');

    const [rows, total] = await Promise.all([
      dataQuery
        .skip(((query.page ?? 1) - 1) * (query.limit ?? 20))
        .take(query.limit ?? 20)
        .getRawMany<PublicProductListRow>(),
      baseQuery.clone().getCount(),
    ]);

    return {
      data: rows.map((row) => ({
        id: row.id,
        sellerId: row.sellerId,
        categoryId: row.categoryId,
        name: row.name,
        description: row.description,
        createdAt: row.createdAt,
        priceFromUzs: Number(row.priceFromUzs),
        priceToUzs: Number(row.priceToUzs),
        inStock: row.inStock === true || row.inStock === 'true',
      })),
      page: query.page ?? 1,
      limit: query.limit ?? 20,
      total,
      totalPages: Math.ceil(total / (query.limit ?? 20)),
    };
  }

  private async getWritableSeller(manager: EntityManager, userId: string): Promise<SellerProfile> {
    const rows = await manager.query('SELECT id FROM seller_profiles WHERE user_id=$1 FOR UPDATE', [userId]) as Array<{ id: string }>;
    const seller = rows[0] ? await manager.getRepository(SellerProfile).findOneBy({ id: rows[0].id }) : null;
    if (!seller || seller.approvalStatus !== SellerApprovalStatus.APPROVED ||
      seller.sellerStatus !== SellerAccountStatus.ACTIVE || seller.archivedAt !== null) {
      throw new ForbiddenException('Tasdiqlangan va faol seller profili talab qilinadi');
    }
    return seller;
  }

  private async getOperationallyEditableProduct(manager: EntityManager, productId: string, sellerId: string) {
    const categoryId = await this.lockProductCategory(manager, productId, sellerId);
    const product = await manager.getRepository(Product).findOne({
      where: { id: productId, seller: { id: sellerId } },
      lock: { mode: 'pessimistic_write' },
    });
    if (!product) throw new NotFoundException('Mahsulot topilmadi');
    if (product.categoryId !== categoryId) throw new ConflictException('Mahsulot kategoriyasi parallel o‘zgardi; qayta urinib ko‘ring');
    if (![ProductStatus.DRAFT, ProductStatus.REJECTED, ProductStatus.APPROVED].includes(product.status)) {
      throw new ConflictException('Mahsulotning joriy holatida narx, zaxira yoki ichki kodni yangilab bo‘lmaydi');
    }
    return product;
  }

  private async getDirectlyEditableProduct(manager: EntityManager, productId: string, sellerId: string) {
    const categoryId = await this.lockProductCategory(manager, productId, sellerId);
    const product = await manager.getRepository(Product).findOne({
      where: { id: productId, seller: { id: sellerId } },
      lock: { mode: 'pessimistic_write' },
    });
    if (!product) throw new NotFoundException('Mahsulot topilmadi');
    if (product.categoryId !== categoryId) throw new ConflictException('Mahsulot kategoriyasi parallel o‘zgardi; qayta urinib ko‘ring');
    if (product.status !== ProductStatus.DRAFT && product.status !== ProductStatus.REJECTED) {
      throw new ConflictException('Mahsulot moderatsiyada yoki tasdiqlangan; o‘zgarishlar revision orqali yuboriladi');
    }
    return product;
  }

  private async lockProductCategory(manager: EntityManager, productId: string, sellerId: string): Promise<string> {
    const discovery = await manager.query(
      'SELECT category_id, seller_id FROM products WHERE id=$1', [productId],
    ) as Array<{ category_id: string; seller_id: string }>;
    if (!discovery[0] || discovery[0].seller_id !== sellerId) throw new NotFoundException('Mahsulot topilmadi');
    await lockCategoryAncestors(manager, [discovery[0].category_id]);
    const current = await manager.query(
      'SELECT category_id, seller_id FROM products WHERE id=$1 FOR UPDATE', [productId],
    ) as Array<{ category_id: string; seller_id: string }>;
    if (!current[0] || current[0].seller_id !== sellerId) throw new NotFoundException('Mahsulot topilmadi');
    if (current[0].category_id !== discovery[0].category_id) {
      throw new ConflictException('Mahsulot kategoriyasi parallel o‘zgardi; qayta urinib ko‘ring');
    }
    return current[0].category_id;
  }

  private createSku(): string {
    return `ESV-${randomUUID().replaceAll('-', '').toUpperCase()}`;
  }

  private toProductResponse(product: Product, variants: ProductVariant[], includeSellerCode = true) {
    return {
      id: product.id, sellerId: product.sellerId, categoryId: product.categoryId,
      name: product.name, description: product.description, status: product.status,
      createdAt: product.createdAt, updatedAt: product.updatedAt,
      variants: variants.map((variant) => this.toVariantResponse(variant, includeSellerCode)),
    };
  }

  private toVariantResponse(variant: ProductVariant, includeSellerCode = true) {
    return {
      id: variant.id, productId: variant.product?.id, name: variant.name, sku: variant.sku,
      priceUzs: variant.priceUzs, stock: variant.stock,
      ...(includeSellerCode ? { sellerWarehouseCode: variant.sellerWarehouseCode } : {}),
      manufacturerBarcode: variant.manufacturerBarcode,
      isDefault: variant.isDefault, isArchived: variant.isArchived,
    };
  }

  private async applyWarehouseStock(variants: ProductVariant[]): Promise<void> {
    const warehouseIds = variants.filter((variant) => variant.inventorySource === 'warehouse').map((variant) => variant.id);
    if (!warehouseIds.length) return;
    const rows = await this.dataSource.query(`SELECT "variant_id", COALESCE(SUM("on_hand_quantity"::numeric),0)::text AS "stock"
      FROM "warehouse_inventories" wi JOIN "warehouses" w ON w."id"=wi."warehouse_id" AND w."is_active"=true
      WHERE wi."variant_id"=ANY($1::uuid[]) GROUP BY "variant_id"`, [warehouseIds]) as Array<{ variant_id: string; stock: unknown }>;
    const totals = new Map(rows.map((row) => [row.variant_id, this.parseSafeWarehouseStock(row.stock)]));
    for (const variant of variants) if (variant.inventorySource === 'warehouse') variant.stock = totals.get(variant.id) ?? 0;
  }

  /** API stock fields remain Number values; exact totals above MAX_SAFE_INTEGER fail explicitly. */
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
}
