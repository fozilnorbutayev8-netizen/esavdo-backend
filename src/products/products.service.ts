import { randomUUID } from 'node:crypto';
import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager, Not } from 'typeorm';
import { SellerAccountStatus, SellerApprovalStatus, SellerProfile } from '../modules/sellers/seller-profile.entity.js';
import { Category } from './categories/category.entity.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import { CreateProductVariantDto } from './dto/create-product-variant.dto.js';
import {
  UpdateVariantOperationsDto, UpdateVariantPriceDto, UpdateVariantStockDto,
} from './dto/update-variant-operations.dto.js';
import { UpdateVariantWarehouseCodeDto } from './dto/update-variant-warehouse-code.dto.js';
import { Product, ProductStatus } from './product.entity.js';
import { ProductVariant } from './product-variant.entity.js';
import { ProductAttributeValuesService } from './product-attribute-values.service.js';

@Injectable()
export class ProductsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly productAttributeValues: ProductAttributeValuesService,
  ) {}

  async createProduct(userId: string, input: CreateProductDto) {
    return this.dataSource.transaction(async (manager) => {
      const seller = await this.getWritableSeller(manager, userId);
      const productCount = await manager.getRepository(Product).count({
        where: { seller: { id: seller.id }, status: Not(ProductStatus.ARCHIVED) },
      });
      if (!seller.hasProductCapacity(productCount)) {
        throw new ConflictException('Mahsulot limiti tugagan');
      }
      const category = await manager.getRepository(Category).findOneBy({ id: input.categoryId, isActive: true });
      if (!category) throw new NotFoundException('Faol kategoriya topilmadi');

      const productRepository = manager.getRepository(Product);
      const product = await productRepository.save(productRepository.create({
        seller, category, name: input.name.trim(), description: input.description?.trim() || null,
        status: ProductStatus.DRAFT,
      }));
      const variantRepository = manager.getRepository(ProductVariant);
      const variant = await variantRepository.save(variantRepository.create({
        product, name: 'Standart', sku: this.createSku(), priceUzs: input.priceUzs,
        stock: input.stock ?? 0, sellerWarehouseCode: null, manufacturerBarcode: null,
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
      const variant = await repository.save(repository.create({
        product, name: input.name.trim(), sku: this.createSku(), priceUzs: input.priceUzs,
        stock: input.stock ?? 0, sellerWarehouseCode: input.sellerWarehouseCode?.trim() || null,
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
      });
      if (!variant) throw new NotFoundException('Variant topilmadi');
      if (variant.isArchived) throw new ConflictException('Arxivlangan variantni yangilab bo‘lmaydi');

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
      const product = await manager.getRepository(Product).findOne({
        where: { id: productId, seller: { id: seller.id } },
        relations: { category: true },
        lock: { mode: 'pessimistic_write' },
      });
      if (!product) throw new NotFoundException('Mahsulot topilmadi');
      if (![ProductStatus.DRAFT, ProductStatus.REJECTED].includes(product.status)) {
        throw new ConflictException('Mahsulot moderatsiyaga yuborish holatida emas');
      }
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
    return this.toProductResponse(product, product.variants, false);
  }

  private async getWritableSeller(manager: EntityManager, userId: string): Promise<SellerProfile> {
    const seller = await manager.getRepository(SellerProfile).findOne({
      where: { user: { id: userId } },
      lock: { mode: 'pessimistic_write' },
    });
    if (!seller || seller.approvalStatus !== SellerApprovalStatus.APPROVED ||
      seller.sellerStatus !== SellerAccountStatus.ACTIVE || seller.archivedAt !== null) {
      throw new ForbiddenException('Tasdiqlangan va faol seller profili talab qilinadi');
    }
    return seller;
  }

  private async getOperationallyEditableProduct(manager: EntityManager, productId: string, sellerId: string) {
    const product = await manager.getRepository(Product).findOne({
      where: { id: productId, seller: { id: sellerId } },
      lock: { mode: 'pessimistic_write' },
    });
    if (!product) throw new NotFoundException('Mahsulot topilmadi');
    if (![ProductStatus.DRAFT, ProductStatus.REJECTED, ProductStatus.APPROVED].includes(product.status)) {
      throw new ConflictException('Mahsulotning joriy holatida narx, zaxira yoki ichki kodni yangilab bo‘lmaydi');
    }
    return product;
  }

  private async getDirectlyEditableProduct(manager: EntityManager, productId: string, sellerId: string) {
    const product = await manager.getRepository(Product).findOne({
      where: { id: productId, seller: { id: sellerId } },
      lock: { mode: 'pessimistic_write' },
    });
    if (!product) throw new NotFoundException('Mahsulot topilmadi');
    if (product.status !== ProductStatus.DRAFT && product.status !== ProductStatus.REJECTED) {
      throw new ConflictException('Mahsulot moderatsiyada yoki tasdiqlangan; o‘zgarishlar revision orqali yuboriladi');
    }
    return product;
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
}
