import { HttpException } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import { AuthSessionEventType } from './auth-session-event.entity.js';
import { AuthSessionsService } from './auth-sessions.service.js';

describe('AuthSessionsService', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const currentSessionId = '22222222-2222-4222-8222-222222222222';
  const otherSessionId = '33333333-3333-4333-8333-333333333333';
  let service: AuthSessionsService;
  let managerQuery: ReturnType<typeof vi.fn>;
  let transaction: ReturnType<typeof vi.fn>;
  let dataSourceQuery: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    managerQuery = vi.fn().mockResolvedValue([]);
    transaction = vi.fn(async (work: (manager: EntityManager) => Promise<void>) =>
      work({ query: managerQuery } as unknown as EntityManager),
    );
    dataSourceQuery = vi.fn();
    service = new AuthSessionsService({
      transaction,
      query: dataSourceQuery,
    } as unknown as DataSource);
  });

  it('lists only safe active session fields and marks the current session', async () => {
    dataSourceQuery.mockResolvedValue([
      {
        id: currentSessionId,
        device_name: 'Chrome on Windows',
        created_at: new Date('2026-01-01T00:00:00Z'),
        last_seen_at: new Date('2026-01-01T01:00:00Z'),
        expires_at: new Date('2026-01-02T00:00:00Z'),
      },
      {
        id: otherSessionId,
        device_name: 'Firefox on Linux',
        created_at: new Date('2026-01-01T00:00:00Z'),
        last_seen_at: new Date('2026-01-01T01:00:00Z'),
        expires_at: new Date('2026-01-02T00:00:00Z'),
      },
    ]);

    const sessions = await service.listActive(userId, currentSessionId);

    expect(dataSourceQuery).toHaveBeenCalledWith(
      expect.stringContaining('"user_id" = $1::uuid'),
      [userId],
    );
    expect(dataSourceQuery.mock.calls[0][0]).toContain('"revoked_at" IS NULL');
    expect(dataSourceQuery.mock.calls[0][0]).toContain(
      '"expires_at" > CURRENT_TIMESTAMP',
    );
    expect(sessions).toHaveLength(2);
    expect(sessions[0].is_current).toBe(true);
    expect(sessions[1].is_current).toBe(false);
    expect(Object.keys(sessions[0]).sort()).toEqual(
      ['created_at', 'device_name', 'expires_at', 'id', 'is_current', 'last_seen_at'].sort(),
    );
  });

  it('updates only the caller current session and writes one logout event in the transaction', async () => {
    managerQuery
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: currentSessionId }])
      .mockResolvedValueOnce([[{ id: currentSessionId }, 1]])
      .mockResolvedValueOnce([]);

    await service.logoutCurrent(userId, currentSessionId);

    expect(transaction).toHaveBeenCalledOnce();
    expect(managerQuery.mock.calls[0][0]).toContain('FOR UPDATE');
    expect(managerQuery.mock.calls[1][0]).toContain('FROM "auth_sessions"');
    expect(managerQuery.mock.calls[1][0]).toContain('FOR UPDATE');
    expect(managerQuery.mock.calls[2][0]).toContain('clock_timestamp()');
    expect(managerQuery.mock.calls[2][1]).toEqual([currentSessionId, userId]);
    expect(managerQuery.mock.calls[3][0]).toContain('INSERT INTO "auth_session_events"');
    expect(managerQuery.mock.calls[3][1]).toEqual([
      AuthSessionEventType.LOGOUT,
      userId,
      userId,
      currentSessionId,
      1,
      'user_logout',
    ]);
  });

  it('does not revoke another device during current logout', async () => {
    managerQuery
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: currentSessionId }])
      .mockResolvedValueOnce([[{ id: currentSessionId }, 1]])
      .mockResolvedValueOnce([]);

    await service.logoutCurrent(userId, currentSessionId);

    expect(managerQuery.mock.calls[2][1]).toEqual([currentSessionId, userId]);
  });

  it('returns the same no-op result for a foreign or missing session without an audit event', async () => {
    managerQuery.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    await expect(service.revokeOne(userId, otherSessionId)).resolves.toBeUndefined();

    expect(managerQuery).toHaveBeenCalledTimes(2);
    expect(managerQuery.mock.calls[1][1]).toEqual([otherSessionId, userId]);
  });

  it('revokes an owned session and inserts its audit event in the same transaction', async () => {
    managerQuery
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: otherSessionId }])
      .mockResolvedValueOnce([[{ id: otherSessionId }, 1]])
      .mockResolvedValueOnce([]);

    await service.revokeOne(userId, otherSessionId);

    expect(managerQuery).toHaveBeenCalledTimes(4);
    expect(managerQuery.mock.calls[3][1]).toEqual([
      AuthSessionEventType.SESSION_REVOKED,
      userId,
      userId,
      otherSessionId,
      1,
      'user_requested',
    ]);
  });

  it('revokes all and records the actual affected count in one event', async () => {
    managerQuery
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ locked_count: 3 }])
      .mockResolvedValueOnce([{ affected_count: 2 }])
      .mockResolvedValueOnce([]);

    await service.logoutAll(userId);

    expect(managerQuery.mock.calls[1][0]).toContain('"locked_sessions"');
    expect(managerQuery.mock.calls[1][1]).toEqual([userId]);
    expect(managerQuery.mock.calls[3][1]).toEqual([
      AuthSessionEventType.LOGOUT_ALL,
      userId,
      userId,
      null,
      2,
      'user_logout_all',
    ]);
    expect(managerQuery.mock.calls.filter(([sql]) =>
      String(sql).includes('INSERT INTO "auth_session_events"'),
    )).toHaveLength(1);
  });

  it('serializes parallel revoke operations through the same per-user row lock', async () => {
    const invocations: Array<() => Promise<void>> = [
      () => service.revokeOne(userId, currentSessionId),
      () => service.logoutAll(userId),
    ];
    managerQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('count(*)::integer')) {
        return [{ affected_count: 0 }];
      }
      if (sql.includes('"locked_sessions"')) return [{ locked_count: 1 }];
      if (sql.includes('SELECT "id" FROM "auth_sessions"')) {
        return [{ id: currentSessionId }];
      }
      if (sql.includes('UPDATE "auth_sessions"')) {
        return [[{ id: currentSessionId }, 1]];
      }
      return [];
    });

    await Promise.all(invocations.map((invoke) => invoke()));

    const lockCalls = managerQuery.mock.calls.filter(([sql]) =>
      String(sql).includes('FROM "users"') && String(sql).includes('FOR UPDATE'),
    );
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(lockCalls).toHaveLength(2);
    expect(lockCalls.every(([, parameters]) => parameters[0] === userId)).toBe(true);
  });

  it('fails the transaction if audit insertion fails after a revoke update', async () => {
    managerQuery
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: currentSessionId }])
      .mockResolvedValueOnce([[{ id: currentSessionId }, 1]])
      .mockRejectedValueOnce(new Error('database detail must not escape'));

    await expect(service.revokeOne(userId, currentSessionId)).rejects.toMatchObject({
      status: 500,
    });
    expect(managerQuery).toHaveBeenCalledTimes(4);
    expect(managerQuery.mock.calls[3][0]).toContain('INSERT INTO "auth_session_events"');
  });

  it('fails closed with a generic server error when listing fails', async () => {
    dataSourceQuery.mockRejectedValue(new Error('sensitive database error'));

    try {
      await service.listActive(userId, currentSessionId);
      expect.fail('Expected service call to reject');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(500);
      expect((error as Error).message).not.toContain('sensitive database error');
    }
  });
});
