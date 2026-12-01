import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPasswordSetupToken1795789822572
  implements MigrationInterface
{
  name = 'AddPasswordSetupToken1795789822572';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "users"
      ADD COLUMN "passwordSetupTokenHash" character varying(64)
    `);

    await queryRunner.query(`
      ALTER TABLE "users"
      ADD COLUMN "passwordSetupExpiresAt" TIMESTAMP
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX "IDX_users_password_setup_token_hash"
      ON "users" ("passwordSetupTokenHash")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX "public"."IDX_users_password_setup_token_hash"
    `);

    await queryRunner.query(`
      ALTER TABLE "users"
      DROP COLUMN "passwordSetupExpiresAt"
    `);

    await queryRunner.query(`
      ALTER TABLE "users"
      DROP COLUMN "passwordSetupTokenHash"
    `);
  }
}