import { randomInt, randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { getDataSourceToken, getRepositoryToken } from '@nestjs/typeorm';
import { JwtModule } from '@nestjs/jwt';
import { DataSource, type Repository } from 'typeorm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import * as bcrypt from 'bcrypt';
import { AuthController } from '../src/modules/auth/auth.controller.js';
import { AuthService } from '../src/modules/auth/auth.service.js';
import { CurrentUserLoader } from '../src/modules/auth/current-user-loader.service.js';
import { JwtAuthGuard } from '../src/modules/auth/jwt-auth.guard.js';
import { AuthSessionsService } from '../src/modules/auth/sessions/auth-sessions.service.js';
import { AuthSessionEventType } from '../src/modules/auth/sessions/auth-session-event.entity.js';
import { User } from '../src/modules/users/user.entity.js';
import { UsersService } from '../src/modules/users/users.service.js';
import { RolesService } from '../src/modules/roles/roles.service.js';
import { LoginRateLimiter } from '../src/modules/auth/login-rate-limit/login-rate-limiter.service.js';
import { createJwtModuleOptions } from '../src/modules/auth/security.module.js';
import {
  initializeSessionTestDatabase,
  initializeSessionRuntimeDataSource,
  SESSION_TEST_DATABASE_TARGET,
  assertSessionTestDatabaseTarget,
  assertSafeSessionTestDataSourceOptions,
} from './session-revocation-test-data-source.js';

const TEST_JWT_SECRET = 'session-revocation-integration-secret-32-bytes';
const TEST_PASSWORD = 'integration-test-password-42';

interface LoginResult {
  access_token: string;
  sid: string;
  sub: string;
  exp: number;
}

describe('Session revocation PostgreSQL integration', () => {
  let dataSource: DataSource;
  let runtimeDataSource: DataSource;
  let app: INestApplication<App>;
  let usersRepository: Repository<User>;

  beforeAll(async () => {
    dataSource = await initializeSessionTestDatabase();
    usersRepository = dataSource.getRepository(User);
    runtimeDataSource = await initializeSessionRuntimeDataSource();

    const moduleRef = await Test.createTestingModule({
      imports: [JwtModule.register(createJwtModuleOptions(TEST_JWT_SECRET))],
      controllers: [AuthController],
      providers: [
        AuthService,
        AuthSessionsService,
        CurrentUserLoader,
        JwtAuthGuard,
        UsersService,
        {
          provide: getDataSourceToken(),
          useValue: runtimeDataSource,
        },
        {
          provide: getRepositoryToken(User),
          useValue: usersRepository,
        },
        {
          provide: RolesService,
          useValue: { getRoleKeysForUser: vi.fn().mockResolvedValue([]) },
        },
        {
          provide: LoginRateLimiter,
          useValue: {
            consumePhone: vi.fn().mockResolvedValue({
              allowed: true,
              retryAfterSeconds: 0,
            }),
          },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (runtimeDataSource?.isInitialized) await runtimeDataSource.destroy();
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  async function createUser(): Promise<User> {
    return usersRepository.save(
      usersRepository.create({
        phone: `+99890${randomInt(1_000_000, 10_000_000)}`,
        email: null,
        fullName: 'Session integration user',
        passwordHash: await bcrypt.hash(TEST_PASSWORD, 4),
        passwordSetupTokenHash: null,
        passwordSetupExpiresAt: null,
        isActive: true,
      }),
    );
  }

  async function login(user: User, userAgent = 'Integration Test Browser'): Promise<LoginResult> {
    const response = await request(app.getHttpServer())
      .post('/auth/login')
      .set('User-Agent', userAgent)
      .send({ phone: user.phone, password: TEST_PASSWORD })
      .expect(200);
    const payload = JSON.parse(
      Buffer.from(response.body.access_token.split('.')[1], 'base64url').toString('utf8'),
    ) as { sid: string; sub: string; exp: number };

    return { access_token: response.body.access_token as string, ...payload };
  }

  function authenticated(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  async function waitForRuntimeLockWait(
    queryPrefix: string,
    minimumCount = 1,
  ): Promise<void> {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const rows = (await dataSource.query(
        `SELECT count(*)::integer AS waiting
         FROM pg_stat_activity
         WHERE usename = 'session_test_runtime'
           AND wait_event_type = 'Lock'
           AND query LIKE $1`,
        [`${queryPrefix}%`],
      )) as Array<{ waiting: number }>;
      if ((rows[0]?.waiting ?? 0) >= minimumCount) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('Timed out waiting for the expected PostgreSQL row lock');
  }

  it('fails closed when the test DB host, port, or database is outside the allowlist', () => {
    expect(() =>
      assertSessionTestDatabaseTarget({
        type: 'postgres',
        host: 'localhost',
        port: SESSION_TEST_DATABASE_TARGET.port,
        database: SESSION_TEST_DATABASE_TARGET.database,
      }),
    ).toThrow(/outside the session test database allowlist/);
    expect(() =>
      assertSessionTestDatabaseTarget({
        type: 'postgres',
        host: SESSION_TEST_DATABASE_TARGET.host,
        port: 5432,
        database: SESSION_TEST_DATABASE_TARGET.database,
      }),
    ).toThrow(/outside the session test database allowlist/);
    expect(() =>
      assertSessionTestDatabaseTarget({
        type: 'postgres',
        host: SESSION_TEST_DATABASE_TARGET.host,
        port: SESSION_TEST_DATABASE_TARGET.port,
        database: 'production',
      }),
    ).toThrow(/outside the session test database allowlist/);
    expect(() =>
      assertSafeSessionTestDataSourceOptions({
        ...SESSION_TEST_DATABASE_TARGET,
        url: 'postgres://not-a-real-host/other',
      } as never),
    ).toThrow(/alternative connection parameters are forbidden/);
    expect(() =>
      assertSafeSessionTestDataSourceOptions({
        ...SESSION_TEST_DATABASE_TARGET,
        extra: { connectionString: 'postgres://not-a-real-host/other' },
      } as never),
    ).toThrow(/alternative connection parameters are forbidden/);
  });

  it('runs the application through a non-owner role with audit INSERT-only rights', async () => {
    const result = await runtimeDataSource.query(`
      SELECT
        has_table_privilege(current_user, 'public.auth_session_events', 'INSERT') AS can_insert,
        has_table_privilege(current_user, 'public.auth_session_events', 'SELECT') AS can_select,
        has_table_privilege(current_user, 'public.auth_session_events', 'UPDATE') AS can_update,
        has_table_privilege(current_user, 'public.auth_session_events', 'DELETE') AS can_delete,
        has_table_privilege(current_user, 'public.auth_session_events', 'TRUNCATE') AS can_truncate,
        has_table_privilege(current_user, 'public.auth_session_events', 'TRIGGER') AS can_trigger,
        has_table_privilege(current_user, 'public.auth_session_events', 'REFERENCES') AS can_reference
    `) as Array<Record<string, boolean>>;

    expect(result[0]).toEqual({
      can_insert: true,
      can_select: false,
      can_update: false,
      can_delete: false,
      can_truncate: false,
      can_trigger: false,
      can_reference: false,
    });
    await expect(
      runtimeDataSource.query('UPDATE auth_session_events SET reason = NULL'),
    ).rejects.toThrow(/permission denied/);
    await expect(
      runtimeDataSource.query('DELETE FROM auth_session_events'),
    ).rejects.toThrow(/permission denied/);
    await expect(runtimeDataSource.query('TRUNCATE auth_session_events')).rejects.toThrow(
      /permission denied/,
    );
  });

  it('creates a PostgreSQL session and successful login audit row tied to the JWT sid and expiry', async () => {
    const user = await createUser();
    const result = await login(user, 'Mozilla/5.0 (X11; Linux x86_64) Chrome/123.0');
    const session = await dataSource.query(
      'SELECT * FROM auth_sessions WHERE id = $1::uuid',
      [result.sid],
    ) as Array<Record<string, unknown>>;
    const events = await dataSource.query(
      `SELECT event_type, outcome, actor_user_id, target_user_id, session_id
       FROM auth_session_events WHERE session_id = $1::uuid`,
      [result.sid],
    ) as Array<Record<string, unknown>>;

    expect(result.sub).toBe(user.id);
    expect(session).toHaveLength(1);
    expect(session[0]?.user_id).toBe(user.id);
    expect(session[0]?.expires_at).toEqual(new Date(result.exp * 1000));
    expect(String(session[0]?.device_name)).not.toContain('Mozilla/5.0');
    expect(events).toEqual([
      expect.objectContaining({
        event_type: AuthSessionEventType.LOGIN,
        outcome: 'succeeded',
        actor_user_id: user.id,
        target_user_id: user.id,
        session_id: result.sid,
      }),
    ]);
  });

  it('lists only owned active sessions and marks the current sid', async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const current = await login(owner);
    await login(owner, 'Second Device');
    const foreign = await login(stranger, 'Other User Device');

    const response = await request(app.getHttpServer())
      .get('/auth/sessions')
      .set(authenticated(current.access_token))
      .expect(200);

    expect(response.body).toHaveLength(2);
    expect(response.body.map((session: { id: string }) => session.id)).not.toContain(foreign.sid);
    expect(response.body.filter((session: { is_current: boolean }) => session.is_current))
      .toHaveLength(1);
    expect(response.body.find((session: { id: string }) => session.id === current.sid))
      .toEqual(expect.objectContaining({ is_current: true }));
    expect(JSON.stringify(response.body)).not.toMatch(/access_token|password|user-agent|ip/i);
  });

  it('current logout revokes only the current device and rejects its old JWT', async () => {
    const user = await createUser();
    const current = await login(user);
    const other = await login(user, 'Other Device');

    await request(app.getHttpServer())
      .post('/auth/logout')
      .set(authenticated(current.access_token))
      .expect(204);
    await request(app.getHttpServer())
      .get('/auth/sessions')
      .set(authenticated(current.access_token))
      .expect(401);
    await request(app.getHttpServer())
      .get('/auth/sessions')
      .set(authenticated(other.access_token))
      .expect(200);

    const event = await dataSource.query(
      `SELECT event_type, outcome FROM auth_session_events WHERE session_id = $1::uuid`,
      [current.sid],
    ) as Array<Record<string, unknown>>;
    expect(event).toContainEqual({ event_type: 'logout', outcome: 'succeeded' });
  });

  it('revokes a selected owned session while leaving other devices active', async () => {
    const user = await createUser();
    const current = await login(user);
    const selected = await login(user, 'Selected Device');

    await request(app.getHttpServer())
      .delete(`/auth/sessions/${selected.sid}`)
      .set(authenticated(current.access_token))
      .expect(204);
    await request(app.getHttpServer())
      .get('/auth/sessions')
      .set(authenticated(selected.access_token))
      .expect(401);
    await request(app.getHttpServer())
      .get('/auth/sessions')
      .set(authenticated(current.access_token))
      .expect(200);
  });

  it('returns the same 204 for foreign and missing session IDs without changing the foreign session', async () => {
    const owner = await createUser();
    const foreign = await createUser();
    const ownerLogin = await login(owner);
    const foreignLogin = await login(foreign);
    const absentId = randomUUID();

    const foreignResponse = await request(app.getHttpServer())
      .delete(`/auth/sessions/${foreignLogin.sid}`)
      .set(authenticated(ownerLogin.access_token))
      .expect(204);
    const missingResponse = await request(app.getHttpServer())
      .delete(`/auth/sessions/${absentId}`)
      .set(authenticated(ownerLogin.access_token))
      .expect(204);

    expect(foreignResponse.status).toBe(missingResponse.status);
    const foreignRow = await dataSource.query(
      'SELECT revoked_at FROM auth_sessions WHERE id = $1::uuid',
      [foreignLogin.sid],
    ) as Array<{ revoked_at: Date | null }>;
    expect(foreignRow[0]?.revoked_at).toBeNull();
  });

  it('logout-all records the exact affected count and invalidates all sessions', async () => {
    const user = await createUser();
    const first = await login(user);
    await login(user, 'Second Device');
    await login(user, 'Third Device');

    await request(app.getHttpServer())
      .delete('/auth/sessions')
      .set(authenticated(first.access_token))
      .expect(204);

    const sessions = await dataSource.query(
      'SELECT revoked_at FROM auth_sessions WHERE user_id = $1::uuid',
      [user.id],
    ) as Array<{ revoked_at: Date | null }>;
    const audit = await dataSource.query(
      `SELECT affected_session_count FROM auth_session_events
       WHERE target_user_id = $1::uuid AND event_type = 'logout_all'`,
      [user.id],
    ) as Array<{ affected_session_count: number }>;

    expect(sessions.every((session) => session.revoked_at !== null)).toBe(true);
    expect(audit).toHaveLength(1);
    expect(audit[0]?.affected_session_count).toBe(3);
  });

  it('rejects expired sessions even while the JWT itself remains unexpired', async () => {
    const user = await createUser();
    const session = await login(user);
    await dataSource.query(
      `UPDATE auth_sessions SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second'
       WHERE id = $1::uuid`,
      [session.sid],
    );

    await request(app.getHttpServer())
      .get('/auth/sessions')
      .set(authenticated(session.access_token))
      .expect(401);
  });

  it('rejects a valid session after its user becomes inactive', async () => {
    const user = await createUser();
    const session = await login(user);
    await dataSource.query(
      'UPDATE users SET "isActive" = FALSE WHERE id = $1::uuid',
      [user.id],
    );

    await request(app.getHttpServer())
      .get('/auth/sessions')
      .set(authenticated(session.access_token))
      .expect(401);
  });

  it('rejects audit reasons outside the static allowlist', async () => {
    await expect(
      dataSource.query(
        `INSERT INTO auth_session_events
           (event_type, actor_user_id, target_user_id, outcome, reason)
         VALUES ('login', $1::uuid, $1::uuid, 'succeeded', 'untrusted free text')`,
        [randomUUID()],
      ),
    ).rejects.toThrow(/CHK_auth_session_events_reason/);
  });

  it('rolls back a session update when audit insertion fails', async () => {
    const user = await createUser();
    const session = await login(user);
    await dataSource.query(`
      CREATE FUNCTION reject_test_session_audit() RETURNS trigger AS $$
      BEGIN
        IF NEW.event_type = 'session_revoked' THEN
          RAISE EXCEPTION 'test audit failure';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `);
    await dataSource.query(`
      CREATE TRIGGER reject_test_session_audit
      BEFORE INSERT ON auth_session_events
      FOR EACH ROW EXECUTE FUNCTION reject_test_session_audit()
    `);

    try {
      await request(app.getHttpServer())
        .delete(`/auth/sessions/${session.sid}`)
        .set(authenticated(session.access_token))
        .expect(500);
    } finally {
      await dataSource.query('DROP TRIGGER reject_test_session_audit ON auth_session_events');
      await dataSource.query('DROP FUNCTION reject_test_session_audit()');
    }

    const row = await dataSource.query(
      'SELECT revoked_at FROM auth_sessions WHERE id = $1::uuid',
      [session.sid],
    ) as Array<{ revoked_at: Date | null }>;
    expect(row[0]?.revoked_at).toBeNull();
    const audit = await dataSource.query(
      `SELECT id FROM auth_session_events WHERE session_id = $1::uuid
       AND event_type = 'session_revoked'`,
      [session.sid],
    ) as Array<{ id: string }>;
    expect(audit).toHaveLength(0);
  });

  it('blocks UPDATE, DELETE, and TRUNCATE against the append-only audit table', async () => {
    const user = await createUser();
    const session = await login(user);
    const eventId = (
      await dataSource.query(
        'SELECT id FROM auth_session_events WHERE session_id = $1::uuid',
        [session.sid],
      )
    )[0].id as string;

    await expect(
      dataSource.query(
        `UPDATE auth_session_events SET reason = 'tampered' WHERE id = $1::uuid`,
        [eventId],
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      dataSource.query('DELETE FROM auth_session_events WHERE id = $1::uuid', [eventId]),
    ).rejects.toThrow(/append-only/);
    await expect(dataSource.query('TRUNCATE auth_session_events')).rejects.toThrow(
      /append-only/,
    );

    const count = await dataSource.query(
      'SELECT count(*)::int AS count FROM auth_session_events WHERE id = $1::uuid',
      [eventId],
    ) as Array<{ count: number }>;
    expect(count[0]?.count).toBe(1);
  });

  it('writes one revoke audit event under parallel duplicate revokes', async () => {
    const user = await createUser();
    const current = await login(user);
    const selected = await login(user, 'Parallel Revoke Device');

    const responses = await Promise.all([
      request(app.getHttpServer())
        .delete(`/auth/sessions/${selected.sid}`)
        .set(authenticated(current.access_token)),
      request(app.getHttpServer())
        .delete(`/auth/sessions/${selected.sid}`)
        .set(authenticated(current.access_token)),
    ]);

    expect(responses.map((response) => response.status)).toEqual([204, 204]);
    const events = await dataSource.query(
      `SELECT id FROM auth_session_events
       WHERE session_id = $1::uuid AND event_type = 'session_revoked'`,
      [selected.sid],
    ) as Array<{ id: string }>;
    expect(events).toHaveLength(1);
  });

  it('serializes login before a queued logout-all and records the exact affected count', async () => {
    const user = await createUser();
    const existing = await login(user);
    const blocker = dataSource.createQueryRunner();
    await blocker.connect();
    await blocker.startTransaction();

    try {
      await blocker.query('SELECT id FROM users WHERE id = $1::uuid FOR UPDATE', [user.id]);
      const newLoginPromise = request(app.getHttpServer())
        .post('/auth/login')
        .send({ phone: user.phone, password: TEST_PASSWORD })
        .then((response) => response);
      await waitForRuntimeLockWait('SELECT "id" FROM "users"');

      const logoutPromise = request(app.getHttpServer())
        .delete('/auth/sessions')
        .set(authenticated(existing.access_token))
        .then((response) => response);
      await waitForRuntimeLockWait('SELECT "id" FROM "users"', 2);

      await blocker.commitTransaction();
      const [newLoginResponse, logoutResponse] = await Promise.all([
        newLoginPromise,
        logoutPromise,
      ]);
      expect(newLoginResponse.status).toBe(200);
      expect(logoutResponse.status).toBe(204);

      const newPayload = JSON.parse(
        Buffer.from(newLoginResponse.body.access_token.split('.')[1], 'base64url').toString('utf8'),
      ) as { sid: string };
      const rows = (await dataSource.query(
        `SELECT id, revoked_at FROM auth_sessions
         WHERE user_id = $1::uuid AND id = ANY($2::uuid[])`,
        [user.id, [existing.sid, newPayload.sid]],
      )) as Array<{ id: string; revoked_at: Date | null }>;
      const audit = (await dataSource.query(
        `SELECT affected_session_count FROM auth_session_events
         WHERE target_user_id = $1::uuid AND event_type = 'logout_all'
         ORDER BY occurred_at DESC LIMIT 1`,
        [user.id],
      )) as Array<{ affected_session_count: number }>;

      expect(rows).toHaveLength(2);
      expect(rows.every((row) => row.revoked_at !== null)).toBe(true);
      expect(audit[0]?.affected_session_count).toBe(2);
    } finally {
      if (blocker.isTransactionActive) await blocker.rollbackTransaction();
      await blocker.release();
    }
  });

  it('uses current wall time after waiting for the user row lock', async () => {
    const user = await createUser();
    const session = await login(user);
    const blocker = dataSource.createQueryRunner();
    await blocker.connect();
    await blocker.startTransaction();

    try {
      await blocker.query(
        'SELECT id FROM users WHERE id = $1::uuid FOR UPDATE',
        [user.id],
      );
      await dataSource.query(
        `UPDATE auth_sessions
         SET expires_at = clock_timestamp() + INTERVAL '2 seconds'
         WHERE id = $1::uuid`,
        [session.sid],
      );

      const logoutPromise = Promise.resolve(
        request(app.getHttpServer())
          .post('/auth/logout')
          .set(authenticated(session.access_token))
          .expect(204),
      );
      await waitForRuntimeLockWait('SELECT "id" FROM "users"');
      await new Promise((resolve) => setTimeout(resolve, 2_200));
      await blocker.commitTransaction();
      await logoutPromise;
    } finally {
      if (blocker.isTransactionActive) await blocker.rollbackTransaction();
      await blocker.release();
    }

    const rows = (await dataSource.query(
      'SELECT revoked_at FROM auth_sessions WHERE id = $1::uuid',
      [session.sid],
    )) as Array<{ revoked_at: Date | null }>;
    const events = (await dataSource.query(
      `SELECT affected_session_count FROM auth_session_events
       WHERE session_id = $1::uuid AND event_type = 'logout'`,
      [session.sid],
    )) as Array<{ affected_session_count: number }>;
    expect(rows[0]?.revoked_at).toBeNull();
    expect(events).toHaveLength(1);
    expect(events[0]?.affected_session_count).toBe(0);
  }, 10_000);

  it('rechecks expiry after waiting for the session row lock', async () => {
    const user = await createUser();
    const session = await login(user);
    await dataSource.query(
      `UPDATE auth_sessions
       SET expires_at = clock_timestamp() + INTERVAL '2 seconds'
       WHERE id = $1::uuid`,
      [session.sid],
    );

    const blocker = dataSource.createQueryRunner();
    await blocker.connect();
    await blocker.startTransaction();
    try {
      await blocker.query(
        'SELECT id FROM auth_sessions WHERE id = $1::uuid FOR UPDATE',
        [session.sid],
      );
      const revokePromise = Promise.resolve(
        request(app.getHttpServer())
          .delete(`/auth/sessions/${session.sid}`)
          .set(authenticated(session.access_token))
          .expect(204),
      );
      await waitForRuntimeLockWait('SELECT "id" FROM "auth_sessions"');
      await new Promise((resolve) => setTimeout(resolve, 2_200));
      await blocker.commitTransaction();
      await revokePromise;
    } finally {
      if (blocker.isTransactionActive) await blocker.rollbackTransaction();
      await blocker.release();
    }

    const rows = (await dataSource.query(
      'SELECT revoked_at FROM auth_sessions WHERE id = $1::uuid',
      [session.sid],
    )) as Array<{ revoked_at: Date | null }>;
    const events = (await dataSource.query(
      `SELECT id FROM auth_session_events
       WHERE session_id = $1::uuid AND event_type = 'session_revoked'`,
      [session.sid],
    )) as Array<{ id: string }>;
    expect(rows[0]?.revoked_at).toBeNull();
    expect(events).toHaveLength(0);
  }, 10_000);

  it('throttles last_seen writes until five minutes have elapsed', async () => {
    const user = await createUser();
    const session = await login(user);
    const setLastSeen = async (interval: string) =>
      dataSource.query(
        `UPDATE auth_sessions SET last_seen_at = CURRENT_TIMESTAMP - $2::interval
         WHERE id = $1::uuid`,
        [session.sid, interval],
      );
    const readLastSeen = async () => {
      const rows = (await dataSource.query(
        'SELECT last_seen_at FROM auth_sessions WHERE id = $1::uuid',
        [session.sid],
      )) as Array<{ last_seen_at: Date }>;
      return rows[0]!.last_seen_at;
    };

    await setLastSeen('4 minutes 59 seconds');
    const beforeThreshold = await readLastSeen();
    await request(app.getHttpServer())
      .get('/auth/sessions')
      .set(authenticated(session.access_token))
      .expect(200);
    expect(await readLastSeen()).toEqual(beforeThreshold);

    await setLastSeen('5 minutes 1 second');
    const afterThreshold = await readLastSeen();
    await request(app.getHttpServer())
      .get('/auth/sessions')
      .set(authenticated(session.access_token))
      .expect(200);
    expect((await readLastSeen()).getTime()).toBeGreaterThan(afterThreshold.getTime());
  });
});
