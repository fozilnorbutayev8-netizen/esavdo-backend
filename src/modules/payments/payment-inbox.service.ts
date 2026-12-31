import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

export type VerifiedProviderEvent = {
  provider: string; eventId: string; eventType: string; payloadSha256: string;
  transactionId?: string; amount?: string; currency?: string;
};

/** Internal boundary. The provider adapter must verify the signature and replay window first. */
@Injectable()
export class PaymentInboxService {
  async recordVerified(manager: EntityManager, event: VerifiedProviderEvent): Promise<{ id: string; replayed: boolean }> {
    if (!manager.queryRunner?.isTransactionActive) throw new Error('Inbox write requires an active transaction');
    if (!event || typeof event.provider !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(event.provider) ||
      typeof event.eventId !== 'string' || !event.eventId.trim() || event.eventId.length > 160 ||
      typeof event.eventType !== 'string' || !/^[a-z][a-z0-9_.:-]{0,79}$/.test(event.eventType) ||
      typeof event.payloadSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(event.payloadSha256) ||
      (event.transactionId !== undefined && (typeof event.transactionId !== 'string' ||
        !event.transactionId.trim() || event.transactionId.length > 160)) ||
      ((event.amount === undefined) !== (event.currency === undefined)) ||
      (event.amount !== undefined && (typeof event.amount !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(event.amount))) ||
      (event.currency !== undefined && (typeof event.currency !== 'string' || !/^[A-Z]{3}$/.test(event.currency)))) {
      throw new BadRequestException('Invalid verified provider event');
    }
    const params = [event.provider,event.eventId,event.transactionId ?? null,event.eventType,
      event.payloadSha256,event.amount ?? null,event.currency ?? null];
    const inserted = await manager.query(
      'INSERT INTO payment_provider_inbox (provider,provider_event_id,provider_transaction_id,event_type,payload_sha256,amount,currency,verified_at) ' +
      'VALUES ($1,$2,$3,$4,$5,$6,$7,clock_timestamp()) ON CONFLICT (provider,provider_event_id) DO NOTHING RETURNING id',
      params,
    ) as Array<{ id: string }>;
    if (inserted[0]) return { id: inserted[0].id, replayed: false };
    const [existing] = await manager.query(
      'SELECT id FROM payment_provider_inbox WHERE provider=$1 AND provider_event_id=$2 ' +
      'AND provider_transaction_id IS NOT DISTINCT FROM $3 AND event_type=$4 AND payload_sha256=$5 ' +
      'AND amount IS NOT DISTINCT FROM $6::numeric AND currency IS NOT DISTINCT FROM $7::char(3)',
      params,
    ) as Array<{ id: string }>;
    if (!existing) throw new ConflictException('Provider event ID has a different envelope');
    return { id: existing.id, replayed: true };
  }
}
