import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ConstrainAuthSessionEventReasons1796210000000
  implements MigrationInterface
{
  name = 'ConstrainAuthSessionEventReasons1796210000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "auth_session_events"
      ADD CONSTRAINT "CHK_auth_session_events_reason"
      CHECK (
        "reason" IS NULL OR
        "reason" IN ('user_logout', 'user_requested', 'user_logout_all')
      ) NOT VALID
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "auth_session_events" DROP CONSTRAINT "CHK_auth_session_events_reason"',
    );
  }
}
