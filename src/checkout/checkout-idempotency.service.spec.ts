import { ConflictException } from '@nestjs/common';
import { getMetadataArgsStorage } from 'typeorm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CheckoutIdempotencyService } from './checkout-idempotency.service.js';
import { ParentOrder } from './parent-order.entity.js';

const input = {
  buyerUserId: 'buyer-1',
  operationKey: 'checkout-1',
  requestHash: 'hash-1',
  claimId: 'claim-1',
  parentOrderId: 'order-1',
  paymentExpiresAt: new Date('2026-12-28T17:32:00Z'),
};

function createManager(opts: {
  claim: Record<string, unknown>;
  insertId?: string | null;
}) {
  const saved: Record<string, unknown> = { ...opts.claim };
  const manager = {
    createQueryBuilder: vi.fn(() => ({
      insert: vi.fn(() => ({
        values: vi.fn(() => ({
          orIgnore: vi.fn(() => ({
            returning: vi.fn(() => ({
              execute: vi.fn(async () => ({ row: opts.insertId ? [{ id: opts.insertId }] : [] })),
            })),
            execute: vi.fn(async () => ({ identifiers: opts.insertId ? [{ id: opts.insertId }] : [] })),
          })),
        })),
      })),
    })),
    getRepository: vi.fn(() => ({
      findOneOrFail: vi.fn(async () => saved),
    })),
    create: vi.fn(() => ({ id: input.parentOrderId })),
    insert: vi.fn(async () => ({})),
    save: vi.fn(async (value: Record<string, unknown>) => {
      Object.assign(saved, value);
      return value;
    }),
  };
  return { manager, saved };
}

describe('CheckoutIdempotencyService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns a stored result when the same key and hash replay', async () => {
    const claim = {
      id: input.claimId,
      buyerUserId: input.buyerUserId,
      operationKey: input.operationKey,
      requestHash: input.requestHash,
      status: 'completed',
      resultPayload: { ok: true },
      resultHttpStatus: 201,
      resultVersion: 1,
    };
    const { manager } = createManager({ claim, insertId: null });
    const dataSource = { transaction: vi.fn((cb: (m: unknown) => Promise<unknown>) => cb(manager)) };
    const service = new CheckoutIdempotencyService(dataSource as never);

    const out = await service.runClaim(input, async () => ({ httpStatus: 201, payload: { ok: true } }));

    expect(out.replayed).toBe(true);
    expect(out.result).toEqual({ httpStatus: 201, payload: { ok: true } });
    expect(manager.insert).not.toHaveBeenCalled();
  });

  it('replays the complete generic result without losing top-level fields', async () => {
    const claim = {
      id: input.claimId,
      buyerUserId: input.buyerUserId,
      operationKey: input.operationKey,
      requestHash: input.requestHash,
      status: 'processing',
      resultPayload: null,
      resultHttpStatus: null,
      resultVersion: 0,
    };
    const { manager, saved } = createManager({ claim, insertId: input.claimId });
    const dataSource = { transaction: vi.fn((cb: (m: unknown) => Promise<unknown>) => cb(manager)) };
    const service = new CheckoutIdempotencyService(dataSource as never);
    const completeResult = {
      httpStatus: 201,
      payload: { created: true },
      responseReference: 'order-response-1',
    };
    let mutationCount = 0;

    const first = await service.runClaim(input, async () => {
      mutationCount += 1;
      return completeResult;
    });
    const replay = await service.runClaim({
      ...input,
      claimId: 'retry-claim-id',
      parentOrderId: 'retry-parent-order-id',
    }, async () => {
      mutationCount += 1;
      return completeResult;
    });

    expect(first).toEqual({ result: completeResult, replayed: false });
    expect(replay).toEqual({ result: first.result, replayed: true });
    expect(saved.resultPayload).toEqual(completeResult);
    expect(saved.resultVersion).toBe(2);
    expect(mutationCount).toBe(1);
  });

  it('declares the checkout claim uniqueness once in ParentOrder metadata', () => {
    const metadata = getMetadataArgsStorage();
    const claimUnique = metadata.uniques.filter(
      (entry) => entry.target === ParentOrder && entry.name === 'UQ_parent_orders_checkout_claim',
    );
    const duplicateClaimIndex = metadata.indices.filter(
      (entry) => entry.target === ParentOrder && entry.name === 'UQ_parent_orders_checkout_claim',
    );

    expect(claimUnique).toHaveLength(1);
    expect(claimUnique[0]?.columns).toEqual(['checkoutClaimId']);
    expect(duplicateClaimIndex).toHaveLength(0);
  });

  it('throws 409 when the same key has a different hash', async () => {
    const claim = {
      id: input.claimId,
      buyerUserId: input.buyerUserId,
      operationKey: input.operationKey,
      requestHash: 'other-hash',
      status: 'completed',
      resultPayload: {},
      resultHttpStatus: 200,
      resultVersion: 1,
    };
    const { manager } = createManager({ claim, insertId: null });
    const dataSource = { transaction: vi.fn((cb: (m: unknown) => Promise<unknown>) => cb(manager)) };
    const service = new CheckoutIdempotencyService(dataSource as never);

    await expect(
      service.runClaim(input, async () => ({ httpStatus: 201, payload: {} })),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('creates parent order and completes the claim for a new operation', async () => {
    const claim = {
      id: input.claimId,
      buyerUserId: input.buyerUserId,
      operationKey: input.operationKey,
      requestHash: input.requestHash,
      status: 'processing',
      resultPayload: null,
      resultHttpStatus: null,
      resultVersion: 0,
    };
    const { manager, saved } = createManager({ claim, insertId: input.claimId });
    const dataSource = { transaction: vi.fn((cb: (m: unknown) => Promise<unknown>) => cb(manager)) };
    const service = new CheckoutIdempotencyService(dataSource as never);

    const out = await service.runClaim(input, async () => ({
      httpStatus: 201,
      payload: { created: true },
    }));

    expect(out.replayed).toBe(false);
    expect(manager.insert).toHaveBeenCalledOnce();
    expect(saved.status).toBe('completed');
    expect(saved.resultHttpStatus).toBe(201);
  });
});
