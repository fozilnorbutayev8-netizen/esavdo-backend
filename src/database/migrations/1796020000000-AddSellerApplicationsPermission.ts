import { MigrationInterface, QueryRunner } from 'typeorm';

interface MigrationState {
  admin_role_id: string;
  permission_id: string;
  permission_created: boolean;
  admin_link_created: boolean;
}

export class AddSellerApplicationsPermission1796020000000
  implements MigrationInterface
{
  name = 'AddSellerApplicationsPermission1796020000000';

  private readonly stateTable =
    '_migration_1796020000000_seller_application_permission_state';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const adminRoles = (await queryRunner.query(
      `SELECT "id" FROM "roles" WHERE "key" = $1`,
      ['admin'],
    )) as Array<{ id: string }>;
    const adminRoleId = adminRoles[0]?.id;
    if (!adminRoleId) {
      throw new Error(
        'Cannot add seller application permission: admin role does not exist',
      );
    }

    await queryRunner.query(`
      CREATE TABLE "${this.stateTable}" (
        "singleton" boolean NOT NULL DEFAULT true PRIMARY KEY
          CHECK ("singleton" = true),
        "admin_role_id" uuid NOT NULL,
        "permission_id" uuid NOT NULL,
        "permission_created" boolean NOT NULL,
        "admin_link_created" boolean NOT NULL
      )
    `);

    const insertedPermissions = (await queryRunner.query(
      `INSERT INTO "permissions" ("key", "description")
       VALUES ($1, $2)
       ON CONFLICT ("key") DO NOTHING
       RETURNING "id"`,
      ['sellers.applications.manage', 'Review seller profile applications'],
    )) as Array<{ id: string }>;
    const permissionCreated = insertedPermissions.length > 0;
    const permissionRows = permissionCreated
      ? insertedPermissions
      : ((await queryRunner.query(
          `SELECT "id" FROM "permissions" WHERE "key" = $1`,
          ['sellers.applications.manage'],
        )) as Array<{ id: string }>);
    const permissionId = permissionRows[0]?.id;
    if (!permissionId) {
      throw new Error(
        'Cannot add seller application permission: permission row could not be resolved',
      );
    }

    const insertedLinks = (await queryRunner.query(
      `INSERT INTO "role_permissions" ("role_id", "permission_id")
       VALUES ($1, $2)
       ON CONFLICT ("role_id", "permission_id") DO NOTHING
       RETURNING "role_id"`,
      [adminRoleId, permissionId],
    )) as Array<{ role_id: string }>;
    const adminLinkCreated = insertedLinks.length > 0;

    await queryRunner.query(
      `INSERT INTO "${this.stateTable}"
         ("singleton", "admin_role_id", "permission_id", "permission_created", "admin_link_created")
       VALUES (true, $1, $2, $3, $4)`,
      [adminRoleId, permissionId, permissionCreated, adminLinkCreated],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const states = (await queryRunner.query(
      `SELECT "admin_role_id", "permission_id", "permission_created", "admin_link_created"
       FROM "${this.stateTable}"
       WHERE "singleton" = true`,
    )) as MigrationState[];
    const state = states[0];
    if (!state) {
      throw new Error(
        'Cannot safely roll back seller application permission: migration state is missing',
      );
    }

    await queryRunner.query(
      `DELETE FROM "role_permissions"
       WHERE "role_id" = $1
         AND "permission_id" = $2
         AND $3::boolean`,
      [state.admin_role_id, state.permission_id, state.admin_link_created],
    );

    await queryRunner.query(
      `DELETE FROM "permissions" permission
       WHERE permission."id" = $1
         AND $2::boolean
         AND NOT EXISTS (
           SELECT 1 FROM "role_permissions" relation
           WHERE relation."permission_id" = permission."id"
         )`,
      [state.permission_id, state.permission_created],
    );

    await queryRunner.query(`DROP TABLE "${this.stateTable}"`);
  }
}
