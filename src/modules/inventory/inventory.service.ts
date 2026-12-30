import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { isUUID } from 'class-validator';
import { lockCategoryAncestors } from '../../products/categories/category-locking.js';
import { SellerAccountStatus, SellerApprovalStatus, SellerProfile } from '../sellers/seller-profile.entity.js';
import type { InventoryMovementType } from './inventory-movement.entity.js';
import { CreateWarehouseDto, InventoryListQueryDto, UpdateWarehouseDto } from './dto/warehouse.dto.js';

type WarehouseRow = {
  id: string; seller_id: string; name: string; address: string;
  latitude: number | string; longitude: number | string; is_active: boolean; is_primary: boolean; priority: number;
  created_at: Date; updated_at: Date;
};
type InventoryRow = {
  warehouse_id: string; variant_id: string; on_hand_quantity: number;
  variant_name: string; sku: string; product_id: string; product_name: string;
};
type BalanceRow = { id: string; on_hand_quantity: number };
type VariantLockRow = { id: string; product_id: string; stock: number; inventory_source: 'legacy' | 'warehouse' };

const WAREHOUSE_SELECT = `SELECT w."id", w."seller_id", w."name", w."address", w."latitude", w."longitude",
  w."is_active", w."is_primary", w."priority", w."created_at", w."updated_at" FROM "warehouses" w`;

@Injectable()
export class InventoryService {
  constructor(private readonly dataSource: DataSource) { }

  async listSellerWarehouses(userId: string): Promise<unknown[]> {
    const seller = await this.getSeller(this.dataSource.manager, userId);
    const rows = await this.dataSource.query(`${WAREHOUSE_SELECT} WHERE w."seller_id"=$1 ORDER BY w."created_at" DESC, w."id"`, [seller.id]) as WarehouseRow[];
    return rows.map((row) => this.toWarehouse(row));
  }

  async createWarehouse(userId: string, dto: CreateWarehouseDto) {
    return this.dataSource.transaction(async (manager) => {
      const seller = await this.getSeller(manager, userId);
      const rows = await manager.query(`INSERT INTO "warehouses" ("seller_id","name","address","latitude","longitude")
        VALUES ($1,$2,$3,$4,$5) RETURNING "id","seller_id","name","address","latitude","longitude","is_active","is_primary","priority","created_at","updated_at"`,
        [seller.id, dto.name.trim(), dto.address.trim(), dto.latitude, dto.longitude]) as WarehouseRow[];
      return this.toWarehouse(rows[0]);
    });
  }

  async updateSellerWarehouse(userId: string, warehouseId: string, dto: UpdateWarehouseDto) {
    if (dto.name !== undefined && (
      typeof dto.name !== 'string' || !dto.name.trim() || dto.name.length > 120
    )) {
      throw new BadRequestException('Ombor nomi noto‘g‘ri');
    }
    if (dto.address !== undefined && (
      typeof dto.address !== 'string' || !dto.address.trim() || dto.address.length > 500
    )) {
      throw new BadRequestException('Ombor manzili noto‘g‘ri');
    }
    if (dto.latitude !== undefined && (
      typeof dto.latitude !== 'number' || !Number.isFinite(dto.latitude) ||
      (dto.latitude.toString().split('.')[1]?.length ?? 0) > 6 ||
      dto.latitude < -90 || dto.latitude > 90
    )) {
      throw new BadRequestException('Latitude noto‘g‘ri');
    }
    if (dto.longitude !== undefined && (
      typeof dto.longitude !== 'number' || !Number.isFinite(dto.longitude) ||
      (dto.longitude.toString().split('.')[1]?.length ?? 0) > 6 ||
      dto.longitude < -180 || dto.longitude > 180
    )) {
      throw new BadRequestException('Longitude noto‘g‘ri');
    }
    return this.dataSource.transaction(async (manager) => {
      const seller = await this.getSeller(manager, userId);
      const warehouse = await this.lockWarehouse(manager, warehouseId, seller.id);
      if (!warehouse) throw new NotFoundException('Ombor topilmadi');
      const fields: string[] = [];
      const values: unknown[] = [];
      const add = (column: string, value: unknown) => { values.push(value); fields.push(`"${column}"=$${values.length}`); };
      if (dto.name !== undefined) add('name', dto.name.trim());
      if (dto.address !== undefined) add('address', dto.address.trim());
      if (dto.latitude !== undefined) add('latitude', dto.latitude);
      if (dto.longitude !== undefined) add('longitude', dto.longitude);
      if (!fields.length) return this.toWarehouse(warehouse);
      values.push(warehouseId, seller.id);
      const rows = await manager.query(`UPDATE "warehouses" SET ${fields.join(', ')}, "updated_at"=now()
        WHERE "id"=$${values.length - 1} AND "seller_id"=$${values.length}
        RETURNING "id","seller_id","name","address","latitude","longitude","is_active","is_primary","priority","created_at","updated_at"`, values) as WarehouseRow[];
      return this.toWarehouse(rows[0]);
    });
  }

  async listSellerInventory(userId: string, warehouseId: string, query: InventoryListQueryDto) {
    const seller = await this.getSeller(this.dataSource.manager, userId);
    const warehouse = await this.dataSource.query(`${WAREHOUSE_SELECT} WHERE w."id"=$1 AND w."seller_id"=$2`, [warehouseId, seller.id]) as WarehouseRow[];
    if (!warehouse.length) throw new NotFoundException('Ombor topilmadi');
    return this.getInventoryPage(this.dataSource.manager, warehouseId, query);
  }

  async adminListWarehouses(query: InventoryListQueryDto) {
    const search = query.search?.trim();
    const pattern = search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : null;
    const values: unknown[] = [];
    const filters: string[] = [];
    const add = (expression: (position: number) => string, value: unknown) => {
      values.push(value); filters.push(expression(values.length));
    };
    if (pattern) add((p) => `(w."name" ILIKE $${p} ESCAPE E'\\\\' OR w."address" ILIKE $${p} ESCAPE E'\\\\')`, pattern);
    if (query.sellerId) add((p) => `w."seller_id"=$${p}`, query.sellerId);
    if (query.isActive !== undefined) add((p) => `w."is_active"=$${p}`, query.isActive);
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const page = Math.max(query.page ?? 1, 1);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const offset = (page - 1) * limit;
    const rows = await this.dataSource.query(`${WAREHOUSE_SELECT}
      ${where} ORDER BY w."priority", w."id" LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, limit, offset]) as WarehouseRow[];
    const countRows = await this.dataSource.query(`SELECT count(*)::int AS count FROM "warehouses" w ${where}`, values) as Array<{ count: number }>;
    return { data: rows.map((row) => this.toWarehouse(row)), page, limit, total: Number(countRows[0]?.count ?? 0) };
  }

  async adminUpdateWarehouse(warehouseId: string, input: { isActive?: boolean; isPrimary?: boolean; priority?: number }) {
    return this.dataSource.transaction(async (manager) => {
      const discovery = await manager.query('SELECT seller_id FROM warehouses WHERE id=$1', [warehouseId]) as Array<{ seller_id: string }>;
      if (!discovery[0]) throw new NotFoundException('Ombor topilmadi');
      const sellerRows = await manager.query(
        'SELECT "id" FROM "seller_profiles" WHERE "id"=$1 FOR UPDATE',
        [discovery[0].seller_id],
      ) as Array<{ id: string }>;
      if (!sellerRows[0]) throw new NotFoundException('Seller profili topilmadi');

      // SellerProfile (class 4) precedes Warehouse (class 6); sorted IDs make
      // a primary change deterministic without serializing other sellers.
      const lockedWarehouses = await manager.query(
        `${WAREHOUSE_SELECT} WHERE w."seller_id"=$1 ORDER BY w."id" FOR UPDATE OF w`,
        [discovery[0].seller_id],
      ) as WarehouseRow[];
      const current = lockedWarehouses.find((row) => row.id === warehouseId);
      if (!current) throw new NotFoundException('Ombor topilmadi');
      if (input.isPrimary !== true && input.isActive === true && current.is_primary &&
        lockedWarehouses.some((row) => row.id !== warehouseId && row.is_primary && row.is_active)) {
        throw new ConflictException(
          'Boshqa faol primary ombor mavjud; almashtirish uchun primary tanlovini aniq yuboring',
        );
      }

      if (input.isPrimary === true) {
        // Release the old unique-index entry before assigning the new one.
        for (const previous of lockedWarehouses) {
          if (previous.id === warehouseId || !previous.is_primary) continue;
          await manager.query(
            'UPDATE "warehouses" SET "is_primary"=false,"updated_at"=now() WHERE "id"=$1',
            [previous.id],
          );
        }
      }
      await manager.query(`UPDATE "warehouses" SET
        "is_active"=COALESCE($2,"is_active"), "is_primary"=COALESCE($3,"is_primary"),
        "priority"=COALESCE($4,"priority"), "updated_at"=now()
        WHERE "id"=$1`,
        [warehouseId, input.isActive ?? null, input.isPrimary ?? null, input.priority ?? null]);
      // PostgreSQL UPDATE results are shaped as [rows, rowCount] by TypeORM;
      // re-read the already locked row to return a stable Warehouse shape.
      const rows = await manager.query(
        `${WAREHOUSE_SELECT} WHERE w."id"=$1`,
        [warehouseId],
      ) as WarehouseRow[];
      if (!rows[0]) throw new NotFoundException('Ombor topilmadi');
      return this.toWarehouse(rows[0]);
    });
  }

  async adminListInventory(warehouseId: string, query: InventoryListQueryDto) {
    const found = await this.dataSource.query('SELECT "id" FROM "warehouses" WHERE "id"=$1', [warehouseId]) as Array<{ id: string }>;
    if (!found.length) throw new NotFoundException('Ombor topilmadi');
    return this.getInventoryPage(this.dataSource.manager, warehouseId, query);
  }

  async adminListAllInventory(query: InventoryListQueryDto) {
    const values: unknown[] = [];
    const filters: string[] = [];
    const add = (column: string, value: unknown) => { values.push(value); filters.push(`${column}=$${values.length}`); };
    if (query.warehouseId) add('inventory."warehouse_id"', query.warehouseId);
    if (query.variantId) add('inventory."variant_id"', query.variantId);
    if (query.sellerId) add('inventory."seller_id"', query.sellerId);
    if (query.isActive !== undefined) {
      values.push(query.isActive);
      filters.push(`(inventory."warehouse_active" IS NULL OR inventory."warehouse_active"=$${values.length})`);
    }
    if (query.search?.trim()) {
      values.push(`%${query.search.trim().replace(/[\\%_]/g, '\\$&')}%`);
      filters.push(`(inventory."product_name" ILIKE $${values.length} ESCAPE E'\\\\' OR inventory."variant_name" ILIKE $${values.length} ESCAPE E'\\\\' OR inventory."warehouse_name" ILIKE $${values.length} ESCAPE E'\\\\')`);
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const page = Math.max(query.page ?? 1, 1);
    const inventoryCte = `WITH inventory_rows AS (
      SELECT wi."warehouse_id",w."name" AS "warehouse_name",w."seller_id",wi."variant_id",v."name" AS "variant_name",
        v."inventory_source",p."id" AS "product_id",p."name" AS "product_name",wi."on_hand_quantity",w."is_active" AS "warehouse_active"
      FROM "warehouse_inventories" wi JOIN "warehouses" w ON w."id"=wi."warehouse_id"
      JOIN "product_variants" v ON v."id"=wi."variant_id" JOIN "products" p ON p."id"=v."product_id"
      WHERE v."inventory_source"='warehouse'
      UNION ALL
      SELECT NULL::uuid,NULL::varchar,p."seller_id",v."id",v."name",v."inventory_source",p."id",p."name",v."stock",NULL::boolean
      FROM "product_variants" v JOIN "products" p ON p."id"=v."product_id" WHERE v."inventory_source"='legacy'
    )`;
    const rows = await this.dataSource.query(`${inventoryCte}
      SELECT inventory."warehouse_id",inventory."warehouse_name" AS "warehouseName",inventory."seller_id" AS "sellerId",
        inventory."variant_id",inventory."variant_name" AS "variantName",inventory."inventory_source" AS "inventorySource",
        inventory."product_id" AS "productId",inventory."product_name" AS "productName",inventory."on_hand_quantity"
      FROM inventory_rows inventory ${where} ORDER BY inventory."seller_id",inventory."warehouse_id" NULLS FIRST,inventory."product_name",inventory."variant_id"
      LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, limit, (page - 1) * limit]);
    const countRows = await this.dataSource.query(`${inventoryCte} SELECT count(*)::int AS count FROM inventory_rows inventory ${where}`, values) as Array<{ count: number }>;
    const total = Number(countRows[0]?.count ?? 0);
    return { data: rows, page, limit, total, totalPages: Math.ceil(total / limit) };
  }

  async listMovements(query: InventoryListQueryDto & { warehouseId?: string; variantId?: string }, sellerUserId?: string, admin = false) {
    const params: unknown[] = [];
    const where: string[] = [];
    if (!admin && sellerUserId) {
      const seller = await this.getSeller(this.dataSource.manager, sellerUserId);
      params.push(seller.id); where.push(`w."seller_id"=$${params.length}`);
    }
    if (query.warehouseId) { params.push(query.warehouseId); where.push(`m."warehouse_id"=$${params.length}`); }
    if (query.variantId) { params.push(query.variantId); where.push(`m."variant_id"=$${params.length}`); }
    const page = Math.max(query.page ?? 1, 1);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    params.push(limit); const limitPos = params.length;
    params.push((page - 1) * limit); const offsetPos = params.length;
    const base = `FROM "inventory_movements" m JOIN "warehouses" w ON w."id"=m."warehouse_id" JOIN "product_variants" v ON v."id"=m."variant_id"
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
    const rows = await this.dataSource.query(`SELECT m."id",m."warehouse_id",w."name" AS warehouse_name,m."variant_id",v."name" AS variant_name,
      m."movement_type",m."quantity_delta",m."quantity_before",m."quantity_after",m."reason",m."actor_user_id",m."source_reference",m."transfer_id",m."created_at"
      ${base}
      ORDER BY m."created_at" DESC,m."id" DESC LIMIT $${limitPos} OFFSET $${offsetPos}`, params);
    const countRows = await this.dataSource.query(`SELECT count(*)::int AS count ${base}`, params.slice(0, params.length - 2)) as Array<{ count: number }>;
    const total = Number(countRows[0]?.count ?? 0);
    return { data: rows, page, limit, total, totalPages: Math.ceil(total / limit) };
  }

  async adjustInventory(userId: string, warehouseId: string, dto: { variantId: string; quantityDelta: number; reason: string; idempotencyKey: string }) {
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Tuzatish ma’lumotlari yaroqsiz');
    this.assertUuid(warehouseId);
    this.assertUuid(dto.variantId);
    warehouseId = this.canonicalUuid(warehouseId);
    const variantId = this.canonicalUuid(dto.variantId);
    if (
      !Number.isSafeInteger(dto.quantityDelta) ||
      dto.quantityDelta === 0 ||
      dto.quantityDelta < -2147483648 ||
      dto.quantityDelta > 2147483647
    ) {
      throw new BadRequestException('Tuzatish miqdori yaroqsiz');
    }

    if (typeof dto.reason !== 'string' || !dto.reason.trim()) {
      throw new BadRequestException('Tuzatish sababi majburiy');
    }
    const source = this.operationReference('adjustment', [warehouseId, variantId, dto.quantityDelta, dto.reason.trim()]);
    try {
      return await this.dataSource.transaction(async (manager) => {
        await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`adjust:${dto.idempotencyKey}`]);
        const seller = await this.getSeller(manager, userId);
        const warehouse = await this.lockWarehouse(manager, warehouseId, seller.id);
        if (!warehouse) throw new NotFoundException('Ombor topilmadi');
        if (!warehouse.is_active) throw new ConflictException('Faol bo‘lmagan omborda qoldiq o‘zgartirib bo‘lmaydi');
        const variant = await this.lockSellerVariant(manager, variantId, seller.id);
        if (!variant) throw new NotFoundException('Variant topilmadi');
        this.requireWarehouseInventoryMode(variant);
        const balance = await this.lockOrCreateBalance(manager, warehouseId, variantId);
        const after = balance.on_hand_quantity + dto.quantityDelta;
        if (after < 0) throw new ConflictException('Omborda yetarli qoldiq yo‘q');
        if (after > 2147483647) throw new ConflictException('Qoldiq ruxsat etilgan chegaradan oshdi');
        await manager.query('UPDATE "warehouse_inventories" SET "on_hand_quantity"=$1,"updated_at"=now() WHERE "id"=$2', [after, balance.id]);
        const key = `adjust:${dto.idempotencyKey}`;
        const result = await this.insertMovement(manager, {
          warehouseId, variantId, movementType: dto.quantityDelta > 0 ? 'manual_adjustment_in' : 'manual_adjustment_out',
          delta: dto.quantityDelta, before: balance.on_hand_quantity, after, reason: dto.reason.trim(), actorUserId: seller.userId,
          sourceReference: source, idempotencyKey: key,
        });
        if (!result) throw new IdempotencyConflict();
        return { warehouseId, variantId, quantity: after, movementId: result.id };
      });
    } catch (error) {
      if (error instanceof IdempotencyConflict) {
        return this.resolveIdempotency(
          dto.idempotencyKey,
          source,
          'adjust',
          warehouseId,
          variantId,
          dto.quantityDelta > 0 ? 'manual_adjustment_in' : 'manual_adjustment_out',
          dto.quantityDelta,
        );
      }
      throw error;
    }
  }

  async transferInventory(userId: string, sourceWarehouseId: string, dto: { destinationWarehouseId: string; variantId: string; quantity: number; reason: string; idempotencyKey: string }) {
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Transfer ma’lumotlari yaroqsiz');
    this.assertUuid(sourceWarehouseId);
    this.assertUuid(dto.destinationWarehouseId);
    this.assertUuid(dto.variantId);
    sourceWarehouseId = this.canonicalUuid(sourceWarehouseId);
    const destinationWarehouseId = this.canonicalUuid(dto.destinationWarehouseId);
    const variantId = this.canonicalUuid(dto.variantId);
    if (sourceWarehouseId === destinationWarehouseId) {
      throw new BadRequestException('Manba va qabul qiluvchi ombor bir xil bo‘la olmaydi');
    }
    if (!Number.isSafeInteger(dto.quantity) || dto.quantity <= 0 || dto.quantity > 2147483647) {
      throw new BadRequestException('Transfer miqdori yaroqsiz');
    }
    if (typeof dto.reason !== 'string' || !dto.reason.trim()) {
      throw new BadRequestException('Transfer sababi majburiy');
    }
    const sourceRef = this.operationReference('transfer', [sourceWarehouseId, destinationWarehouseId, variantId, dto.quantity, dto.reason.trim()]);
    try {
      return await this.dataSource.transaction(async (manager) => {
        await manager.query(
          'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
          [`inventory-transfer:${dto.idempotencyKey}`],
        );
        const seller = await this.getSeller(manager, userId);
        const warehouseIds = [sourceWarehouseId, destinationWarehouseId].sort();
        const warehouses: WarehouseRow[] = [];
        for (const id of warehouseIds) {
          const warehouse = await this.lockWarehouse(manager, id, seller.id);
          if (warehouse) warehouses.push(warehouse);
        }
        if (warehouses.length !== 2) throw new NotFoundException('Ombor topilmadi');
        if (warehouses.some((warehouse) => !warehouse.is_active)) throw new ConflictException('Transfer uchun ikkala ombor ham faol bo‘lishi kerak');
        const variant = await this.lockSellerVariant(manager, variantId, seller.id);
        if (!variant) throw new NotFoundException('Variant topilmadi');
        const existing = await manager.query(
          'SELECT 1 FROM "inventory_movements" WHERE "idempotency_key" IN ($1, $2) LIMIT 1',
          [`transfer-out:${dto.idempotencyKey}`, `transfer-in:${dto.idempotencyKey}`],
        ) as unknown[];
        if (existing.length) {
          return this.resolveTransfer(dto.idempotencyKey, sourceRef, manager);
        }
        this.requireWarehouseInventoryMode(variant);
        for (const id of warehouseIds) await manager.query('INSERT INTO "warehouse_inventories" ("warehouse_id","variant_id","on_hand_quantity") VALUES ($1,$2,0) ON CONFLICT ("warehouse_id","variant_id") DO NOTHING', [id, variantId]);
        const balances = await manager.query('SELECT "id","warehouse_id","on_hand_quantity" FROM "warehouse_inventories" WHERE "warehouse_id"=ANY($1::uuid[]) AND "variant_id"=$2 ORDER BY "warehouse_id" FOR UPDATE', [warehouseIds, variantId]) as Array<BalanceRow & { warehouse_id: string }>;
        const source = balances.find((row) => row.warehouse_id === sourceWarehouseId)!;
        const destination = balances.find((row) => row.warehouse_id === destinationWarehouseId)!;
        if (!source || !destination) throw new ConflictException('Ombor qoldig‘i yozuvi topilmadi');
        if (source.on_hand_quantity < dto.quantity) throw new ConflictException('Manba omborda yetarli qoldiq yo‘q');
        if (destination.on_hand_quantity + dto.quantity > 2147483647) throw new ConflictException('Qabul qiluvchi ombor qoldig‘i chegaradan oshadi');
        const transferId = randomUUID();
        await manager.query('UPDATE "warehouse_inventories" SET "on_hand_quantity"=$1,"updated_at"=now() WHERE "id"=$2', [source.on_hand_quantity - dto.quantity, source.id]);
        await manager.query('UPDATE "warehouse_inventories" SET "on_hand_quantity"=$1,"updated_at"=now() WHERE "id"=$2', [destination.on_hand_quantity + dto.quantity, destination.id]);
        const out = await this.insertMovement(manager, {
          warehouseId: sourceWarehouseId, variantId, movementType: 'transfer_out', delta: -dto.quantity,
          before: source.on_hand_quantity, after: source.on_hand_quantity - dto.quantity, reason: dto.reason.trim(), actorUserId: seller.userId,
          sourceReference: sourceRef, idempotencyKey: `transfer-out:${dto.idempotencyKey}`, transferId,
        });
        const incoming = await this.insertMovement(manager, {
          warehouseId: destinationWarehouseId, variantId, movementType: 'transfer_in', delta: dto.quantity,
          before: destination.on_hand_quantity, after: destination.on_hand_quantity + dto.quantity, reason: dto.reason.trim(), actorUserId: seller.userId,
          sourceReference: sourceRef, idempotencyKey: `transfer-in:${dto.idempotencyKey}`, transferId,
        });
        if (!out || !incoming) throw new IdempotencyConflict();
        return { transferId, sourceWarehouseId, destinationWarehouseId, variantId, quantity: dto.quantity };
      });
    } catch (error) {
      if (error instanceof IdempotencyConflict) return this.resolveTransfer(dto.idempotencyKey, sourceRef);
      throw error;
    }
  }

  async previewLegacyStock(userId: string, warehouseId?: string) {
    const seller = await this.getSeller(this.dataSource.manager, userId);
    if (warehouseId !== undefined) {
      this.assertUuid(warehouseId);
      warehouseId = this.canonicalUuid(warehouseId);
    }
    const primaryRows = await this.dataSource.query(
      `SELECT "id","is_active","is_primary" FROM "warehouses"
       WHERE "seller_id"=$1 AND ($2::uuid IS NULL OR "id"=$2)
       ORDER BY "id"`,
      [seller.id, warehouseId ?? null],
    ) as Array<{ id: string; is_active: boolean; is_primary: boolean }>;
    if (warehouseId && !primaryRows.length) throw new NotFoundException('Ombor topilmadi');
    const activePrimaries = primaryRows.filter((row) => row.is_active && row.is_primary);
    if (activePrimaries.length !== 1) {
      throw new ConflictException('Legacy stock uchun yagona faol primary Warehouse talab qilinadi');
    }
    const primaryWarehouseId = activePrimaries[0].id;
    if (warehouseId && primaryWarehouseId !== warehouseId) {
      throw new ConflictException('Legacy stock preview faqat faol primary Warehouse uchun mavjud');
    }
    const rows = await this.dataSource.query(`SELECT v."id" AS "variantId",p."id" AS "productId",p."name" AS "productName",
      v."name" AS "variantName",v."stock" AS "legacyStock",v."inventory_source" AS "inventorySource"
      FROM "product_variants" v JOIN "products" p ON p."id"=v."product_id"
      WHERE p."seller_id"=$1 AND v."inventory_source"='legacy'
      ORDER BY p."id",v."id"`, [seller.id]);
    return { warehouseId: primaryWarehouseId, variants: rows };
  }

  async migrateLegacyStock(userId: string, warehouseId: string, variants: Array<{ variantId: string; legacyStock: number }>) {
    if (!Array.isArray(variants)) throw new ConflictException('Variant ro‘yxati yaroqsiz');
    this.assertUuid(warehouseId);
    const confirmations = variants.map((variant) => {
      if (!variant || typeof variant !== 'object') throw new ConflictException('Variant tasdig‘i yaroqsiz');
      this.assertUuid(variant.variantId);
      if (!Number.isSafeInteger(variant.legacyStock) || variant.legacyStock < 0 || variant.legacyStock > 2147483647) {
        throw new ConflictException('Tasdiqlangan eski qoldiq yaroqsiz');
      }
      return { variantId: this.canonicalUuid(variant.variantId), legacyStock: variant.legacyStock };
    });
    warehouseId = this.canonicalUuid(warehouseId);
    const variantIds = confirmations.map((variant) => variant.variantId);
    if (variantIds.length > 1000 || new Set(variantIds).size !== variantIds.length) {
      throw new ConflictException('Variant ro‘yxati takrorlangan yoki limitdan oshgan');
    }
    const confirmationById = new Map(confirmations.map((variant) => [variant.variantId, variant.legacyStock]));
    return this.dataSource.transaction(async (manager) => {
      // Opening-balance movement IDs are deterministic, so reserve their
      // idempotency keys before SellerProfile/Warehouse/category locks.
      for (const variantId of [...variantIds].sort()) {
        await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`legacy-opening:${variantId}`]);
      }
      const seller = await this.getSeller(manager, userId, true);
      const warehouse = await this.lockWarehouse(manager, warehouseId, seller.id);
      if (!warehouse) throw new NotFoundException('Ombor topilmadi');
      if (!warehouse.is_active || !warehouse.is_primary) {
        throw new ConflictException('Eski qoldiq faqat faol primary Warehouse’ga ko‘chiriladi');
      }
      const ids = [...variantIds].sort();
      const categories = await manager.query(
        `SELECT DISTINCT p.category_id FROM products p JOIN product_variants v ON v.product_id=p.id
         WHERE p.seller_id=$1 AND (v.inventory_source='legacy' OR v.id=ANY($2::uuid[])) ORDER BY p.category_id`,
        [seller.id, ids],
      ) as Array<{ category_id: string }>;
      await lockCategoryAncestors(manager, categories.map((row) => row.category_id));
      await manager.query(
        `SELECT p."id" FROM "products" p
         WHERE p."seller_id"=$1
         ORDER BY p."id" FOR UPDATE`,
        [seller.id],
      );
      const variantRows = await manager.query(
        `SELECT v."id", v."product_id", v."stock", v."inventory_source"
         FROM "product_variants" v
         JOIN "products" p ON p."id"=v."product_id"
         WHERE p."seller_id"=$1 AND (v."inventory_source"='legacy' OR v."id"=ANY($2::uuid[]))
         ORDER BY v."id" FOR UPDATE OF v`,
        [seller.id, ids],
      ) as VariantLockRow[];
      const variantById = new Map(variantRows.map((variant) => [variant.id, variant]));
      if (ids.some((id) => !variantById.has(id))) throw new NotFoundException('Variant topilmadi');
      const requestedIds = new Set(ids);
      if (seller.inventoryCutoverCompleted && variantRows.some((variant) => variant.inventory_source === 'legacy')) {
        throw new ConflictException('Cutover tugagan sellerda legacy Variant qolgan; qo‘lda tekshiruv talab qilinadi');
      }
      if (variantRows.some((variant) => variant.inventory_source === 'legacy' && !requestedIds.has(variant.id))) {
        throw new ConflictException('Legacy stock variantlar ro‘yxati preview’dan keyin o‘zgargan; qayta preview qiling');
      }
      const parseSafeBigInt = (value: unknown): bigint | null => {
        if (typeof value === 'bigint') return value;
        if (typeof value === 'number') return Number.isSafeInteger(value) ? BigInt(value) : null;
        if (typeof value === 'string') {
          const trimmed = value.trim();
          return /^-?\d+$/.test(trimmed) ? BigInt(trimmed) : null;
        }
        return null;
      };
      const openingStockById = new Map<string, bigint>();
      for (const variantId of ids) {
        const variant = variantById.get(variantId)!;
        const openingStockBigInt = parseSafeBigInt(variant.stock);
        if (openingStockBigInt === null || openingStockBigInt < 0n || openingStockBigInt > 2147483647n) {
          throw new ConflictException('Eski qoldiq qiymati yaroqsiz');
        }
        if (openingStockBigInt !== BigInt(confirmationById.get(variant.id)!)) {
          throw new ConflictException('Legacy stock preview’dan keyin o‘zgargan; qayta preview qiling');
        }
        openingStockById.set(variant.id, openingStockBigInt);
      }
      const migrated: Array<{ variantId: string; openingQuantity: number; replayed?: boolean }> = [];
      for (const variantId of ids) {
        const variant = variantById.get(variantId)!;
        const openingStockBigInt = openingStockById.get(variant.id)!;
        const openingStock = Number(openingStockBigInt);
        const openingKey = `legacy-opening:${variant.id}`;
        const sourceReference = `legacy-stock:${variant.id}`;
        if (variant.inventory_source === 'warehouse') {
          const prior = await manager.query(
            'SELECT "warehouse_id","variant_id","quantity_delta","quantity_before","quantity_after","movement_type","source_reference","idempotency_key" FROM "inventory_movements" WHERE "idempotency_key"=$1',
            [openingKey],
          ) as Array<{
            warehouse_id: string; variant_id: string; quantity_delta: unknown;
            quantity_before: unknown; quantity_after: unknown;
            movement_type: string; source_reference: string | null; idempotency_key: string | null;
          }>;
          const priorRow = prior[0];
          const priorDelta = priorRow ? parseSafeBigInt(priorRow.quantity_delta) : null;
          const priorBefore = priorRow ? parseSafeBigInt(priorRow.quantity_before) : null;
          const priorAfter = priorRow ? parseSafeBigInt(priorRow.quantity_after) : null;
          if (
            !priorRow ||
            priorRow.warehouse_id !== warehouseId ||
            priorRow.variant_id !== variant.id ||
            priorRow.movement_type !== 'opening_balance' ||
            priorRow.source_reference !== sourceReference ||
            priorRow.idempotency_key !== openingKey ||
            priorDelta === null ||
            priorDelta !== openingStockBigInt ||
            priorBefore !== 0n ||
            priorAfter !== openingStockBigInt
          ) {
            throw new ConflictException('Variant allaqachon boshqa inventarizatsiya manbasiga o‘tkazilgan');
          }
          const balances = await manager.query(
            'SELECT "id","on_hand_quantity" FROM "warehouse_inventories" WHERE "warehouse_id"=$1 AND "variant_id"=$2 FOR UPDATE',
            [warehouseId, variant.id],
          ) as BalanceRow[];
          const balance = balances[0];
          const onHand = balance ? parseSafeBigInt(balance.on_hand_quantity) : null;
          if (!balance || onHand === null) {
            throw new ConflictException('Ombor qoldig‘i yozuvi topilmadi');
          }
          const ledgerRows = await manager.query(
            'SELECT COALESCE(SUM("quantity_delta"::numeric), 0) AS "ledger_sum" FROM "inventory_movements" WHERE "warehouse_id"=$1 AND "variant_id"=$2',
            [warehouseId, variant.id],
          ) as Array<{ ledger_sum: unknown }>;
          const ledgerSum = parseSafeBigInt(ledgerRows[0]?.ledger_sum);
          if (ledgerSum === null || ledgerSum !== onHand) {
            throw new ConflictException('Ombor qoldig‘i va harakatlar jurnali mos kelmadi');
          }
          migrated.push({ variantId: variant.id, openingQuantity: openingStock, replayed: true });
          continue;
        }
        await manager.query('INSERT INTO "warehouse_inventories" ("warehouse_id","variant_id","on_hand_quantity") VALUES ($1,$2,0) ON CONFLICT ("warehouse_id","variant_id") DO NOTHING', [warehouseId, variant.id]);
        const balances = await manager.query('SELECT "id","on_hand_quantity" FROM "warehouse_inventories" WHERE "warehouse_id"=$1 AND "variant_id"=$2 FOR UPDATE', [warehouseId, variant.id]) as BalanceRow[];
        const balance = balances[0];
        if (!balance || parseSafeBigInt(balance.on_hand_quantity) !== 0n) throw new ConflictException('Opening balance uchun maqsad ombor qoldig‘i nol bo‘lishi kerak');
        const movement = await this.insertMovement(manager, {
          warehouseId, variantId: variant.id, movementType: 'opening_balance', delta: openingStock,
          before: 0, after: openingStock, reason: 'seller_confirmed_legacy_stock', actorUserId: seller.userId,
          sourceReference, idempotencyKey: openingKey,
        });
        if (!movement) throw new ConflictException('Variant opening balance avval bajarilgan');
        await manager.query('UPDATE "warehouse_inventories" SET "on_hand_quantity"=$1,"updated_at"=now() WHERE "id"=$2', [openingStock, balance.id]);
        await manager.query('UPDATE "product_variants" SET "inventory_source"=\'warehouse\',"updated_at"=now() WHERE "id"=$1 AND "inventory_source"=\'legacy\'', [variant.id]);
        migrated.push({ variantId: variant.id, openingQuantity: openingStock });
      }
      // This flag commits atomically with opening movements and source flips.
      // The all-legacy-variants check above prevents partial cutover.
      await manager.query(
        'UPDATE "seller_profiles" SET "inventory_cutover_completed"=true,"updated_at"=now() WHERE "id"=$1 AND "inventory_cutover_completed"=false',
        [seller.id],
      );
      return { warehouseId, migratedCount: migrated.length, cutoverCompleted: true, variants: migrated };
    });
  }

  async selectWarehouses(lines: Array<{ variantId: string; quantity: number }>, buyerLatitude: number, buyerLongitude: number) {
    if (!Number.isFinite(buyerLatitude) || !Number.isFinite(buyerLongitude) || buyerLatitude < -90 || buyerLatitude > 90 || buyerLongitude < -180 || buyerLongitude > 180) {
      throw new BadRequestException('Xaridor koordinatalari yaroqsiz');
    }
    if (!lines.length || lines.some((line) => !Number.isInteger(line.quantity) || line.quantity < 1) || new Set(lines.map((line) => line.variantId)).size !== lines.length) {
      throw new BadRequestException('Variant va miqdor ro‘yxati yaroqsiz');
    }
    const selected = [];
    for (const line of lines) {
      const rows = await this.dataSource.query(`SELECT w."id" AS "warehouseId",w."name",w."latitude",w."longitude",w."priority",wi."on_hand_quantity" AS "quantity"
        FROM "warehouse_inventories" wi JOIN "warehouses" w ON w."id"=wi."warehouse_id"
        JOIN "product_variants" v ON v."id"=wi."variant_id" JOIN "products" p ON p."id"=v."product_id"
        WHERE wi."variant_id"=$1 AND p."seller_id"=w."seller_id" AND v."inventory_source"='warehouse' AND w."is_active"=true AND wi."on_hand_quantity">=$2`, [line.variantId, line.quantity]) as Array<{ warehouseId: string; name: string; latitude: string | number; longitude: string | number; priority: number; quantity: number }>;
      const fulfillingRows = rows.filter((row) => Number(row.quantity) >= line.quantity);
      if (!fulfillingRows.length) throw new ConflictException('Bitta faol omborda so‘ralgan miqdor to‘liq mavjud emas');
      const candidates = fulfillingRows.map((row) => {
        const distance = haversineKm(buyerLatitude, buyerLongitude, Number(row.latitude), Number(row.longitude));
        return { ...row, distanceKm: distance, distanceMeters: Math.round(distance * 1000) };
      });
      candidates.sort((a, b) => a.distanceMeters - b.distanceMeters || a.priority - b.priority || a.warehouseId.localeCompare(b.warehouseId));
      const winner = candidates[0];
      selected.push({ variantId: line.variantId, warehouseId: winner.warehouseId, distanceKm: winner.distanceKm, availableQuantity: winner.quantity });
    }
    return selected;
  }

  private async getSeller(manager: EntityManager, userId: string, lock = false): Promise<SellerProfile> {
    let seller: SellerProfile | null;
    if (lock) {
      const rows = await manager.query('SELECT id FROM seller_profiles WHERE user_id=$1 FOR UPDATE', [userId]) as Array<{ id: string }>;
      seller = rows[0] ? await manager.getRepository(SellerProfile).findOneBy({ id: rows[0].id }) : null;
    } else {
      seller = await manager.getRepository(SellerProfile).findOne({ where: { user: { id: userId } } });
    }
    if (!seller || seller.approvalStatus !== SellerApprovalStatus.APPROVED || seller.sellerStatus !== SellerAccountStatus.ACTIVE || seller.archivedAt !== null) {
      throw new ForbiddenException('Tasdiqlangan va faol seller profili talab qilinadi');
    }
    return seller;
  }

  private async lockWarehouse(manager: EntityManager, warehouseId: string, sellerId: string): Promise<WarehouseRow | null> {
    const rows = await manager.query(`${WAREHOUSE_SELECT} WHERE w."id"=$1 AND w."seller_id"=$2 FOR UPDATE OF w`, [warehouseId, sellerId]) as WarehouseRow[];
    return rows[0] ?? null;
  }

  private async lockSellerVariant(manager: EntityManager, variantId: string, sellerId: string): Promise<VariantLockRow | null> {
    const discovery = await manager.query(`SELECT p.id AS product_id,p.category_id,p.seller_id
      FROM products p JOIN product_variants v ON v.product_id=p.id WHERE v.id=$1`, [variantId]) as Array<{ product_id: string; category_id: string; seller_id: string }>;
    if (!discovery[0] || discovery[0].seller_id !== sellerId) return null;
    await lockCategoryAncestors(manager, [discovery[0].category_id]);
    const productRows = await manager.query('SELECT id,category_id,seller_id FROM products WHERE id=$1 FOR UPDATE', [discovery[0].product_id]) as Array<{ id: string; category_id: string; seller_id: string }>;
    if (!productRows[0] || productRows[0].seller_id !== sellerId || productRows[0].category_id !== discovery[0].category_id) throw new ConflictException('Mahsulot parallel o‘zgardi; qayta urinib ko‘ring');
    const rows = await manager.query('SELECT "id","product_id","stock","inventory_source" FROM "product_variants" WHERE "id"=$1 FOR UPDATE', [variantId]) as VariantLockRow[];
    return rows[0] ?? null;
  }

  private requireWarehouseInventoryMode(variant: VariantLockRow): void {
    if (variant.inventory_source !== 'warehouse') throw new ConflictException('Avval ushbu variant uchun legacy stock migration tasdiqlansin');
  }

  private async lockOrCreateBalance(manager: EntityManager, warehouseId: string, variantId: string): Promise<BalanceRow> {
    await manager.query('INSERT INTO "warehouse_inventories" ("warehouse_id","variant_id","on_hand_quantity") VALUES ($1,$2,0) ON CONFLICT ("warehouse_id","variant_id") DO NOTHING', [warehouseId, variantId]);
    const rows = await manager.query('SELECT "id","on_hand_quantity" FROM "warehouse_inventories" WHERE "warehouse_id"=$1 AND "variant_id"=$2 FOR UPDATE', [warehouseId, variantId]) as BalanceRow[];
    return rows[0];
  }

  private async insertMovement(manager: EntityManager, input: {
    warehouseId: string; variantId: string; movementType: InventoryMovementType; delta: number; before: number; after: number;
    reason: string | null; actorUserId: string | null; sourceReference: string | null; idempotencyKey: string; transferId?: string;
  }): Promise<{ id: string } | null> {
    const rows = await manager.query(`INSERT INTO "inventory_movements"
      ("warehouse_id","variant_id","movement_type","quantity_delta","quantity_before","quantity_after","reason","actor_user_id","source_reference","idempotency_key","transfer_id")
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT ("idempotency_key") DO NOTHING RETURNING "id"`,
      [input.warehouseId, input.variantId, input.movementType, input.delta, input.before, input.after, input.reason, input.actorUserId, input.sourceReference, input.idempotencyKey, input.transferId ?? null]) as Array<{ id: string }>;
    return rows[0] ?? null;
  }

  private async resolveIdempotency(
    key: string,
    sourceReference: string,
    prefix: string,
    expectedWarehouseId: string,
    expectedVariantId: string,
    expectedMovementType: InventoryMovementType,
    expectedQuantityDelta: number,
  ) {
    const rows = await this.dataSource.query(
      'SELECT "id","warehouse_id","variant_id","movement_type","quantity_delta","quantity_after","source_reference" FROM "inventory_movements" WHERE "idempotency_key"=$1',
      [`${prefix}:${key}`],
    ) as Array<{
      id: string; warehouse_id: string; variant_id: string;
      movement_type: InventoryMovementType; quantity_delta: number | string;
      quantity_after: number | string; source_reference: string | null;
    }>;
    const parseSafeInt = (value: unknown): number => {
      if (typeof value === 'number') return Number.isSafeInteger(value) ? value : Number.NaN;
      if (typeof value === 'string') {
        const trimmed = value.trim();
        if (!/^-?\d+$/.test(trimmed)) return Number.NaN;
        const parsed = Number(trimmed);
        return Number.isSafeInteger(parsed) ? parsed : Number.NaN;
      }
      return Number.NaN;
    };
    const row = rows[0];
    const quantityDelta = row ? parseSafeInt(row.quantity_delta) : Number.NaN;
    const quantityAfter = row ? parseSafeInt(row.quantity_after) : Number.NaN;
    if (
      !row ||
      row.warehouse_id !== expectedWarehouseId ||
      row.variant_id !== expectedVariantId ||
      row.source_reference !== sourceReference ||
      row.movement_type !== expectedMovementType ||
      quantityDelta !== expectedQuantityDelta ||
      !Number.isSafeInteger(quantityAfter)
    ) {
      throw new ConflictException('Idempotency kaliti boshqa operatsiyada ishlatilgan');
    }
    return { warehouseId: row.warehouse_id, variantId: row.variant_id, quantity: quantityAfter, movementId: row.id, replayed: true };
  }

  private async resolveTransfer(key: string, sourceReference: string, manager?: EntityManager) {
    const outKey = `transfer-out:${key}`;
    const inKey = `transfer-in:${key}`;
    const sql = 'SELECT "transfer_id","source_reference","warehouse_id","variant_id","movement_type","quantity_delta" FROM "inventory_movements" WHERE "idempotency_key" IN ($1, $2) ORDER BY CASE WHEN "idempotency_key"=$1 THEN 0 ELSE 1 END';
    const params = [outKey, inKey];
    const rows = (manager
      ? await manager.query(sql, params)
      : await this.dataSource.query(sql, params)) as Array<{
      transfer_id: string | null;
      source_reference: string | null;
      warehouse_id: string;
      variant_id: string;
      movement_type: InventoryMovementType;
      quantity_delta: number | string;
    }>;
    const parseSafeInt = (value: unknown): number => {
      if (typeof value === 'number') return Number.isSafeInteger(value) ? value : Number.NaN;
      if (typeof value === 'string') {
        const trimmed = value.trim();
        if (!/^-?\d+$/.test(trimmed)) return Number.NaN;
        const parsed = Number(trimmed);
        return Number.isSafeInteger(parsed) ? parsed : Number.NaN;
      }
      return Number.NaN;
    };
    const out = rows[0];
    const incoming = rows[1];
    const outDelta = out ? parseSafeInt(out.quantity_delta) : Number.NaN;
    const inDelta = incoming ? parseSafeInt(incoming.quantity_delta) : Number.NaN;
    if (
      rows.length !== 2 ||
      !out ||
      !incoming ||
      !out.transfer_id ||
      out.transfer_id !== incoming.transfer_id ||
      out.source_reference !== sourceReference ||
      incoming.source_reference !== sourceReference ||
      out.movement_type !== 'transfer_out' ||
      incoming.movement_type !== 'transfer_in' ||
      out.warehouse_id === incoming.warehouse_id ||
      !out.variant_id ||
      out.variant_id !== incoming.variant_id ||
      !Number.isSafeInteger(outDelta) ||
      !Number.isSafeInteger(inDelta) ||
      outDelta >= 0 ||
      inDelta <= 0 ||
      -outDelta !== inDelta
    ) {
      throw new ConflictException('Idempotency kaliti boshqa operatsiyada ishlatilgan');
    }
    return { transferId: out.transfer_id, replayed: true };
  }

  private async getInventoryPage(manager: EntityManager, warehouseId: string, query: InventoryListQueryDto) {
    const limit = Math.min(Math.max(Number.isSafeInteger(query.limit) ? query.limit : 20, 1), 100);
    const page = Number.isSafeInteger(query.page) && query.page > 0 ? query.page : 1;
    const search = query.search?.trim();
    const pattern = search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : null;
    const rows = await manager.query(`SELECT wi."warehouse_id",wi."variant_id",wi."on_hand_quantity",v."name" AS "variant_name",v."sku",p."id" AS "product_id",p."name" AS "product_name"
      FROM "warehouse_inventories" wi JOIN "product_variants" v ON v."id"=wi."variant_id" JOIN "products" p ON p."id"=v."product_id"
      WHERE wi."warehouse_id"=$1 AND ($2::text IS NULL OR p."name" ILIKE $2 ESCAPE E'\\\\')
      ORDER BY p."name",v."name",v."id" LIMIT $3 OFFSET $4`, [warehouseId, pattern, limit, (page - 1) * limit]) as InventoryRow[];
    const count = await manager.query(`SELECT count(*)::int AS count FROM "warehouse_inventories" wi JOIN "product_variants" v ON v."id"=wi."variant_id" JOIN "products" p ON p."id"=v."product_id"
      WHERE wi."warehouse_id"=$1 AND ($2::text IS NULL OR p."name" ILIKE $2 ESCAPE E'\\\\')`, [warehouseId, pattern]) as Array<{ count: number }>;
    return { data: rows, page, limit, total: Number(count[0]?.count ?? 0), totalPages: Math.ceil(Number(count[0]?.count ?? 0) / limit) };
  }

  private toWarehouse(row: WarehouseRow) {
    return { id: row.id, sellerId: row.seller_id, name: row.name, address: row.address, latitude: Number(row.latitude), longitude: Number(row.longitude), isActive: row.is_active, isPrimary: row.is_primary, priority: row.priority, createdAt: row.created_at, updatedAt: row.updated_at };
  }

  private operationReference(kind: 'adjustment' | 'transfer', values: unknown[]): string {
    const digest = createHash('sha256').update(JSON.stringify(values)).digest('hex');
    return `${kind}:${digest}`;
  }

  private assertUuid(value: unknown): asserts value is string {
    if (typeof value !== 'string' || !isUUID(value)) throw new BadRequestException('UUID yaroqsiz');
  }

  private canonicalUuid(value: string): string {
    return value.toLowerCase();
  }
}

class IdempotencyConflict extends Error { }

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);
  const rawA = Math.sin(dLat / 2) ** 2 + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  const a = Math.min(1, Math.max(0, rawA));
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
