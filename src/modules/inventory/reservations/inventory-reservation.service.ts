import { ConflictException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { isUUID } from 'class-validator';
import type { EntityManager } from 'typeorm';
import { lockCategoryAncestors } from '../../../products/categories/category-locking.js';
import { activeReservedQuantity } from './reservation-balance-guard.js';
import type { ReservationEventType, ReservationStatus } from './inventory-reservation.entity.js';

type Allocation = { orderItemId: string; warehouseId: string; quantity: number };
type Base = { parentOrderId: string; operationKey: string; correlationId: string; actorUserId?: string; reason?: string };
export type ReservationOperation = Base & (
  | { type: 'hold'; allocations: Allocation[] }
  | { type: 'confirm' }
  | { type: 'expire' }
  | { type: 'release' | 'consume'; allocationId: string; quantity: number }
);
type Item = {
  id: string; reservation_id: string; seller_order_id: string; order_item_id: string; seller_profile_id: string;
  warehouse_id: string; product_id: string; variant_id: string; reserved_quantity: number;
  remaining_quantity: number; consumed_quantity: number; released_quantity: number; status: ReservationStatus;
};
type OrderItem = { id: string; seller_order_id: string; seller_profile_id: string; product_id: string; variant_id: string; quantity: number };
type Parent = { order_status: string; payment_status: string; before_deadline: boolean; paid_on_time: boolean };
type Prepared = { readonly replayed: boolean; readonly resultId: string | null };
type PreparedState = { manager: EntityManager; request: ReservationOperation; claimId: string };
type Balance = { id: string; warehouse_id: string; variant_id: string; on_hand_quantity: number };

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const conflict = (message: string): never => { throw new ConflictException(message); };
const sorted = (values: string[]) => [...new Set(values)].sort();
const pairKey = (warehouse: string, variant: string) => warehouse + ':' + variant;

/**
 * Internal transaction primitives. No HTTP route or worker is enabled here.
 * Prepare before taking domain locks. All calls for an operation must share the
 * same transaction; the caller must roll back on any error.
 */
@Injectable()
export class InventoryReservationService {
  private readonly preparedOn = new WeakMap<Prepared, PreparedState>();

  async execute(manager: EntityManager, request: ReservationOperation): Promise<{ resultId: string; replayed: boolean }> {
    this.requireTransaction(manager);
    return manager.transaction(async (tx) => this.applyPrepared(tx, await this.prepare(tx, request)));
  }

  async prepare(manager: EntityManager, input: ReservationOperation): Promise<Prepared> {
    this.requireTransaction(manager);
    const [isolation] = await manager.query("SELECT current_setting('transaction_isolation') AS isolation") as Array<{ isolation: string }>;
    if (isolation?.isolation !== 'read committed') throw new Error('Reservation writes require READ COMMITTED isolation');
    const request = this.validate(input);
    const payload = request.type === 'hold'
      ? request.allocations.map((a) => [a.orderItemId, a.warehouseId, a.quantity])
      : request.type === 'release' || request.type === 'consume'
        ? [request.allocationId, request.quantity] : [];
    const requestHash = hash([request.type, request.parentOrderId, payload, request.actorUserId ?? null, request.reason ?? null]);
    const inserted = await manager.query(
      "INSERT INTO order_operation_claims (operation_type,scope_id,operation_key,request_hash) " +
      "VALUES ('reservation_transition',$1,$2,$3) ON CONFLICT DO NOTHING RETURNING id",
      [request.parentOrderId, request.operationKey, requestHash],
    ) as Array<{ id: string }>;
    let prepared: Prepared;
    let claimId: string;
    if (inserted.length) {
      claimId = inserted[0].id;
      prepared = { replayed: false, resultId: null };
    } else {
      const [prior] = await manager.query(
        "SELECT id,request_hash,state,result_reference FROM order_operation_claims " +
        "WHERE operation_type='reservation_transition' AND scope_id=$1 AND operation_key=$2",
        [request.parentOrderId, request.operationKey],
      ) as Array<{ id: string; request_hash: string; state: string; result_reference: string | null }>;
      if (!prior || prior.request_hash !== requestHash || prior.state !== 'completed' || !prior.result_reference) {
        return conflict('Rezerv operatsiyasi kaliti boshqa so‘rovda yoki tugallanmagan holatda');
      }
      claimId = prior.id;
      prepared = { replayed: true, resultId: prior.result_reference };
    }
    Object.freeze(prepared);
    this.preparedOn.set(prepared, { manager, request, claimId });
    return prepared;
  }

  async applyPrepared(manager: EntityManager, prepared: Prepared): Promise<{ resultId: string; replayed: boolean }> {
    this.requireTransaction(manager);
    const state = this.preparedOn.get(prepared);
    if (!state || state.manager !== manager) return conflict('Rezerv operatsiyasi boshqa transactionga tegishli');
    this.preparedOn.delete(prepared);
    if (prepared.replayed) return { resultId: prepared.resultId!, replayed: true };
    const request = state.request;
    const scope = await this.lockScope(manager, request);
    if (request.type === 'hold') {
      await this.hold(manager, request, scope);
    } else {
      await this.transition(manager, request, scope, state.claimId);
    }
    const resultId = request.type === 'release' || request.type === 'consume' ? request.allocationId : request.parentOrderId;
    await manager.query(
      "UPDATE order_operation_claims SET state='completed',result_reference=$2,completed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1",
      [state.claimId, resultId],
    );
    return { resultId, replayed: false };
  }

  private requireTransaction(manager: EntityManager) {
    if (!manager.queryRunner?.isTransactionActive) throw new Error('Reservation operation requires an active transaction');
  }

  private validate(input: ReservationOperation): ReservationOperation {
    const uuid = (id: string) => {
      if (typeof id !== 'string' || !isUUID(id)) return conflict('Rezerv identifikatori yaroqsiz');
      return id.toLowerCase();
    };
    const quantity = (q: number) => {
      if (!Number.isSafeInteger(q) || q < 1 || q > 2147483647) return conflict('Rezerv miqdori yaroqsiz');
      return q;
    };
    if (!input || typeof input.operationKey !== 'string' || !input.operationKey.trim() || input.operationKey.length > 255) {
      return conflict('Rezerv operatsiyasi kaliti yaroqsiz');
    }
    if (input.reason !== undefined && (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 300)) {
      return conflict('Rezerv operatsiyasi sababi yaroqsiz');
    }
    const base = {
      parentOrderId: uuid(input.parentOrderId), operationKey: input.operationKey,
      correlationId: uuid(input.correlationId), actorUserId: input.actorUserId ? uuid(input.actorUserId) : undefined,
      reason: input.reason?.trim(),
    };
    if (input.type === 'hold') {
      if (!Array.isArray(input.allocations) || !input.allocations.length) return conflict('Rezerv taqsimoti bo‘sh');
      const allocations = input.allocations.map((a) => ({
        orderItemId: uuid(a.orderItemId), warehouseId: uuid(a.warehouseId), quantity: quantity(a.quantity),
      })).sort((a,b) => pairKey(a.orderItemId,a.warehouseId).localeCompare(pairKey(b.orderItemId,b.warehouseId)));
      if (new Set(allocations.map((a) => pairKey(a.orderItemId,a.warehouseId))).size !== allocations.length) {
        return conflict('Rezerv taqsimoti takrorlangan');
      }
      return { ...base, type: 'hold', allocations };
    }
    if (input.type === 'release' || input.type === 'consume') {
      return { ...base, type: input.type, allocationId: uuid(input.allocationId), quantity: quantity(input.quantity) };
    }
    if (input.type === 'confirm' || input.type === 'expire') return { ...base, type: input.type };
    return conflict('Rezerv operatsiyasi turi yaroqsiz');
  }

  private async lockScope(manager: EntityManager, request: ReservationOperation) {
    const parentId = request.parentOrderId;
    const parentLock = await manager.query('SELECT id FROM parent_orders WHERE id=$1 FOR UPDATE', [parentId]) as unknown[];
    if (!parentLock.length) return conflict('Buyurtma topilmadi');
    const [parent] = await manager.query(
      'SELECT order_status,payment_status,payment_expires_at > clock_timestamp() AS before_deadline,' +
      'coalesce(paid_at <= payment_expires_at,false) AS paid_on_time FROM parent_orders WHERE id=$1', [parentId],
    ) as Parent[];
    const sellers = await manager.query(
      'SELECT sp.id,sp.approval_status,sp.seller_status,sp.archived_at FROM seller_profiles sp ' +
      'WHERE sp.id IN (SELECT seller_profile_id FROM seller_orders WHERE parent_order_id=$1) ORDER BY sp.id FOR UPDATE OF sp',
      [parentId],
    ) as Array<{ id: string; approval_status: string; seller_status: string; archived_at: Date | null }>;
    const orders = await manager.query(
      'SELECT id,seller_profile_id,fulfillment_status FROM seller_orders WHERE parent_order_id=$1 ORDER BY id FOR UPDATE', [parentId],
    ) as Array<{ id: string; seller_profile_id: string; fulfillment_status: string }>;
    const items = await manager.query(
      'SELECT i.id,i.seller_order_id,i.seller_profile_id,i.product_id,i.variant_id,i.quantity ' +
      'FROM order_items i JOIN seller_orders s ON s.id=i.seller_order_id WHERE s.parent_order_id=$1 ORDER BY i.id FOR UPDATE OF i',
      [parentId],
    ) as OrderItem[];
    if (!orders.length || !items.length || orders.some((o) => !items.some((i) => i.seller_order_id === o.id))) return conflict('Buyurtma tarkibi bo‘sh');
    const existing = await manager.query(
      'SELECT i.* FROM inventory_reservation_items i JOIN inventory_reservations r ON r.id=i.reservation_id WHERE r.parent_order_id=$1',
      [parentId],
    ) as Item[];
    const itemMap = new Map(items.map((i) => [i.id,i]));
    const allocations = request.type === 'hold'
      ? request.allocations.map((a) => {
        const item = itemMap.get(a.orderItemId);
        if (!item) return conflict('Buyurtma qatori ushbu buyurtmaga tegishli emas');
        return { warehouse_id: a.warehouseId, variant_id: item.variant_id, seller_profile_id: item.seller_profile_id };
      }) : existing;
    const warehouseIds = sorted(allocations.map((a) => a.warehouse_id));
    const warehouses = await manager.query(
      'SELECT id,seller_id,is_active FROM warehouses WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [warehouseIds],
    ) as Array<{ id: string; seller_id: string; is_active: boolean }>;
    const warehouseMap = new Map(warehouses.map((w) => [w.id,w]));
    for (const a of allocations) {
      const warehouse = warehouseMap.get(a.warehouse_id);
      if (!warehouse || warehouse.seller_id !== a.seller_profile_id || (request.type === 'hold' && !warehouse.is_active)) {
        return conflict('Ombor sotuvchiga tegishli yoki faol emas');
      }
    }
    const productIds = sorted(items.map((i) => i.product_id));
    const productsBefore = await manager.query(
      'SELECT id,category_id,seller_id FROM products WHERE id=ANY($1::uuid[]) ORDER BY id', [productIds],
    ) as Array<{ id: string; category_id: string; seller_id: string }>;
    if (productsBefore.length !== productIds.length) return conflict('Mahsulot topilmadi');
    await lockCategoryAncestors(manager, productsBefore.map((p) => p.category_id));
    const products = await manager.query(
      'SELECT id,category_id,seller_id FROM products WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [productIds],
    ) as typeof productsBefore;
    if (products.some((p,i) => p.category_id !== productsBefore[i]?.category_id || p.seller_id !== productsBefore[i]?.seller_id) ||
      items.some((i) => products.find((p) => p.id === i.product_id)?.seller_id !== i.seller_profile_id)) {
      return conflict('Mahsulot bog‘lanishi o‘zgardi');
    }
    const variants = await manager.query(
      'SELECT id,product_id,inventory_source FROM product_variants WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',
      [sorted(items.map((i) => i.variant_id))],
    ) as Array<{ id: string; product_id: string; inventory_source: string }>;
    if (items.some((i) => {
      const v = variants.find((v) => v.id === i.variant_id);
      return !v || v.product_id !== i.product_id || (request.type === 'hold' && v.inventory_source !== 'warehouse');
    })) return conflict('Variant bog‘lanishi yoki ombor manbasi yaroqsiz');
    const pairs = [...new Map(allocations.map((a) => [pairKey(a.warehouse_id,a.variant_id), a])).values()]
      .sort((a,b) => pairKey(a.warehouse_id,a.variant_id).localeCompare(pairKey(b.warehouse_id,b.variant_id)));
    const balances = await manager.query(
      'SELECT b.id,b.warehouse_id,b.variant_id,b.on_hand_quantity FROM warehouse_inventories b ' +
      'JOIN unnest($1::uuid[],$2::uuid[]) AS p(warehouse_id,variant_id) ' +
      'ON p.warehouse_id=b.warehouse_id AND p.variant_id=b.variant_id ' +
      'ORDER BY b.warehouse_id,b.variant_id FOR UPDATE OF b',
      [pairs.map((p) => p.warehouse_id),pairs.map((p) => p.variant_id)],
    ) as Balance[];
    if (balances.length !== pairs.length) return conflict('Ombor qoldig‘i yozuvi mavjud emas');
    const reservations = await manager.query(
      'SELECT id,seller_order_id,seller_profile_id,status FROM inventory_reservations WHERE parent_order_id=$1 ORDER BY id FOR UPDATE',
      [parentId],
    ) as Array<{ id: string; seller_order_id: string; seller_profile_id: string; status: ReservationStatus }>;
    const lockedItems = await manager.query(
      'SELECT i.* FROM inventory_reservation_items i WHERE i.reservation_id=ANY($1::uuid[]) ORDER BY i.id FOR UPDATE',
      [reservations.map((r) => r.id)],
    ) as Item[];
    return { parent, sellers, orders, items, itemMap, balances, reservations, lockedItems };
  }

  private async hold(manager: EntityManager, request: Extract<ReservationOperation, { type: 'hold' }>,
    scope: Awaited<ReturnType<InventoryReservationService['lockScope']>>) {
    if (scope.parent.order_status !== 'awaiting_payment' || scope.parent.payment_status !== 'pending' ||
      !scope.parent.before_deadline || scope.reservations.length ||
      scope.sellers.some((s) => s.approval_status !== 'approved' || s.seller_status !== 'active' || s.archived_at !== null) ||
      scope.orders.some((s) => s.fulfillment_status !== 'awaiting_payment')) return conflict('Buyurtma rezervlashga tayyor emas');
    const [deadline] = await manager.query('SELECT payment_expires_at > clock_timestamp() AS valid FROM parent_orders WHERE id=$1', [request.parentOrderId]) as Array<{ valid: boolean }>;
    if (!deadline.valid) return conflict('To‘lov muddati tugagan');
    const totals = new Map<string,number>();
    const required = new Map<string,number>();
    for (const a of request.allocations) {
      const item = scope.itemMap.get(a.orderItemId)!;
      totals.set(item.id,(totals.get(item.id) ?? 0) + a.quantity);
      const key = pairKey(a.warehouseId,item.variant_id);
      required.set(key,(required.get(key) ?? 0) + a.quantity);
    }
    if (scope.items.some((i) => totals.get(i.id) !== i.quantity)) return conflict('Rezerv miqdori buyurtmaga mos emas');
    for (const b of scope.balances) {
      const reserved = await activeReservedQuantity(manager,b.warehouse_id,b.variant_id);
      if (BigInt(b.on_hand_quantity) - reserved < BigInt(required.get(pairKey(b.warehouse_id,b.variant_id)) ?? 0)) {
        return conflict('Rezerv uchun mavjud qoldiq yetarli emas');
      }
    }
    const byOrder = new Map<string,string>();
    for (const order of scope.orders) {
      const [r] = await manager.query(
        'INSERT INTO inventory_reservations (parent_order_id,seller_order_id,seller_profile_id) VALUES ($1,$2,$3) RETURNING id',
        [request.parentOrderId,order.id,order.seller_profile_id],
      ) as Array<{ id: string }>;
      byOrder.set(order.id,r.id);
    }
    for (const a of request.allocations) {
      const item = scope.itemMap.get(a.orderItemId)!;
      const reservation = byOrder.get(item.seller_order_id)!;
      const key = 'hold:' + hash([request.parentOrderId,item.id,a.warehouseId]);
      const [allocation] = await manager.query(
        'INSERT INTO inventory_reservation_items (reservation_id,seller_order_id,order_item_id,seller_profile_id,warehouse_id,product_id,' +
        'variant_id,operation_key,reserved_quantity,remaining_quantity) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING id',
        [reservation,item.seller_order_id,item.id,item.seller_profile_id,a.warehouseId,item.product_id,item.variant_id,key,a.quantity],
      ) as Array<{ id: string }>;
      await this.event(manager,request,allocation.id,reservation,'held',null,
        { status: 'payment_pending', remaining_quantity: a.quantity, consumed_quantity: 0, released_quantity: 0 });
    }
  }

  private async transition(manager: EntityManager, request: Exclude<ReservationOperation, { type: 'hold' }>,
    scope: Awaited<ReturnType<InventoryReservationService['lockScope']>>, claimId: string) {
    if (!scope.lockedItems.length) return conflict('Rezerv topilmadi');
    if (request.type === 'confirm' && (scope.parent.payment_status !== 'paid' || !scope.parent.paid_on_time)) {
      return conflict('Tasdiqlangan to‘lov mavjud emas');
    }
    if (request.type === 'expire' && (!['expired','reconciliation_required'].includes(scope.parent.payment_status) || scope.parent.paid_on_time ||
      scope.parent.order_status !== 'cancelled' || scope.parent.before_deadline)) return conflict('To‘lov muddati tugamagan');
    const selected = request.type === 'release' || request.type === 'consume'
      ? scope.lockedItems.filter((i) => i.id === request.allocationId) : scope.lockedItems;
    if (!selected.length) return conflict('Rezerv qatori topilmadi');
    if ((request.type === 'release' || request.type === 'consume') && scope.parent.payment_status === 'refunded' && scope.parent.paid_on_time) {
      const zero = await manager.query(`SELECT 1 FROM payment_allocations a JOIN payment_attempts p ON p.id=a.payment_attempt_id
        WHERE a.parent_order_id=$1 AND a.seller_order_id=$2 AND a.total_amount=0 AND p.status='succeeded'`,
      [request.parentOrderId,selected[0].seller_order_id]) as unknown[];
      if (!zero.length) return conflict('Qaytarilgan buyurtma rezervi yaroqsiz');
    }
    const changes: Array<{ old: Item; next: Item; event: ReservationEventType }> = [];
    for (const item of selected) {
      let next = { ...item };
      let event: ReservationEventType;
      if (request.type === 'confirm') {
        if (item.status !== 'payment_pending') return conflict('Rezerv tasdiqlashga tayyor emas');
        next.status = 'confirmed'; event = 'confirmed';
      } else if (request.type === 'expire') {
        if (item.status !== 'payment_pending') return conflict('Faqat kutilayotgan rezerv tugatiladi');
        next.released_quantity += item.remaining_quantity; next.remaining_quantity = 0; next.status = 'expired'; event = 'expired';
      } else {
        if (item.remaining_quantity < request.quantity || !['confirmed','partially_settled'].includes(item.status) ||
          !(['paid','partially_refunded'].includes(scope.parent.payment_status) ||
            (scope.parent.payment_status === 'refunded' && scope.parent.paid_on_time))) return conflict('Rezerv miqdori yoki holati yaroqsiz');
        if (request.type === 'consume') {
          const order = scope.orders.find((o) => o.id === item.seller_order_id);
          if (!order || !['confirmed','preparing','ready_to_ship','partially_shipped','shipped'].includes(order.fulfillment_status)) {
            return conflict('Sotuvchi buyurtmasi jo‘natishga tayyor emas');
          }
          next.consumed_quantity += request.quantity; event = 'consumed';
        } else {
          next.released_quantity += request.quantity; event = 'released';
        }
        next.remaining_quantity -= request.quantity;
        next.status = next.remaining_quantity > 0 ? 'partially_settled'
          : request.type === 'consume' && next.released_quantity === 0 ? 'consumed' : 'released';
      }
      changes.push({ old: item, next, event });
    }
    const changed = new Map(changes.map((c) => [c.old.id,c.next]));
    const projections = new Map<string,ReservationStatus>();
    for (const reservation of scope.reservations) {
      const items = scope.lockedItems.filter((i) => i.reservation_id === reservation.id).map((i) => changed.get(i.id) ?? i);
      if (!items.length) return conflict('Rezerv taqsimoti bo‘sh');
      const statuses = new Set(items.map((i) => i.status));
      if (statuses.size === 1 && !items.some((i) => i.status === 'released' && i.consumed_quantity > 0)) {
        projections.set(reservation.id,items[0].status);
      } else if (items.some((i) => i.remaining_quantity > 0) && !statuses.has('payment_pending')) {
        projections.set(reservation.id,'partially_settled');
      } else {
        return conflict('Aralash yakuniy rezerv holati uchun biznes qoidasi tasdiqlanmagan');
      }
    }
    for (const { old, next, event } of changes) {
      if (event === 'consumed') {
        const balance = scope.balances.find((b) => b.warehouse_id === old.warehouse_id && b.variant_id === old.variant_id)!;
        const quantity = old.remaining_quantity - next.remaining_quantity;
        const reserved = await activeReservedQuantity(manager,old.warehouse_id,old.variant_id);
        if (BigInt(balance.on_hand_quantity) < reserved) return conflict('Ombor qoldig‘i rezervlardan kam');
        const after = balance.on_hand_quantity - quantity;
        await manager.query('UPDATE warehouse_inventories SET on_hand_quantity=$2,updated_at=clock_timestamp() WHERE id=$1', [balance.id,after]);
        await manager.query(
          'INSERT INTO inventory_movements (warehouse_id,variant_id,movement_type,quantity_delta,quantity_before,quantity_after,' +
          'reason,actor_user_id,source_reference,idempotency_key) VALUES ($1,$2,\'sale_decrement\',$3,$4,$5,$6,$7,$8,$9)',
          [old.warehouse_id,old.variant_id,-quantity,balance.on_hand_quantity,after,request.reason ?? null,
            request.actorUserId ?? null,'reservation:' + old.id,'reservation-consume:' + hash([claimId,old.id])],
        );
      }
      await manager.query(
        'UPDATE inventory_reservation_items SET status=$2,remaining_quantity=$3,consumed_quantity=$4,released_quantity=$5,' +
        'updated_at=clock_timestamp() WHERE id=$1',
        [old.id,next.status,next.remaining_quantity,next.consumed_quantity,next.released_quantity],
      );
      await this.event(manager,request,old.id,old.reservation_id,event,old,next);
    }
    for (const [id,status] of projections) {
      await manager.query('UPDATE inventory_reservations SET status=$2,updated_at=clock_timestamp() WHERE id=$1 AND status<>$2', [id,status]);
    }
  }

  private async event(manager: EntityManager, request: ReservationOperation, itemId: string, reservationId: string,
    type: ReservationEventType,
    before: Pick<Item,'status'|'remaining_quantity'|'consumed_quantity'|'released_quantity'> | null,
    after: Pick<Item,'status'|'remaining_quantity'|'consumed_quantity'|'released_quantity'>) {
    await manager.query(
      'INSERT INTO inventory_reservation_events (reservation_id,reservation_item_id,operation_key,event_type,previous_status,new_status,' +
      'previous_remaining_quantity,previous_consumed_quantity,previous_released_quantity,new_remaining_quantity,new_consumed_quantity,' +
      'new_released_quantity,actor_user_id,reason,correlation_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)',
      [reservationId,itemId,hash([request.operationKey,itemId]),type,before?.status ?? null,after.status,
        before?.remaining_quantity ?? null,before?.consumed_quantity ?? null,before?.released_quantity ?? null,
        after.remaining_quantity,after.consumed_quantity,after.released_quantity,request.actorUserId ?? null,
        request.reason ?? null,request.correlationId],
    );
  }
}
