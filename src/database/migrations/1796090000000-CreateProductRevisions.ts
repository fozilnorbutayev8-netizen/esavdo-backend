import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateProductRevisions1796090000000 implements MigrationInterface {
  name = 'CreateProductRevisions1796090000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "product_revisions" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "product_id" uuid NOT NULL,
        "created_by_user_id" uuid NOT NULL,
        "snapshot" jsonb NOT NULL,
        "status" character varying(24) NOT NULL DEFAULT 'pending_review',
        "rejection_reason" text,
        "reviewed_by_user_id" uuid,
        "reviewed_at" TIMESTAMP,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_product_revisions_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_product_revisions_product" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_product_revisions_creator" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_product_revisions_reviewer" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "CHK_product_revisions_status" CHECK ("status" IN ('pending_review', 'approved', 'rejected')),
        CONSTRAINT "CHK_product_revisions_rejection_reason" CHECK ("status" <> 'rejected' OR ("rejection_reason" IS NOT NULL AND length(trim("rejection_reason")) > 0))
      )
    `);
    await queryRunner.query(`CREATE UNIQUE INDEX "UQ_product_revisions_one_pending" ON "product_revisions" ("product_id") WHERE "status" = 'pending_review'`);
    await queryRunner.query(`CREATE INDEX "IDX_product_revisions_product_created" ON "product_revisions" ("product_id", "created_at")`);
    await queryRunner.query(`CREATE INDEX "IDX_product_revisions_status_created" ON "product_revisions" ("status", "created_at")`);
    await queryRunner.query(`
      CREATE FUNCTION protect_product_revision_history() RETURNS trigger AS $$
      BEGIN
        IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Product revisions cannot be hard deleted'; END IF;
        IF NEW."product_id" IS DISTINCT FROM OLD."product_id"
          OR NEW."created_by_user_id" IS DISTINCT FROM OLD."created_by_user_id"
          OR NEW."snapshot" IS DISTINCT FROM OLD."snapshot" THEN
          RAISE EXCEPTION 'Product revision snapshot is immutable';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`CREATE TRIGGER "TRG_product_revisions_immutable" BEFORE UPDATE OR DELETE ON "product_revisions" FOR EACH ROW EXECUTE FUNCTION protect_product_revision_history()`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TRIGGER "TRG_product_revisions_immutable" ON "product_revisions"');
    await queryRunner.query('DROP FUNCTION protect_product_revision_history()');
    await queryRunner.query('DROP TABLE "product_revisions"');
  }
}
