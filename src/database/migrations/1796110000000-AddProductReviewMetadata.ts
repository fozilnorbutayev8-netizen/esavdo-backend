import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddProductReviewMetadata1796110000000 implements MigrationInterface {
  name = 'AddProductReviewMetadata1796110000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "products" ADD "rejection_reason" text');
    await queryRunner.query('ALTER TABLE "products" ADD "reviewed_by_user_id" uuid');
    await queryRunner.query('ALTER TABLE "products" ADD "reviewed_at" TIMESTAMP');
    await queryRunner.query(`ALTER TABLE "products" ADD CONSTRAINT "FK_products_reviewer"
      FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL`);
    await queryRunner.query(`ALTER TABLE "products" ADD CONSTRAINT "CHK_products_rejection_reason"
      CHECK ("status" <> 'rejected' OR ("rejection_reason" IS NOT NULL AND length(trim("rejection_reason")) > 0))`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "products" DROP CONSTRAINT "CHK_products_rejection_reason"');
    await queryRunner.query('ALTER TABLE "products" DROP CONSTRAINT "FK_products_reviewer"');
    await queryRunner.query('ALTER TABLE "products" DROP COLUMN "reviewed_at"');
    await queryRunner.query('ALTER TABLE "products" DROP COLUMN "reviewed_by_user_id"');
    await queryRunner.query('ALTER TABLE "products" DROP COLUMN "rejection_reason"');
  }
}
