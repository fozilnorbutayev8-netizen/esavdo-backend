import type { QueryRunner } from 'typeorm';
import { AddSellerApplicationsPermission1796020000000 } from './migrations/1796020000000-AddSellerApplicationsPermission.js';

const ADMIN_ROLE_ID = 'admin-role-id';
const PERMISSION_ID = 'permission-id';

type QueryResult = Array<Record<string, string | boolean>>;

function makeQueryRunner(results: Record<string, QueryResult> = {}) {
  const query = vi.fn(async (statement: string, _parameters?: unknown[]) => {
    const sql = statement.replace(/\s+/g, ' ').trim();
    if (sql.startsWith('SELECT "id" FROM "roles"')) {
      return results.adminRoles ?? [{ id: ADMIN_ROLE_ID }];
    }
    if (sql.startsWith('INSERT INTO "permissions"')) {
      return results.insertedPermission ?? [{ id: PERMISSION_ID }];
    }
    if (sql.startsWith('SELECT "id" FROM "permissions"')) {
      return results.existingPermission ?? [{ id: PERMISSION_ID }];
    }
    if (sql.startsWith('INSERT INTO "role_permissions"')) {
      return results.insertedAdminLink ?? [{ role_id: ADMIN_ROLE_ID }];
    }
    if (sql.startsWith('SELECT "admin_role_id"')) {
      return results.state ?? [];
    }
    return [];
  });

  return { query, asQueryRunner: { query } as unknown as QueryRunner };
}

describe('AddSellerApplicationsPermission migration', () => {
  it('throws before writing anything when the admin role is missing', async () => {
    const runner = makeQueryRunner({ adminRoles: [] });
    const migration = new AddSellerApplicationsPermission1796020000000();

    await expect(migration.up(runner.asQueryRunner)).rejects.toThrow(
      'admin role does not exist',
    );
    expect(runner.query).toHaveBeenCalledTimes(1);
  });

  it('tracks a pre-existing permission and removes only the admin link it creates', async () => {
    const runner = makeQueryRunner({
      insertedPermission: [],
      existingPermission: [{ id: PERMISSION_ID }],
      insertedAdminLink: [{ role_id: ADMIN_ROLE_ID }],
    });
    const migration = new AddSellerApplicationsPermission1796020000000();

    await migration.up(runner.asQueryRunner);
    const stateInsert = runner.query.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO "_migration_1796020000000_seller_application_permission_state"'),
    );
    expect(stateInsert?.[1]).toEqual([
      ADMIN_ROLE_ID,
      PERMISSION_ID,
      false,
      true,
    ]);

    runner.query.mockClear();
    runner.query.mockImplementation(async (statement: string) => {
      const sql = statement.replace(/\s+/g, ' ').trim();
      if (sql.startsWith('SELECT "admin_role_id"')) {
        return [{
          admin_role_id: ADMIN_ROLE_ID,
          permission_id: PERMISSION_ID,
          permission_created: false,
          admin_link_created: true,
        }];
      }
      return [];
    });
    await migration.down(runner.asQueryRunner);

    const roleDelete = runner.query.mock.calls.find(([sql]) =>
      String(sql).startsWith('DELETE FROM "role_permissions"'),
    );
    const permissionDelete = runner.query.mock.calls.find(([sql]) =>
      String(sql).startsWith('DELETE FROM "permissions"'),
    );
    expect(roleDelete?.[1]).toEqual([ADMIN_ROLE_ID, PERMISSION_ID, true]);
    expect(permissionDelete?.[1]).toEqual([PERMISSION_ID, false]);
  });

  it('does not remove an admin link that existed before the migration', async () => {
    const runner = makeQueryRunner({
      insertedPermission: [],
      existingPermission: [{ id: PERMISSION_ID }],
      insertedAdminLink: [],
    });
    const migration = new AddSellerApplicationsPermission1796020000000();

    await migration.up(runner.asQueryRunner);
    const stateInsert = runner.query.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO "_migration_1796020000000_seller_application_permission_state"'),
    );
    expect(stateInsert?.[1]).toEqual([
      ADMIN_ROLE_ID,
      PERMISSION_ID,
      false,
      false,
    ]);

    runner.query.mockClear();
    runner.query.mockImplementation(async (statement: string) => {
      if (statement.includes('SELECT "admin_role_id"')) {
        return [{
          admin_role_id: ADMIN_ROLE_ID,
          permission_id: PERMISSION_ID,
          permission_created: false,
          admin_link_created: false,
        }];
      }
      return [];
    });
    await migration.down(runner.asQueryRunner);

    const roleDelete = runner.query.mock.calls.find(([sql]) =>
      String(sql).startsWith('DELETE FROM "role_permissions"'),
    );
    expect(roleDelete?.[1]).toEqual([ADMIN_ROLE_ID, PERMISSION_ID, false]);
  });

  it('preserves a pre-existing permission assigned to another role', async () => {
    const runner = makeQueryRunner({
      state: [{
        admin_role_id: ADMIN_ROLE_ID,
        permission_id: PERMISSION_ID,
        permission_created: false,
        admin_link_created: true,
      }],
    });
    const migration = new AddSellerApplicationsPermission1796020000000();

    await migration.down(runner.asQueryRunner);

    const roleDelete = runner.query.mock.calls.find(([sql]) =>
      String(sql).startsWith('DELETE FROM "role_permissions"'),
    );
    const permissionDelete = runner.query.mock.calls.find(([sql]) =>
      String(sql).startsWith('DELETE FROM "permissions"'),
    );
    expect(roleDelete?.[1]).toEqual([ADMIN_ROLE_ID, PERMISSION_ID, true]);
    expect(String(roleDelete?.[0])).toContain('WHERE "role_id" = $1');
    expect(permissionDelete?.[1]).toEqual([PERMISSION_ID, false]);
    expect(String(permissionDelete?.[0])).toContain('NOT EXISTS');
  });

  it('rolls back only the permission and admin link created by this migration', async () => {
    const runner = makeQueryRunner();
    const migration = new AddSellerApplicationsPermission1796020000000();

    await migration.up(runner.asQueryRunner);
    const stateInsert = runner.query.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO "_migration_1796020000000_seller_application_permission_state"'),
    );
    expect(stateInsert?.[1]).toEqual([
      ADMIN_ROLE_ID,
      PERMISSION_ID,
      true,
      true,
    ]);

    runner.query.mockClear();
    runner.query.mockImplementation(async (statement: string) => {
      if (statement.includes('SELECT "admin_role_id"')) {
        return [{
          admin_role_id: ADMIN_ROLE_ID,
          permission_id: PERMISSION_ID,
          permission_created: true,
          admin_link_created: true,
        }];
      }
      return [];
    });
    await migration.down(runner.asQueryRunner);

    const roleDelete = runner.query.mock.calls.find(([sql]) =>
      String(sql).startsWith('DELETE FROM "role_permissions"'),
    );
    const permissionDelete = runner.query.mock.calls.find(([sql]) =>
      String(sql).startsWith('DELETE FROM "permissions"'),
    );
    expect(roleDelete?.[1]).toEqual([ADMIN_ROLE_ID, PERMISSION_ID, true]);
    expect(permissionDelete?.[1]).toEqual([PERMISSION_ID, true]);
    expect(String(permissionDelete?.[0])).toContain('NOT EXISTS');
    expect(runner.query.mock.calls.at(-1)?.[0]).toContain('DROP TABLE');
  });

  it('preserves a migration-created permission if another role uses it later', async () => {
    const runner = makeQueryRunner({
      state: [{
        admin_role_id: ADMIN_ROLE_ID,
        permission_id: PERMISSION_ID,
        permission_created: true,
        admin_link_created: true,
      }],
    });
    const migration = new AddSellerApplicationsPermission1796020000000();

    await migration.down(runner.asQueryRunner);

    const permissionDelete = runner.query.mock.calls.find(([sql]) =>
      String(sql).startsWith('DELETE FROM "permissions"'),
    );
    expect(permissionDelete?.[1]).toEqual([PERMISSION_ID, true]);
    expect(String(permissionDelete?.[0])).toContain('NOT EXISTS');
  });
});
