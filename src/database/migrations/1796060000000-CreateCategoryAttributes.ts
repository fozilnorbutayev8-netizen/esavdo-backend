import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCategoryAttributes1796060000000 implements MigrationInterface {
  name = 'CreateCategoryAttributes1796060000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "category_attributes" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "category_id" uuid NOT NULL,
        "attribute_definition_id" uuid NOT NULL,
        "is_required" boolean,
        "is_visible" boolean,
        "is_variant" boolean,
        "sort_order" integer,
        "usage" character varying(32),
        "is_hidden" boolean,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_category_attributes_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_category_attributes_category" FOREIGN KEY ("category_id")
          REFERENCES "categories"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_category_attributes_definition" FOREIGN KEY ("attribute_definition_id")
          REFERENCES "attribute_definitions"("id") ON DELETE CASCADE,
        CONSTRAINT "UQ_category_attributes_category_definition" UNIQUE ("category_id", "attribute_definition_id"),
        CONSTRAINT "CHK_category_attributes_sort_order" CHECK ("sort_order" IS NULL OR "sort_order" >= 0),
        CONSTRAINT "CHK_category_attributes_usage" CHECK ("usage" IS NULL OR length(trim("usage")) > 0)
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_category_attributes_definition" ON "category_attributes" ("attribute_definition_id")`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "category_attributes"');
  }
}
