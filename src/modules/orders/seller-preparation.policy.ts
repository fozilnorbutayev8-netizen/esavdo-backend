import { BadRequestException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import type { EntityManager } from 'typeorm';

type Policy = { version: string; hours: number };

@Injectable()
export class SellerPreparationPolicy {
  async current(m: EntityManager): Promise<Policy> {
    const [policy] = await m.query('SELECT version,hours FROM seller_preparation_policies ORDER BY revision DESC LIMIT 1') as Policy[];
    if (!policy) throw new Error('Seller preparation policy is missing');
    return policy;
  }

  async forAcceptance(m: EntityManager): Promise<Policy> {
    await m.query('LOCK TABLE seller_preparation_policies IN SHARE MODE');
    return this.current(m);
  }
}

@Injectable()
export class SellerPreparationSettingsService {
  constructor(private readonly db: DataSource, private readonly policy: SellerPreparationPolicy) {}

  current() { return this.db.transaction('READ COMMITTED', (m) => this.policy.current(m)); }

  async update(actor: string, hours: number, reason?: string): Promise<Policy> {
    if (!isUUID(actor) || !Number.isSafeInteger(hours) || hours < 1 || hours > 876000 ||
      (reason !== undefined && (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 300))) {
      throw new BadRequestException('Tayyorlash sozlamasi yaroqsiz');
    }
    return this.db.transaction('READ COMMITTED', async (m) => {
      // Serialize policy revisions while allowing acceptance transactions to read the last committed revision.
      await m.query('LOCK TABLE seller_preparation_policies IN EXCLUSIVE MODE');
      const version = 'seller-prep-' + randomUUID();
      await m.query('INSERT INTO seller_preparation_policies (version,hours,actor_user_id,reason) VALUES ($1,$2,$3,$4)',
        [version,hours,actor,reason?.trim() ?? null]);
      return { version, hours };
    });
  }
}
