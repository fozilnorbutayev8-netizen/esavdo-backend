import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateProductImages1796220000000 implements MigrationInterface {
  name = 'CreateProductImages1796220000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "product_images" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "product_id" uuid NOT NULL,
        "object_key" varchar(1024) NOT NULL,
        "content_type" varchar(32) NOT NULL,
        "size_bytes" integer NOT NULL,
        "checksum_sha256" varchar(44) NOT NULL,
        "alt_text" varchar(500),
        "sort_order" smallint NOT NULL DEFAULT 0,
        "is_primary" boolean NOT NULL DEFAULT false,
        "status" varchar(16) NOT NULL DEFAULT 'pending',
        "upload_expires_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_product_images_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_product_images_product" FOREIGN KEY ("product_id")
          REFERENCES "products"("id") ON DELETE RESTRICT,
        CONSTRAINT "CHK_product_images_content_type" CHECK ("content_type" IN ('image/jpeg', 'image/png', 'image/webp')),
        CONSTRAINT "CHK_product_images_size" CHECK ("size_bytes" > 0 AND "size_bytes" <= 10485760),
        CONSTRAINT "CHK_product_images_sort_order" CHECK ("sort_order" >= 0 AND "sort_order" <= 9),
        CONSTRAINT "CHK_product_images_status" CHECK ("status" IN ('pending', 'ready', 'deleting')),
        CONSTRAINT "CHK_product_images_alt_text" CHECK ("alt_text" IS NULL OR length("alt_text") <= 500),
        CONSTRAINT "CHK_product_images_checksum_sha256" CHECK ("checksum_sha256" ~ '^[A-Za-z0-9+/]{43}=$'),
        CONSTRAINT "CHK_product_images_primary_ready" CHECK (NOT "is_primary" OR "status" = 'ready'),
        CONSTRAINT "CHK_product_images_upload_expiry" CHECK (("status" = 'pending' AND "upload_expires_at" IS NOT NULL) OR ("status" <> 'pending' AND "upload_expires_at" IS NULL))
      )
    `);
    await queryRunner.query('CREATE INDEX "IDX_product_images_product_sort" ON "product_images" ("product_id", "sort_order")');
    await queryRunner.query('CREATE UNIQUE INDEX "UQ_product_images_object_key" ON "product_images" ("object_key")');
    await queryRunner.query('CREATE UNIQUE INDEX "UQ_product_images_product_checksum" ON "product_images" ("product_id", "checksum_sha256")');
    await queryRunner.query('CREATE UNIQUE INDEX "UQ_product_images_primary" ON "product_images" ("product_id") WHERE "is_primary" = true');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "product_images"');
  }
}
