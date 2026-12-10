import type { MigrationInterface, QueryRunner } from 'typeorm';

type PermissionState = {
  role_id: string;
  permission_id: string;
  permission_created: boolean;
  link_created: boolean;
};

export class CreateWarehousesAndInventory1796240000000 implements MigrationInterface {
  name = 'CreateWarehousesAndInventory1796240000000';
  private readonly stateTable = '_migration_1796240000000_inventory_permissions';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "product_variants"
      ADD COLUMN "inventory_source" varchar(16) NOT NULL DEFAULT 'legacy',
      ADD CONSTRAINT "CHK_product_variants_inventory_source"
        CHECK ("inventory_source" IN ('legacy', 'warehouse'))`);

    await queryRunner.query(`CREATE TABLE "warehouses" (
      "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "seller_id" uuid NOT NULL,
      "name" varchar(120) NOT NULL,
      "address" varchar(500) NOT NULL,
      "latitude" numeric(9,6) NOT NULL,
      "longitude" numeric(9,6) NOT NULL,
      "is_active" boolean NOT NULL DEFAULT true,
      "priority" integer NOT NULL DEFAULT 100,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "PK_warehouses_id" PRIMARY KEY ("id"),
      CONSTRAINT "FK_warehouses_seller" FOREIGN KEY ("seller_id") REFERENCES "seller_profiles"("id") ON DELETE RESTRICT,
      CONSTRAINT "CHK_warehouses_name_not_blank" CHECK (length(trim("name")) > 0),
      CONSTRAINT "CHK_warehouses_address_not_blank" CHECK (length(trim("address")) > 0),
      CONSTRAINT "CHK_warehouses_latitude" CHECK ("latitude" BETWEEN -90 AND 90),
      CONSTRAINT "CHK_warehouses_longitude" CHECK ("longitude" BETWEEN -180 AND 180),
      CONSTRAINT "CHK_warehouses_priority_nonnegative" CHECK ("priority" >= 0)
    )`);
    await queryRunner.query('CREATE INDEX "IDX_warehouses_seller_active_priority" ON "warehouses" ("seller_id", "is_active", "priority")');

    await queryRunner.query(`CREATE TABLE "warehouse_inventories" (
      "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "warehouse_id" uuid NOT NULL,
      "variant_id" uuid NOT NULL,
      "on_hand_quantity" integer NOT NULL DEFAULT 0,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "PK_warehouse_inventories_id" PRIMARY KEY ("id"),
      CONSTRAINT "FK_warehouse_inventories_warehouse" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT,
      CONSTRAINT "FK_warehouse_inventories_variant" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT,
      CONSTRAINT "UQ_warehouse_inventories_warehouse_variant" UNIQUE ("warehouse_id", "variant_id"),
      CONSTRAINT "CHK_warehouse_inventories_quantity_nonnegative" CHECK ("on_hand_quantity" >= 0)
    )`);
    await queryRunner.query('CREATE INDEX "IDX_warehouse_inventories_variant" ON "warehouse_inventories" ("variant_id")');

    await queryRunner.query(`CREATE TABLE "inventory_movements" (
      "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "warehouse_id" uuid NOT NULL,
      "variant_id" uuid NOT NULL,
      "movement_type" varchar(32) NOT NULL,
      "quantity_delta" integer NOT NULL,
      "quantity_before" integer NOT NULL,
      "quantity_after" integer NOT NULL,
      "reason" varchar(300),
      "actor_user_id" uuid,
      "source_reference" varchar(160),
      "idempotency_key" varchar(160),
      "transfer_id" uuid,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "PK_inventory_movements_id" PRIMARY KEY ("id"),
      CONSTRAINT "FK_inventory_movements_warehouse" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT,
      CONSTRAINT "FK_inventory_movements_variant" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT,
      CONSTRAINT "FK_inventory_movements_actor" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT,
      CONSTRAINT "CHK_inventory_movements_type" CHECK ("movement_type" IN ('opening_balance','receipt','sale_decrement','cancellation_restore','manual_adjustment_in','manual_adjustment_out','transfer_out','transfer_in','return_restock')),
      CONSTRAINT "CHK_inventory_movements_balance_equation" CHECK ("quantity_before" + "quantity_delta" = "quantity_after"),
      CONSTRAINT "CHK_inventory_movements_balances_nonnegative" CHECK ("quantity_before" >= 0 AND "quantity_after" >= 0),
      CONSTRAINT "CHK_inventory_movements_opening_zero_only" CHECK ("movement_type" = 'opening_balance' OR "quantity_delta" <> 0),
      CONSTRAINT "UQ_inventory_movements_idempotency_key" UNIQUE ("idempotency_key")
    )`);
    await queryRunner.query('CREATE INDEX "IDX_inventory_movements_warehouse_created" ON "inventory_movements" ("warehouse_id", "created_at")');
    await queryRunner.query('CREATE INDEX "IDX_inventory_movements_variant_created" ON "inventory_movements" ("variant_id", "created_at")');
    await queryRunner.query(`CREATE FUNCTION "reject_inventory_movement_mutation"() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'inventory_movements is append-only'; END;
      $$ LANGUAGE plpgsql`);
    await queryRunner.query(`CREATE TRIGGER "TRG_inventory_movements_no_update_delete"
      BEFORE UPDATE OR DELETE ON "inventory_movements" FOR EACH ROW
      EXECUTE FUNCTION "reject_inventory_movement_mutation"()`);
    await queryRunner.query(`CREATE TRIGGER "TRG_inventory_movements_no_truncate"
      BEFORE TRUNCATE ON "inventory_movements" FOR EACH STATEMENT
      EXECUTE FUNCTION "reject_inventory_movement_mutation"()`);

    const adminRows = await queryRunner.query('SELECT "id" FROM "roles" WHERE "key" = $1', ['admin']) as Array<{ id: string }>;
    const adminRoleId = adminRows[0]?.id;
    if (!adminRoleId) throw new Error('Cannot add inventory permissions: admin role does not exist');
    await queryRunner.query(`CREATE TABLE "${this.stateTable}" (
      "permission_key" varchar(100) PRIMARY KEY,
      "role_id" uuid NOT NULL,
      "permission_id" uuid NOT NULL,
      "permission_created" boolean NOT NULL,
      "link_created" boolean NOT NULL
    )`);
    for (const [key, description] of [
      ['warehouses.admin.manage', 'View and change warehouse status and priority'],
      ['inventory.admin.read', 'View inventory and movement history across sellers'],
    ]) {
      const inserted = await queryRunner.query(
        'INSERT INTO "permissions" ("key", "description") VALUES ($1, $2) ON CONFLICT ("key") DO NOTHING RETURNING "id"',
        [key, description],
      ) as Array<{ id: string }>;
      const permissionCreated = inserted.length > 0;
      const permissionRows = permissionCreated ? inserted : await queryRunner.query(
        'SELECT "id" FROM "permissions" WHERE "key" = $1', [key],
      ) as Array<{ id: string }>;
      const permissionId = permissionRows[0]?.id;
      if (!permissionId) throw new Error(`Cannot resolve inventory permission ${key}`);
      const link = await queryRunner.query(
        'INSERT INTO "role_permissions" ("role_id", "permission_id") VALUES ($1, $2) ON CONFLICT ("role_id", "permission_id") DO NOTHING RETURNING "role_id"',
        [adminRoleId, permissionId],
      ) as Array<{ role_id: string }>;
      await queryRunner.query(
        `INSERT INTO "${this.stateTable}" ("permission_key","role_id","permission_id","permission_created","link_created") VALUES ($1,$2,$3,$4,$5)`,
        [key, adminRoleId, permissionId, permissionCreated, link.length > 0],
      );
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const counts = await queryRunner.query(`SELECT
      (SELECT count(*) FROM "inventory_movements")::int AS movements,
      (SELECT count(*) FROM "warehouse_inventories")::int AS inventories,
      (SELECT count(*) FROM "warehouses")::int AS warehouses,
      (SELECT count(*) FROM "product_variants" WHERE "inventory_source" = 'warehouse')::int AS cutovers`) as Array<Record<string, number>>;
    if (counts[0]?.movements || counts[0]?.inventories || counts[0]?.warehouses || counts[0]?.cutovers) {
      throw new Error('Cannot roll back warehouse inventory schema while warehouse data or cut-over variants exist');
    }
    const state = await queryRunner.query(
      `SELECT "role_id","permission_id","permission_created","link_created" FROM "${this.stateTable}"`,
    ) as PermissionState[];
    for (const row of state) {
      await queryRunner.query(
        'DELETE FROM "role_permissions" WHERE "role_id"=$1 AND "permission_id"=$2 AND $3::boolean',
        [row.role_id, row.permission_id, row.link_created],
      );
      await queryRunner.query(
        `DELETE FROM "permissions" permission WHERE permission."id"=$1 AND $2::boolean
         AND NOT EXISTS (SELECT 1 FROM "role_permissions" link WHERE link."permission_id"=permission."id")`,
        [row.permission_id, row.permission_created],
      );
    }
    await queryRunner.query(`DROP TABLE "${this.stateTable}"`);
    await queryRunner.query('DROP TRIGGER "TRG_inventory_movements_no_truncate" ON "inventory_movements"');
    await queryRunner.query('DROP TRIGGER "TRG_inventory_movements_no_update_delete" ON "inventory_movements"');
    await queryRunner.query('DROP FUNCTION "reject_inventory_movement_mutation"()');
    await queryRunner.query('DROP TABLE "inventory_movements"');
    await queryRunner.query('DROP TABLE "warehouse_inventories"');
    await queryRunner.query('DROP TABLE "warehouses"');
    await queryRunner.query('ALTER TABLE "product_variants" DROP CONSTRAINT "CHK_product_variants_inventory_source", DROP COLUMN "inventory_source"');
  }
}
