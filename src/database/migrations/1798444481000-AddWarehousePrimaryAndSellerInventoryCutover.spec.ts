import type { QueryRunner } from 'typeorm';
import { AddWarehousePrimaryAndSellerInventoryCutover1798444481000 } from './1798444481000-AddWarehousePrimaryAndSellerInventoryCutover.js';

describe('AddWarehousePrimaryAndSellerInventoryCutover1798444481000 migration', () => {
  it('adds default-false columns and one active primary Warehouse per seller', async () => {
    const query = vi.fn().mockResolvedValue([]);
    await new AddWarehousePrimaryAndSellerInventoryCutover1798444481000().up({ query } as unknown as QueryRunner);

    const sql = query.mock.calls.map(([statement]) => statement).join('\n');
    expect(sql).toContain('ADD COLUMN "inventory_cutover_completed" boolean NOT NULL DEFAULT false');
    expect(sql).toContain('ADD COLUMN "is_primary" boolean NOT NULL DEFAULT false');
    expect(sql).toContain('CREATE UNIQUE INDEX "UQ_warehouses_active_primary_per_seller"');
    expect(sql).toContain('ON "warehouses" ("seller_id")');
    expect(sql).toContain('WHERE "is_active"=true AND "is_primary"=true');
  });

  it.each([
    [{ completed_cutovers: 1, primary_warehouses: 0 }],
    [{ completed_cutovers: 0, primary_warehouses: 1 }],
  ])('refuses rollback when cutover or primary state exists (%o)', async (state) => {
    const query = vi.fn().mockResolvedValue([state]);
    await expect(
      new AddWarehousePrimaryAndSellerInventoryCutover1798444481000().down({ query } as unknown as QueryRunner),
    ).rejects.toThrow(/Cannot roll back warehouse primary\/cutover columns/);
    expect(query).toHaveBeenCalledOnce();
  });

  it('removes only the additive index and columns when no primary/cutover state exists', async () => {
    const query = vi.fn().mockResolvedValue([{ completed_cutovers: 0, primary_warehouses: 0 }]);
    await new AddWarehousePrimaryAndSellerInventoryCutover1798444481000().down({ query } as unknown as QueryRunner);
    expect(query.mock.calls.map(([statement]) => statement)).toEqual([
      expect.stringContaining('SELECT'),
      'DROP INDEX "UQ_warehouses_active_primary_per_seller"',
      'ALTER TABLE "warehouses" DROP COLUMN "is_primary"',
      'ALTER TABLE "seller_profiles" DROP COLUMN "inventory_cutover_completed"',
    ]);
  });
});
