import { ConflictException, Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { CheckoutIdempotencyClaim } from './checkout-idempotency-claim.entity.js';
import { ParentOrder } from './parent-order.entity.js';

export interface IdempotencyOperationInput {
  buyerUserId: string;
  operationKey: string;
  requestHash: string;
  claimId: string;
  parentOrderId: string;
  paymentExpiresAt: Date;
}

export interface OperationResult {
  httpStatus: number;
  payload: Record<string, unknown>;
}

const LEGACY_RESULT_VERSION = 1;
const FULL_RESULT_VERSION = 2;

function isOperationResult(value: unknown): value is OperationResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const result = value as Record<string, unknown>;
  return typeof result.httpStatus === 'number'
    && typeof result.payload === 'object'
    && result.payload !== null
    && !Array.isArray(result.payload);
}

@Injectable()
export class CheckoutIdempotencyService {
  constructor(private readonly dataSource: DataSource) {}

  async runClaim<T extends OperationResult>(
    input: IdempotencyOperationInput,
    mutate: (manager: EntityManager, claim: CheckoutIdempotencyClaim) => Promise<T>,
  ): Promise<{ result: T; replayed: boolean }> {
    return this.dataSource.transaction(async (manager) => {
      await manager
        .createQueryBuilder(CheckoutIdempotencyClaim, 'claim')
        .insert()
        .values({
          id: input.claimId,
          buyerUserId: input.buyerUserId,
          operationKey: input.operationKey,
          requestHash: input.requestHash,
          status: 'processing',
          parentOrderId: input.parentOrderId,
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .orIgnore()
        .execute();

       const claim = await manager
        .getRepository(CheckoutIdempotencyClaim)
        .findOneOrFail({
          where: {
            buyerUserId: input.buyerUserId,
            operationKey: input.operationKey,
          },
          lock: { mode: 'pessimistic_write' },
        });

      if (claim.requestHash !== input.requestHash) {
        throw new ConflictException('Idempotency key reused with a different payload');
      }

      if (claim.status === 'completed') {
        if (claim.resultVersion === LEGACY_RESULT_VERSION) {
          const payload = (claim.resultPayload ?? {}) as Record<string, unknown>;
          return {
            result: {
              httpStatus: claim.resultHttpStatus ?? 200,
              payload,
            } as unknown as T,
            replayed: true,
          };
        }

        if (claim.resultVersion !== FULL_RESULT_VERSION || !isOperationResult(claim.resultPayload)) {
          throw new ConflictException('Idempotency result is not replayable');
        }
        if (claim.resultHttpStatus !== claim.resultPayload.httpStatus) {
          throw new ConflictException('Idempotency result status is inconsistent');
        }
        return { result: claim.resultPayload as unknown as T, replayed: true };
      }

      if (claim.status !== 'processing') {
        throw new ConflictException('Idempotency claim is in an invalid state');
      }

      const order = manager.create(ParentOrder, {
        id: input.parentOrderId,
        buyerUserId: input.buyerUserId,
        checkoutClaimId: input.claimId,
        paymentStatus: 'pending',
        orderStatus: 'awaiting_payment',
        paymentExpiresAt: input.paymentExpiresAt,
      });
      await manager.insert(ParentOrder, order);

      const result = await mutate(manager, claim);
      // JSONB is the replay source of truth, so return the same JSON-safe shape on the first response.
      const replayableResult = JSON.parse(JSON.stringify(result)) as T;

      claim.status = 'completed';
      claim.resultPayload = replayableResult as unknown as Record<string, unknown>;
      claim.resultHttpStatus = replayableResult.httpStatus;
      claim.resultVersion = FULL_RESULT_VERSION;
      await manager.save(claim);

      return { result: replayableResult, replayed: false };
    });
  }
}
