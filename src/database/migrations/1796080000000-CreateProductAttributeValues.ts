import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateProductAttributeValues1796080000000 implements MigrationInterface {
  name = 'CreateProductAttributeValues1796080000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "product_attribute_values" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "product_id" uuid NOT NULL,
        "attribute_definition_id" uuid NOT NULL,
        "text_value" text,
        "number_value" numeric,
        "boolean_value" boolean,
        "option_id" uuid,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_product_attribute_values_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_product_attribute_values_product" FOREIGN KEY ("product_id")
          REFERENCES "products"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_product_attribute_values_definition" FOREIGN KEY ("attribute_definition_id")
          REFERENCES "attribute_definitions"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_product_attribute_values_option" FOREIGN KEY ("option_id")
          REFERENCES "attribute_options"("id") ON DELETE RESTRICT,
        CONSTRAINT "UQ_product_attribute_values_product_definition" UNIQUE ("product_id", "attribute_definition_id"),
        CONSTRAINT "CHK_product_attribute_values_one_value" CHECK (
          (("text_value" IS NOT NULL)::integer + ("number_value" IS NOT NULL)::integer +
           ("boolean_value" IS NOT NULL)::integer + ("option_id" IS NOT NULL)::integer) = 1
        )
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_product_attribute_values_definition" ON "product_attribute_values" ("attribute_definition_id")`);
    await queryRunner.query(`CREATE INDEX "IDX_product_attribute_values_option" ON "product_attribute_values" ("option_id")`);
    await queryRunner.query(`
      CREATE FUNCTION validate_product_attribute_value_type() RETURNS trigger AS $$
      DECLARE
        attribute_type character varying(16);
        attribute_number_format character varying(16);
        option_valid boolean;
      BEGIN
        SELECT "type", "number_format" INTO attribute_type, attribute_number_format FROM "attribute_definitions"
          WHERE "id" = NEW."attribute_definition_id" FOR SHARE;
        IF attribute_type IS NULL THEN RAISE EXCEPTION 'Attribute definition not found'; END IF;
        IF (attribute_type = 'text' AND NEW."text_value" IS NULL)
          OR (attribute_type = 'number' AND NEW."number_value" IS NULL)
          OR (attribute_type = 'boolean' AND NEW."boolean_value" IS NULL)
          OR (attribute_type = 'select' AND NEW."option_id" IS NULL)
          OR (attribute_type <> 'text' AND NEW."text_value" IS NOT NULL)
          OR (attribute_type <> 'number' AND NEW."number_value" IS NOT NULL)
          OR (attribute_type <> 'boolean' AND NEW."boolean_value" IS NOT NULL)
          OR (attribute_type <> 'select' AND NEW."option_id" IS NOT NULL) THEN
          RAISE EXCEPTION 'Product attribute value does not match attribute type';
        END IF;
        IF attribute_type = 'select' THEN
          SELECT EXISTS (SELECT 1 FROM "attribute_options"
            WHERE "id" = NEW."option_id"
              AND "attribute_definition_id" = NEW."attribute_definition_id"
              AND "is_active" = true) INTO option_valid;
          IF NOT option_valid THEN RAISE EXCEPTION 'Option must be active and belong to the attribute'; END IF;
        END IF;
        IF attribute_type = 'number' AND attribute_number_format = 'integer'
          AND NEW."number_value" <> trunc(NEW."number_value") THEN
          RAISE EXCEPTION 'Integer attribute value must be an integer';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER "TRG_product_attribute_values_validate_type"
      BEFORE INSERT OR UPDATE ON "product_attribute_values"
      FOR EACH ROW EXECUTE FUNCTION validate_product_attribute_value_type()
    `);
    await queryRunner.query(`
      CREATE FUNCTION prevent_attribute_type_change_when_used() RETURNS trigger AS $$
      BEGIN
        IF NEW."type" IS DISTINCT FROM OLD."type" AND EXISTS (
          SELECT 1 FROM "product_attribute_values" WHERE "attribute_definition_id" = OLD."id"
        ) THEN
          RAISE EXCEPTION 'Attribute type cannot change while product values exist';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER "TRG_attribute_definition_type_immutable_when_used"
      BEFORE UPDATE OF "type" ON "attribute_definitions"
      FOR EACH ROW EXECUTE FUNCTION prevent_attribute_type_change_when_used()
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TRIGGER "TRG_attribute_definition_type_immutable_when_used" ON "attribute_definitions"');
    await queryRunner.query('DROP FUNCTION prevent_attribute_type_change_when_used()');
    await queryRunner.query('DROP TRIGGER "TRG_product_attribute_values_validate_type" ON "product_attribute_values"');
    await queryRunner.query('DROP FUNCTION validate_product_attribute_value_type()');
    await queryRunner.query('DROP TABLE "product_attribute_values"');
  }
}
