import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateAuthSessionsAndEvents1796200000000
  implements MigrationInterface
{
  name = 'CreateAuthSessionsAndEvents1796200000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "auth_sessions" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "user_id" uuid NOT NULL,
        "device_name" character varying(120) NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "last_seen_at" TIMESTAMPTZ NOT NULL,
        "expires_at" TIMESTAMPTZ NOT NULL,
        "revoked_at" TIMESTAMPTZ,
        CONSTRAINT "PK_auth_sessions_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_auth_sessions_user" FOREIGN KEY ("user_id")
          REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_auth_sessions_user_expires" ON "auth_sessions" ("user_id", "expires_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_auth_sessions_expires" ON "auth_sessions" ("expires_at")`,
    );

    await queryRunner.query(`
      CREATE TABLE "auth_session_events" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "event_type" character varying(32) NOT NULL,
        "occurred_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "actor_user_id" uuid NOT NULL,
        "target_user_id" uuid NOT NULL,
        "session_id" uuid,
        "affected_session_count" integer,
        "outcome" character varying(16) NOT NULL DEFAULT 'succeeded',
        "reason" character varying(255),
        CONSTRAINT "PK_auth_session_events_id" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_auth_session_events_event_type"
          CHECK ("event_type" IN ('login', 'logout', 'session_revoked', 'logout_all')),
        CONSTRAINT "CHK_auth_session_events_outcome"
          CHECK ("outcome" = 'succeeded'),
        CONSTRAINT "CHK_auth_session_events_affected_count"
          CHECK ("affected_session_count" IS NULL OR "affected_session_count" >= 0)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_auth_session_events_target_occurred" ON "auth_session_events" ("target_user_id", "occurred_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_auth_session_events_session_occurred" ON "auth_session_events" ("session_id", "occurred_at")`,
    );

    await queryRunner.query(`
      CREATE FUNCTION prevent_auth_session_event_mutation() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'auth_session_events is append-only';
      END;
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER "TRG_auth_session_events_no_update_delete"
      BEFORE UPDATE OR DELETE ON "auth_session_events"
      FOR EACH ROW EXECUTE FUNCTION prevent_auth_session_event_mutation()
    `);
    await queryRunner.query(`
      CREATE TRIGGER "TRG_auth_session_events_no_truncate"
      BEFORE TRUNCATE ON "auth_session_events"
      FOR EACH STATEMENT EXECUTE FUNCTION prevent_auth_session_event_mutation()
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DROP TRIGGER "TRG_auth_session_events_no_truncate" ON "auth_session_events"',
    );
    await queryRunner.query(
      'DROP TRIGGER "TRG_auth_session_events_no_update_delete" ON "auth_session_events"',
    );
    await queryRunner.query(
      'DROP FUNCTION prevent_auth_session_event_mutation()',
    );
    await queryRunner.query('DROP TABLE "auth_session_events"');
    await queryRunner.query('DROP TABLE "auth_sessions"');
  }
}
