import { MigrationInterface, QueryRunner } from 'typeorm';

export class ArchiveProductAttributeValues1796120000000 implements MigrationInterface {
  name = 'ArchiveProductAttributeValues1796120000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "product_attribute_values" ADD "is_archived" boolean NOT NULL DEFAULT false');
    await queryRunner.query('DROP TRIGGER "TRG_product_attribute_values_validate_type" ON "product_attribute_values"');
    await queryRunner.query(`CREATE TRIGGER "TRG_product_attribute_values_validate_type"
      BEFORE INSERT OR UPDATE OF "attribute_definition_id", "text_value", "number_value", "boolean_value", "option_id"
      ON "product_attribute_values" FOR EACH ROW EXECUTE FUNCTION validate_product_attribute_value_type()`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TRIGGER "TRG_product_attribute_values_validate_type" ON "product_attribute_values"');
    await queryRunner.query(`CREATE TRIGGER "TRG_product_attribute_values_validate_type"
      BEFORE INSERT OR UPDATE ON "product_attribute_values"
      FOR EACH ROW EXECUTE FUNCTION validate_product_attribute_value_type()`);
    await queryRunner.query('ALTER TABLE "product_attribute_values" DROP COLUMN "is_archived"');
  }
}
