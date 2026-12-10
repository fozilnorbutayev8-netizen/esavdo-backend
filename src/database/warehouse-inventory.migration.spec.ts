import type { QueryRunner } from 'typeorm';
import { CreateWarehousesAndInventory1796240000000 } from './migrations/1796240000000-CreateWarehousesAndInventory.js';

describe('CreateWarehousesAndInventory1796240000000 migration', () => {
  it('creates warehouse inventory schema and admin permissions without backfilling legacy stock', async () => {
    let permissionNumber = 0;
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT "id" FROM "roles"')) return [{ id: 'admin-role' }];
      if (sql.includes('INSERT INTO "permissions"')) return [{ id: `permission-${++permissionNumber}` }];
      if (sql.includes('INSERT INTO "role_permissions"')) return [{ role_id: 'admin-role' }];
      return [];
    });
    await new CreateWarehousesAndInventory1796240000000().up({ query } as unknown as QueryRunner);
    const sql = query.mock.calls.flatMap(([statement, parameters]) => [statement, JSON.stringify(parameters ?? [])]).join('\n');
    expect(sql).toContain('ADD COLUMN "inventory_source" varchar(16) NOT NULL DEFAULT \'legacy\'');
    expect(sql).toContain('CREATE TABLE "warehouses"');
    expect(sql).toContain('CREATE TABLE "warehouse_inventories"');
    expect(sql).toContain('UNIQUE ("warehouse_id", "variant_id")');
    expect(sql).toContain('"on_hand_quantity" >= 0');
    expect(sql).toContain('CREATE TABLE "inventory_movements"');
    expect(sql).toContain('"quantity_before" + "quantity_delta" = "quantity_after"');
    expect(sql).toContain('BEFORE UPDATE OR DELETE ON "inventory_movements"');
    expect(sql).toContain('BEFORE TRUNCATE ON "inventory_movements"');
    expect(sql).toContain('warehouses.admin.manage');
    expect(sql).toContain('inventory.admin.read');
    expect(sql).not.toMatch(/\bUPDATE\s+"product_variants"/i);
    expect(sql).not.toMatch(/\bINSERT\s+INTO\s+"warehouse_inventories"/i);
  });

  it('refuses rollback once warehouse data or cut-over variants exist', async () => {
    const query = vi.fn().mockResolvedValue([{ movements: 1, inventories: 0, warehouses: 1, cutovers: 1 }]);
    await expect(new CreateWarehousesAndInventory1796240000000().down({ query } as unknown as QueryRunner))
      .rejects.toThrow(/Cannot roll back warehouse inventory schema/);
    expect(query).toHaveBeenCalledOnce();
  });

  it('drops only its own empty schema and restores ProductVariant to legacy mode', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT count(*)')) return [{ movements: 0, inventories: 0, warehouses: 0, cutovers: 0 }];
      return [];
    });
    await new CreateWarehousesAndInventory1796240000000().down({ query } as unknown as QueryRunner);
    const sql = query.mock.calls.map(([statement]) => statement).join('\n');
    expect(sql).toContain('DROP TABLE "inventory_movements"');
    expect(sql).toContain('DROP TABLE "warehouse_inventories"');
    expect(sql).toContain('DROP TABLE "warehouses"');
    expect(sql).toContain('DROP COLUMN "inventory_source"');
    expect(sql).not.toMatch(/DROP TABLE "(?:users|products|product_variants)"/);
  });
});
