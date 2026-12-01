import type { QueryRunner } from 'typeorm';
import { AddRolesAndPermissions1795894739297 } from './migrations/1795894739297-AddRolesAndPermissions.js';
import { CreateSellerProfiles1796012769000 } from './migrations/1796012769000-CreateSellerProfiles.js';

describe('AddRolesAndPermissions migration', () => {
  it('adds role and permission tables and backfills existing accounts without changing users', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    const migration = new AddRolesAndPermissions1795894739297();

    await migration.up({ query } as unknown as QueryRunner);

    const sql = query.mock.calls.map(([statement]) => String(statement)).join('\n');
    expect(sql).toContain('CREATE TABLE "roles"');
    expect(sql).toContain('CREATE TABLE "permissions"');
    expect(sql).toContain('CREATE TABLE "user_roles"');
    expect(sql).toContain('CREATE TABLE "role_permissions"');
    expect(sql).toContain("('service_provider', 'Service provider')");
    expect(sql).toContain("('users.roles.manage', 'Assign and remove user roles')");
    expect(sql).toContain("WHERE role.\"key\" = 'buyer'");
    expect(sql).not.toContain('DROP TABLE "users"');
    expect(sql).not.toContain('ALTER TABLE "users"');
  });

  it('rolls back only the new role tables', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    const migration = new AddRolesAndPermissions1795894739297();

    await migration.down({ query } as unknown as QueryRunner);

    expect(query.mock.calls.map(([statement]) => String(statement))).toEqual([
      'DROP TABLE "role_permissions"',
      'DROP TABLE "user_roles"',
      'DROP TABLE "permissions"',
      'DROP TABLE "roles"',
    ]);
  });
});

describe('CreateSellerProfiles migration', () => {
  it('creates only the seller profile table with ownership and integrity constraints', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    const migration = new CreateSellerProfiles1796012769000();

    await migration.up({ query } as unknown as QueryRunner);

    const sql = query.mock.calls.map(([statement]) => String(statement)).join('\n');
    expect(sql).toContain('CREATE TABLE "seller_profiles"');
    expect(sql).toContain('"user_id" uuid NOT NULL');
    expect(sql).toContain('CONSTRAINT "UQ_seller_profiles_user_id" UNIQUE ("user_id")');
    expect(sql).toContain('REFERENCES "users"("id") ON DELETE RESTRICT');
    expect(sql).toContain('"reviewed_by_user_id" uuid');
    expect(sql).toContain('"blocked_by_user_id" uuid');
    expect(sql).toContain('CONSTRAINT "FK_seller_profiles_reviewer"');
    expect(sql).toContain('CONSTRAINT "FK_seller_profiles_blocker"');
    expect(sql).toContain("DEFAULT 'pending'");
    expect(sql).toContain("DEFAULT 'active'");
    expect(sql).toContain('"product_limit_unlimited" boolean NOT NULL DEFAULT false');
    expect(sql).toContain('"variant_limit_unlimited" boolean NOT NULL DEFAULT false');
    expect(sql).toContain("CHECK (" + '"approval_status" IN (\'pending\', \'approved\', \'rejected\'))');
    expect(sql).toContain('CHECK ("seller_status" IN (\'active\', \'blocked\'))');
    expect(sql).toContain('CHECK ("product_limit" >= 0)');
    expect(sql).toContain('CHECK ("variant_limit" >= 0)');
    expect(sql).toContain('CREATE INDEX "IDX_seller_profiles_approval_status"');
    expect(sql).toContain('CREATE INDEX "IDX_seller_profiles_seller_status"');
    expect(sql).not.toContain('INSERT INTO');
    expect(sql).not.toContain('UPDATE "users"');
    expect(sql).not.toContain('ALTER TABLE "users"');
  });

  it('rolls back only the new seller profile table', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    const migration = new CreateSellerProfiles1796012769000();

    await migration.down({ query } as unknown as QueryRunner);

    expect(query.mock.calls.map(([statement]) => String(statement))).toEqual([
      'DROP TABLE "seller_profiles"',
    ]);
  });
});
