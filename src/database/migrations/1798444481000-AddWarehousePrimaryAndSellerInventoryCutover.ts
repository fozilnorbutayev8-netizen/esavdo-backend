import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddWarehousePrimaryAndSellerInventoryCutover1798444481000 implements MigrationInterface {
  name = 'AddWarehousePrimaryAndSellerInventoryCutover1798444481000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "seller_profiles"
      ADD COLUMN "inventory_cutover_completed" boolean NOT NULL DEFAULT false`);
    await queryRunner.query(`ALTER TABLE "warehouses"
      ADD COLUMN "is_primary" boolean NOT NULL DEFAULT false`);
    await queryRunner.query(`CREATE UNIQUE INDEX "UQ_warehouses_active_primary_per_seller"
      ON "warehouses" ("seller_id")
      WHERE "is_active"=true AND "is_primary"=true`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const rows = await queryRunner.query(`SELECT
      (SELECT count(*) FROM "seller_profiles" WHERE "inventory_cutover_completed"=true)::int AS "completed_cutovers",
      (SELECT count(*) FROM "warehouses" WHERE "is_primary"=true)::int AS "primary_warehouses"`) as Array<{
        completed_cutovers: number;
        primary_warehouses: number;
      }>;
    if (Number(rows[0]?.completed_cutovers ?? 0) > 0 || Number(rows[0]?.primary_warehouses ?? 0) > 0) {
      throw new Error(
        'Cannot roll back warehouse primary/cutover columns while primary Warehouse or completed cutover data exists',
      );
    }

    await queryRunner.query('DROP INDEX "UQ_warehouses_active_primary_per_seller"');
    await queryRunner.query('ALTER TABLE "warehouses" DROP COLUMN "is_primary"');
    await queryRunner.query('ALTER TABLE "seller_profiles" DROP COLUMN "inventory_cutover_completed"');
  }
}
