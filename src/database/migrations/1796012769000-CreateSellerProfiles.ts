import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateSellerProfiles1796012769000 implements MigrationInterface {
  name = 'CreateSellerProfiles1796012769000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "seller_profiles" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "user_id" uuid NOT NULL,
        "business_name" character varying(200) NOT NULL,
        "business_description" text,
        "contact_phone" character varying(20),
        "contact_email" character varying(255),
        "approval_status" character varying(16) NOT NULL DEFAULT 'pending',
        "reviewed_at" TIMESTAMP,
        "reviewed_by_user_id" uuid,
        "rejection_reason" text,
        "seller_status" character varying(16) NOT NULL DEFAULT 'active',
        "blocked_at" TIMESTAMP,
        "blocked_by_user_id" uuid,
        "block_reason" text,
        "product_limit" integer NOT NULL DEFAULT 0,
        "product_limit_unlimited" boolean NOT NULL DEFAULT false,
        "variant_limit" integer NOT NULL DEFAULT 0,
        "variant_limit_unlimited" boolean NOT NULL DEFAULT false,
        "archived_at" TIMESTAMP,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_seller_profiles_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_seller_profiles_user_id" UNIQUE ("user_id"),
        CONSTRAINT "FK_seller_profiles_user" FOREIGN KEY ("user_id")
          REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_seller_profiles_reviewer" FOREIGN KEY ("reviewed_by_user_id")
          REFERENCES "users"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_seller_profiles_blocker" FOREIGN KEY ("blocked_by_user_id")
          REFERENCES "users"("id") ON DELETE SET NULL,
        CONSTRAINT "CHK_seller_profiles_approval_status"
          CHECK ("approval_status" IN ('pending', 'approved', 'rejected')),
        CONSTRAINT "CHK_seller_profiles_seller_status"
          CHECK ("seller_status" IN ('active', 'blocked')),
        CONSTRAINT "CHK_seller_profiles_product_limit_nonnegative"
          CHECK ("product_limit" >= 0),
        CONSTRAINT "CHK_seller_profiles_variant_limit_nonnegative"
          CHECK ("variant_limit" >= 0)
      )
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_seller_profiles_approval_status"
      ON "seller_profiles" ("approval_status", "created_at")
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_seller_profiles_seller_status"
      ON "seller_profiles" ("seller_status")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "seller_profiles"`);
  }
}
