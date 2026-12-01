import { MigrationInterface, QueryRunner } from 'typeorm';

interface MigrationState {
  role_id: string;
  permission_id: string;
  permission_created: boolean;
  link_created: boolean;
}

export class AddProductsModeratePermission1796100000000 implements MigrationInterface {
  name = 'AddProductsModeratePermission1796100000000';
  private readonly stateTable = '_migration_1796100000000_products_moderate_state';

  async up(queryRunner: QueryRunner): Promise<void> {
    const roles = await queryRunner.query('SELECT "id" FROM "roles" WHERE "key" = $1', ['admin']) as Array<{ id: string }>;
    const roleId = roles[0]?.id;
    if (!roleId) throw new Error('Cannot add products permission: admin role does not exist');
    await queryRunner.query(`CREATE TABLE "${this.stateTable}" (
      "singleton" boolean PRIMARY KEY DEFAULT true CHECK ("singleton" = true),
      "role_id" uuid NOT NULL, "permission_id" uuid NOT NULL,
      "permission_created" boolean NOT NULL, "link_created" boolean NOT NULL
    )`);
    const inserted = await queryRunner.query(
      'INSERT INTO "permissions" ("key", "description") VALUES ($1, $2) ON CONFLICT ("key") DO NOTHING RETURNING "id"',
      ['products.moderate', 'Moderate product submissions and revisions'],
    ) as Array<{ id: string }>;
    const permissionCreated = inserted.length > 0;
    const permissionRows = permissionCreated ? inserted : await queryRunner.query(
      'SELECT "id" FROM "permissions" WHERE "key" = $1', ['products.moderate'],
    ) as Array<{ id: string }>;
    const permissionId = permissionRows[0]?.id;
    if (!permissionId) throw new Error('Cannot resolve products moderation permission');
    const link = await queryRunner.query(
      'INSERT INTO "role_permissions" ("role_id", "permission_id") VALUES ($1,$2) ON CONFLICT ("role_id", "permission_id") DO NOTHING RETURNING "role_id"',
      [roleId, permissionId],
    ) as Array<{ role_id: string }>;
    await queryRunner.query(
      `INSERT INTO "${this.stateTable}" ("singleton","role_id","permission_id","permission_created","link_created") VALUES (true,$1,$2,$3,$4)`,
      [roleId, permissionId, permissionCreated, link.length > 0],
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const rows = await queryRunner.query(
      `SELECT "role_id", "permission_id", "permission_created", "link_created" FROM "${this.stateTable}" WHERE "singleton" = true`,
    ) as MigrationState[];
    const state = rows[0];
    if (!state) throw new Error('Cannot safely roll back products permission: state is missing');
    await queryRunner.query(
      'DELETE FROM "role_permissions" WHERE "role_id" = $1 AND "permission_id" = $2 AND $3::boolean',
      [state.role_id, state.permission_id, state.link_created],
    );
    await queryRunner.query(
      `DELETE FROM "permissions" permission WHERE permission."id" = $1 AND $2::boolean
       AND NOT EXISTS (SELECT 1 FROM "role_permissions" link WHERE link."permission_id" = permission."id")`,
      [state.permission_id, state.permission_created],
    );
    await queryRunner.query(`DROP TABLE "${this.stateTable}"`);
  }
}
