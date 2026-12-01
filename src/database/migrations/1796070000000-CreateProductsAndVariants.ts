import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateProductsAndVariants1796070000000 implements MigrationInterface {
  name = 'CreateProductsAndVariants1796070000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "products" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "seller_id" uuid NOT NULL,
        "category_id" uuid NOT NULL,
        "name" character varying(200) NOT NULL,
        "description" text,
        "status" character varying(24) NOT NULL DEFAULT 'draft',
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_products_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_products_seller" FOREIGN KEY ("seller_id")
          REFERENCES "seller_profiles"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_products_category" FOREIGN KEY ("category_id")
          REFERENCES "categories"("id") ON DELETE RESTRICT,
        CONSTRAINT "CHK_products_name_not_blank" CHECK (length(trim("name")) > 0),
        CONSTRAINT "CHK_products_status" CHECK ("status" IN ('draft', 'pending_review', 'approved', 'rejected', 'archived', 'suspended'))
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_products_seller_status" ON "products" ("seller_id", "status")`);
    await queryRunner.query(`CREATE INDEX "IDX_products_category_status" ON "products" ("category_id", "status")`);

    await queryRunner.query(`
      CREATE TABLE "product_variants" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "product_id" uuid NOT NULL,
        "name" character varying(150) NOT NULL,
        "sku" character varying(40) NOT NULL,
        "price_uzs" integer NOT NULL,
        "stock" integer NOT NULL DEFAULT 0,
        "seller_warehouse_code" character varying(100),
        "manufacturer_barcode" character varying(100),
        "is_default" boolean NOT NULL DEFAULT false,
        "is_archived" boolean NOT NULL DEFAULT false,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_product_variants_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_product_variants_product" FOREIGN KEY ("product_id")
          REFERENCES "products"("id") ON DELETE RESTRICT,
        CONSTRAINT "UQ_product_variants_sku" UNIQUE ("sku"),
        CONSTRAINT "CHK_product_variants_name_not_blank" CHECK (length(trim("name")) > 0),
        CONSTRAINT "CHK_product_variants_price_nonnegative" CHECK ("price_uzs" >= 0),
        CONSTRAINT "CHK_product_variants_stock_nonnegative" CHECK ("stock" >= 0)
      )
    `);
    await queryRunner.query(`CREATE UNIQUE INDEX "UQ_product_variants_one_default" ON "product_variants" ("product_id") WHERE "is_default" = true`);
    await queryRunner.query(`CREATE INDEX "IDX_product_variants_product_active" ON "product_variants" ("product_id", "is_archived")`);
    await queryRunner.query(`
      CREATE FUNCTION prevent_product_variant_identity_mutation() RETURNS trigger AS $$
      BEGIN
        IF TG_OP = 'DELETE' THEN
          RAISE EXCEPTION 'Product variants cannot be hard deleted';
        END IF;
        IF NEW."sku" IS DISTINCT FROM OLD."sku" THEN
          RAISE EXCEPTION 'Product variant SKU is immutable';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER "TRG_product_variants_identity_immutable"
      BEFORE UPDATE OR DELETE ON "product_variants"
      FOR EACH ROW EXECUTE FUNCTION prevent_product_variant_identity_mutation()
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TRIGGER "TRG_product_variants_identity_immutable" ON "product_variants"');
    await queryRunner.query('DROP FUNCTION prevent_product_variant_identity_mutation()');
    await queryRunner.query('DROP TABLE "product_variants"');
    await queryRunner.query('DROP TABLE "products"');
  }
}
