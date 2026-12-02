import type { Repository } from 'typeorm';
import { User } from '../users/user.entity.js';
import { CurrentUserLoader } from './current-user-loader.service.js';

const userId = '11111111-1111-4111-8111-111111111111';
const sessionId = '22222222-2222-4222-8222-222222222222';
const row = {
  sub: userId,
  phone: '+998901234567',
  sid: sessionId,
  last_seen_updated: false,
};

describe('CurrentUserLoader', () => {
  it('checks session ownership, revocation, expiry, and active user in one query', async () => {
    const query = vi.fn().mockResolvedValue([row]);
    const loader = new CurrentUserLoader({ query } as unknown as Repository<User>);

    await expect(
      loader.loadActiveSessionUser(userId, sessionId),
    ).resolves.toEqual({
      sub: userId,
      phone: '+998901234567',
      sid: sessionId,
    });

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, parameters] = query.mock.calls[0] as [string, unknown[]];
    expect(parameters).toEqual([sessionId, userId]);
    expect(sql).toContain('auth_session."id" = $1::uuid');
    expect(sql).toContain('auth_session."user_id" = $2::uuid');
    expect(sql).toContain('auth_session."revoked_at" IS NULL');
    expect(sql).toContain('auth_session."expires_at" > CURRENT_TIMESTAMP');
    expect(sql).toContain('auth_user."isActive" = TRUE');
    expect(sql.match(/CURRENT_TIMESTAMP/g)).not.toBeNull();
  });

  it('touches last_seen_at only when it is at least five minutes old', async () => {
    const query = vi.fn().mockResolvedValue([row]);
    const loader = new CurrentUserLoader({ query } as unknown as Repository<User>);

    await loader.loadActiveSessionUser(userId, sessionId);

    const [sql] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('UPDATE "auth_sessions" AS auth_session');
    expect(sql).toContain('SET "last_seen_at" = CURRENT_TIMESTAMP');
    expect(sql).toContain(
      `auth_session."last_seen_at" <= CURRENT_TIMESTAMP - INTERVAL '5 minutes'`,
    );
    expect(sql).toContain('RETURNING auth_session."id" AS "session_id"');
    expect(sql).toContain('LEFT JOIN "last_seen_update"');
  });

  it('returns null if no active user-owned session matches', async () => {
    const query = vi.fn().mockResolvedValue([]);
    const loader = new CurrentUserLoader({ query } as unknown as Repository<User>);

    await expect(
      loader.loadActiveSessionUser(userId, sessionId),
    ).resolves.toBeNull();
  });

  it('propagates database errors so the guard can fail closed', async () => {
    const query = vi.fn().mockRejectedValue(new Error('database unavailable'));
    const loader = new CurrentUserLoader({ query } as unknown as Repository<User>);

    await expect(
      loader.loadActiveSessionUser(userId, sessionId),
    ).rejects.toThrow('database unavailable');
  });

  it('uses the same conditional statement for parallel requests', async () => {
    const query = vi.fn().mockResolvedValue([row]);
    const loader = new CurrentUserLoader({ query } as unknown as Repository<User>);

    await Promise.all([
      loader.loadActiveSessionUser(userId, sessionId),
      loader.loadActiveSessionUser(userId, sessionId),
    ]);

    expect(query).toHaveBeenCalledTimes(2);
    const statements = query.mock.calls.map(([sql]) => String(sql));
    expect(statements[0]).toContain(
      `auth_session."last_seen_at" <= CURRENT_TIMESTAMP - INTERVAL '5 minutes'`,
    );
    expect(statements[1]).toContain(
      `auth_session."last_seen_at" <= CURRENT_TIMESTAMP - INTERVAL '5 minutes'`,
    );
  });
});
