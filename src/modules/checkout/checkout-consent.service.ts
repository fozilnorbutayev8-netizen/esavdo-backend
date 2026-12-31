import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { checkoutCartFingerprint } from './checkout-cart-fingerprint.js';
import type { CreateCheckoutConsentDto } from './dto/create-checkout-consent.dto.js';

type QuoteItem = { id: string; cart_item_id: string; requested_quantity: number; is_available: boolean; current_unit_price: string | null };
type Plan = { quoteShipmentId: string; deliveryFee: string };
const stale = (): never => { throw new ConflictException('Quote yoki tanlov o‘zgardi. Yangi quote oling.'); };
const compareId = (a: { quoteShipmentId: string }, b: { quoteShipmentId: string }) =>
  a.quoteShipmentId < b.quoteShipmentId ? -1 : a.quoteShipmentId > b.quoteShipmentId ? 1 : 0;

/** Stable UUID v5 for replay. The separate SHA-256 digest is the consent evidence hash. */
function consentId(hash: string): string {
  const bytes = createHash('sha1').update(Buffer.from('6ba7b8119dad11d180b400c04fd430c8', 'hex'))
    .update('esavdo:checkout-consent:v1:' + hash).digest().subarray(0,16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

@Injectable()
export class CheckoutConsentService {
  constructor(private readonly dataSource: DataSource) {}

  async create(buyerInput: string, body: CreateCheckoutConsentDto) {
    if (typeof buyerInput !== 'string' || !isUUID(buyerInput) || !body || typeof body.quoteId !== 'string' || !isUUID(body.quoteId) || !/^[a-f0-9]{64}$/.test(body.quoteHash) ||
      body.accept !== true || !Array.isArray(body.selectedCartItemIds) || !body.selectedCartItemIds.length ||
      body.selectedCartItemIds.length > 200 || body.selectedCartItemIds.some((id) => typeof id !== 'string' || !isUUID(id)) ||
      !Array.isArray(body.acceptedShipmentPlan) || !body.acceptedShipmentPlan.length || body.acceptedShipmentPlan.length > 1000 ||
      body.acceptedShipmentPlan.some((p) => !p || typeof p.quoteShipmentId !== 'string' || !isUUID(p.quoteShipmentId) ||
        typeof p.deliveryFee !== 'string' || !/^(0|[1-9]\d{0,19})$/.test(p.deliveryFee))) {
      throw new BadRequestException('Rozilik so‘rovi yaroqsiz');
    }
    const buyer = buyerInput.toLowerCase();
    const quoteId = body.quoteId.toLowerCase();
    const selection = body.selectedCartItemIds.map((id) => id.toLowerCase()).sort();
    const plan = body.acceptedShipmentPlan.map((p) => ({
      quoteShipmentId: p.quoteShipmentId.toLowerCase(), deliveryFee: p.deliveryFee,
    })).sort(compareId);
    if (new Set(selection).size !== selection.length || new Set(plan.map((p) => p.quoteShipmentId)).size !== plan.length) {
      throw new BadRequestException('Takrorlangan tanlov yoki shipment');
    }

    return this.dataSource.transaction('READ COMMITTED', async (manager) => {
      const [quote] = await manager.query(
        'SELECT id,payload_hash,cart_fingerprint,policy_snapshot,expires_at > clock_timestamp() AS live ' +
        'FROM checkout_quotes WHERE id=$1 AND buyer_user_id=$2', [quoteId,buyer],
      ) as Array<{ id: string; payload_hash: string; cart_fingerprint: string;
        policy_snapshot: { selectedCartItemIds?: string[] } | null; live: boolean }>;
      if (!quote) throw new NotFoundException('Quote topilmadi');
      if (!quote.live || quote.payload_hash !== body.quoteHash ||
        !Array.isArray(quote.policy_snapshot?.selectedCartItemIds) ||
        !isDeepStrictEqual([...quote.policy_snapshot.selectedCartItemIds].sort(), selection)) return stale();

      const cart = await manager.query(
        'SELECT i.id,i.variant_id,i.quantity FROM cart_items i JOIN carts c ON c.id=i.cart_id WHERE c.user_id=$1 ORDER BY i.id',
        [buyer],
      ) as Array<{ id: string; variant_id: string; quantity: number }>;
      if (checkoutCartFingerprint(cart) !== quote.cart_fingerprint) return stale();
      const items = await manager.query(
        'SELECT id,cart_item_id,requested_quantity,is_available,current_unit_price FROM checkout_quote_items WHERE quote_id=$1 ORDER BY id',
        [quoteId],
      ) as QuoteItem[];
      const selected = items.filter((i) => selection.includes(i.cart_item_id));
      if (selected.length !== selection.length || selected.some((i) => !i.is_available || i.current_unit_price === null)) return stale();

      const shipments = await manager.query(
        'SELECT s.id,s.delivery_fee FROM checkout_quote_shipments s WHERE s.quote_id=$1 AND EXISTS (' +
        'SELECT 1 FROM checkout_quote_shipment_items a WHERE a.quote_shipment_id=s.id AND a.quote_item_id=ANY($2::uuid[]))',
        [quoteId, selected.map((i) => i.id)],
      ) as Array<{ id: string; delivery_fee: string }>;
      const expectedPlan: Plan[] = shipments.map((s) => ({ quoteShipmentId: s.id, deliveryFee: s.delivery_fee })).sort(compareId);
      if (!expectedPlan.length || !isDeepStrictEqual(plan, expectedPlan)) return stale();
      const allocations = await manager.query(
        'SELECT quote_item_id,quantity FROM checkout_quote_shipment_items WHERE quote_id=$1 AND quote_item_id=ANY($2::uuid[])',
        [quoteId,selected.map((i) => i.id)],
      ) as Array<{ quote_item_id: string; quantity: number }>;
      if (selected.some((i) => allocations.filter((a) => a.quote_item_id === i.id)
        .reduce((n,a) => n + a.quantity,0) !== i.requested_quantity)) return stale();

      const evidence = selected.map((i) => [i.cart_item_id,i.id,i.current_unit_price]).sort((a,b) =>
        String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0);
      const hash = createHash('sha256').update(JSON.stringify(
        ['consent-v1',buyer,quoteId,quote.payload_hash,evidence,expectedPlan],
      )).digest('hex');
      const id = consentId(hash);
      const inserted = await manager.query(
        'INSERT INTO checkout_consents (id,quote_id,buyer_user_id,quote_hash,consent_hash,accepted_shipment_plan,accepted_at) ' +
        'VALUES ($1,$2,$3,$4,$5,$6::jsonb,clock_timestamp()) ON CONFLICT (id) DO NOTHING RETURNING id',
        [id,quoteId,buyer,quote.payload_hash,hash,JSON.stringify(expectedPlan)],
      ) as Array<{ id: string }>;
      if (inserted.length) {
        for (const item of items) {
          const accepted = selection.includes(item.cart_item_id);
          await manager.query(
            'INSERT INTO checkout_consent_items (consent_id,quote_id,buyer_user_id,quote_item_id,selected,accepted_unit_price) ' +
            'VALUES ($1,$2,$3,$4,$5,$6)',
            [id,quoteId,buyer,item.id,accepted,accepted ? item.current_unit_price : null],
          );
        }
      } else {
        const [existing] = await manager.query(
          'SELECT consent_hash,quote_hash FROM checkout_consents WHERE id=$1 AND quote_id=$2 AND buyer_user_id=$3',
          [id,quoteId,buyer],
        ) as Array<{ consent_hash: string; quote_hash: string }>;
        if (!existing || existing.consent_hash !== hash || existing.quote_hash !== quote.payload_hash) return stale();
      }
      const [live] = await manager.query(
        'SELECT expires_at > clock_timestamp() AS live FROM checkout_quotes WHERE id=$1', [quoteId],
      ) as Array<{ live: boolean }>;
      if (!live?.live) return stale();
      return this.readOwned(manager,buyer,id);
    });
  }

  async getOwned(buyer: string, id: string) {
    return this.dataSource.transaction('READ COMMITTED', (manager) => this.readOwned(manager,buyer.toLowerCase(),id.toLowerCase()));
  }

  private async readOwned(manager: EntityManager, buyer: string, id: string) {
    const [consent] = await manager.query(
      'SELECT id,quote_id,quote_hash,consent_hash,accepted_shipment_plan,accepted_at ' +
      'FROM checkout_consents WHERE id=$1 AND buyer_user_id=$2', [id,buyer],
    ) as Array<{ id: string; quote_id: string; quote_hash: string; consent_hash: string;
      accepted_shipment_plan: Plan[]; accepted_at: Date }>;
    if (!consent) throw new NotFoundException('Rozilik topilmadi');
    const items = await manager.query(
      'SELECT q.cart_item_id,c.selected,c.accepted_unit_price FROM checkout_consent_items c ' +
      'JOIN checkout_quote_items q ON q.id=c.quote_item_id WHERE c.consent_id=$1 ORDER BY q.cart_item_id', [id],
    ) as Array<{ cart_item_id: string; selected: boolean; accepted_unit_price: string | null }>;
    return { ...consent, selected_cart_item_ids: items.filter((i) => i.selected).map((i) => i.cart_item_id), items };
  }
}
