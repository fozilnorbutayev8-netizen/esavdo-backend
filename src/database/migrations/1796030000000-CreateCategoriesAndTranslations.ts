import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCategoriesAndTranslations1796030000000
  implements MigrationInterface
{
  name = 'CreateCategoriesAndTranslations1796030000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "categories" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "parent_id" uuid,
        "sort_order" integer NOT NULL DEFAULT 0,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_categories_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_categories_parent" FOREIGN KEY ("parent_id")
          REFERENCES "categories"("id") ON DELETE RESTRICT
      )
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_categories_parent_id"
      ON "categories" ("parent_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_categories_active_sort_order"
      ON "categories" ("is_active", "sort_order")
    `);

    await queryRunner.query(`
      CREATE TABLE "category_translations" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "category_id" uuid NOT NULL,
        "locale" character varying(7) NOT NULL,
        "name" text NOT NULL,
        "description" text,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_category_translations_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_category_translations_category" FOREIGN KEY ("category_id")
          REFERENCES "categories"("id") ON DELETE CASCADE,
        CONSTRAINT "UQ_category_translations_category_locale"
          UNIQUE ("category_id", "locale"),
        CONSTRAINT "CHK_category_translations_locale"
          CHECK ("locale" IN ('uz-Latn', 'uz-Cyrl', 'ru', 'en')),
        CONSTRAINT "CHK_category_translations_name_not_blank"
          CHECK (length(trim("name")) > 0)
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "category_translations"`);
    await queryRunner.query(`DROP TABLE "categories"`);
  }
}
