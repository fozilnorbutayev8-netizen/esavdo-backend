import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateAttributesAndTranslations1796050000000
  implements MigrationInterface
{
  name = 'CreateAttributesAndTranslations1796050000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "attribute_definitions" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "key" character varying(100) NOT NULL,
        "type" character varying(16) NOT NULL,
        "number_format" character varying(16),
        "unit" character varying(32),
        "is_variant" boolean NOT NULL DEFAULT false,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_attribute_definitions_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_attribute_definitions_key" UNIQUE ("key"),
        CONSTRAINT "CHK_attribute_definitions_key_format"
          CHECK (length(trim("key")) > 0),
        CONSTRAINT "CHK_attribute_definitions_type"
          CHECK ("type" IN ('text', 'number', 'select', 'boolean')),
        CONSTRAINT "CHK_attribute_definitions_number_format"
          CHECK ("number_format" IS NULL OR "number_format" IN ('integer', 'decimal')),
        CONSTRAINT "CHK_attribute_definitions_variant_select"
          CHECK (NOT "is_variant" OR "type" = 'select')
      )
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_attribute_definitions_type"
      ON "attribute_definitions" ("type")
    `);

    await queryRunner.query(`
      CREATE TABLE "attribute_translations" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "attribute_definition_id" uuid NOT NULL,
        "locale" character varying(7) NOT NULL,
        "name" text NOT NULL,
        "description" text,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_attribute_translations_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_attribute_translations_definition"
          FOREIGN KEY ("attribute_definition_id")
          REFERENCES "attribute_definitions"("id") ON DELETE CASCADE,
        CONSTRAINT "UQ_attribute_translations_definition_locale"
          UNIQUE ("attribute_definition_id", "locale"),
        CONSTRAINT "CHK_attribute_translations_locale"
          CHECK ("locale" IN ('uz-Latn', 'uz-Cyrl', 'ru', 'en')),
        CONSTRAINT "CHK_attribute_translations_name_not_blank"
          CHECK (length(trim("name")) > 0)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "attribute_options" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "attribute_definition_id" uuid NOT NULL,
        "code" character varying(100) NOT NULL,
        "sort_order" integer NOT NULL DEFAULT 0,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_attribute_options_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_attribute_options_definition"
          FOREIGN KEY ("attribute_definition_id")
          REFERENCES "attribute_definitions"("id") ON DELETE RESTRICT,
        CONSTRAINT "UQ_attribute_options_definition_code"
          UNIQUE ("attribute_definition_id", "code"),
        CONSTRAINT "CHK_attribute_options_code_not_blank"
          CHECK (length(trim("code")) > 0),
        CONSTRAINT "CHK_attribute_options_sort_order"
          CHECK ("sort_order" >= 0)
      )
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_attribute_options_definition_sort"
      ON "attribute_options" ("attribute_definition_id", "sort_order")
    `);

    await queryRunner.query(`
      CREATE TABLE "attribute_option_translations" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "attribute_option_id" uuid NOT NULL,
        "locale" character varying(7) NOT NULL,
        "label" text NOT NULL,
        "description" text,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_attribute_option_translations_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_attribute_option_translations_option"
          FOREIGN KEY ("attribute_option_id")
          REFERENCES "attribute_options"("id") ON DELETE CASCADE,
        CONSTRAINT "UQ_attribute_option_translations_option_locale"
          UNIQUE ("attribute_option_id", "locale"),
        CONSTRAINT "CHK_attribute_option_translations_locale"
          CHECK ("locale" IN ('uz-Latn', 'uz-Cyrl', 'ru', 'en')),
        CONSTRAINT "CHK_attribute_option_translations_label_not_blank"
          CHECK (length(trim("label")) > 0)
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "attribute_option_translations"`);
    await queryRunner.query(`DROP TABLE "attribute_options"`);
    await queryRunner.query(`DROP TABLE "attribute_translations"`);
    await queryRunner.query(`DROP TABLE "attribute_definitions"`);
  }
}
