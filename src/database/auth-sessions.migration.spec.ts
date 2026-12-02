import type { QueryRunner } from 'typeorm';
import { CreateAuthSessionsAndEvents1796200000000 } from './migrations/1796200000000-CreateAuthSessionsAndEvents.js';

describe('CreateAuthSessionsAndEvents migration', () => {
  it('creates session and audit tables with constraints, indexes, and append-only protection', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    await new CreateAuthSessionsAndEvents1796200000000().up({ query } as unknown as QueryRunner);
    const sql = query.mock.calls.map(([statement]) => String(statement)).join('\n');

    expect(sql).toContain('CREATE TABLE "auth_sessions"');
    expect(sql).toContain('"id" uuid NOT NULL DEFAULT uuid_generate_v4()');
    expect(sql).toContain('"device_name" character varying(120) NOT NULL');
    expect(sql).toContain('"created_at" TIMESTAMPTZ NOT NULL DEFAULT now()');
    expect(sql).toContain('"last_seen_at" TIMESTAMPTZ NOT NULL');
    expect(sql).toContain('"expires_at" TIMESTAMPTZ NOT NULL');
    expect(sql).toContain('"revoked_at" TIMESTAMPTZ');
    expect(sql).toContain('REFERENCES "users"("id") ON DELETE CASCADE');
    expect(sql).toContain('CREATE INDEX "IDX_auth_sessions_user_expires"');
    expect(sql).toContain('CREATE INDEX "IDX_auth_sessions_expires"');

    expect(sql).toContain('CREATE TABLE "auth_session_events"');
    expect(sql).toContain("'login', 'logout', 'session_revoked', 'logout_all'");
    expect(sql).toContain('"actor_user_id" uuid NOT NULL');
    expect(sql).toContain('"target_user_id" uuid NOT NULL');
    expect(sql).toContain('"session_id" uuid');
    expect(sql).toContain('"outcome" = \'succeeded\'');
    expect(sql).not.toContain('FOREIGN KEY ("actor_user_id")');
    expect(sql).not.toContain('FOREIGN KEY ("target_user_id")');
    expect(sql).not.toContain('FOREIGN KEY ("session_id")');
    expect(sql).toContain('auth_session_events is append-only');
    expect(sql).toContain('BEFORE UPDATE OR DELETE ON "auth_session_events"');
    expect(sql).toContain('BEFORE TRUNCATE ON "auth_session_events"');
  });

  it('drops only objects created by the migration in dependency order', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    await new CreateAuthSessionsAndEvents1796200000000().down({ query } as unknown as QueryRunner);

    expect(query.mock.calls.map(([statement]) => String(statement))).toEqual([
      'DROP TRIGGER "TRG_auth_session_events_no_truncate" ON "auth_session_events"',
      'DROP TRIGGER "TRG_auth_session_events_no_update_delete" ON "auth_session_events"',
      'DROP FUNCTION prevent_auth_session_event_mutation()',
      'DROP TABLE "auth_session_events"',
      'DROP TABLE "auth_sessions"',
    ]);
  });
});
