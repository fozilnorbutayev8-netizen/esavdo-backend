import type { MigrationInterface, QueryRunner } from 'typeorm';

const MIGRATION_MARKER = 'esavdo:checkout-m1:1796250000000';
const TARGETS = [
  { table: 'product_variants', columns: ['id', 'product_id'], constraint: 'UQ_product_variants_id_product_id' },
  { table: 'products', columns: ['id', 'seller_id'], constraint: 'UQ_products_id_seller_id' },
  { table: 'warehouses', columns: ['id', 'seller_id'], constraint: 'UQ_warehouses_id_seller_id' },
] as const;

export class AddCheckoutScopedTargets1796250000000 implements MigrationInterface {
  name = 'AddCheckoutScopedTargets1796250000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await this.withDdlLimits(queryRunner, async () => {
      for (const target of TARGETS) {
        const sizes = await queryRunner.query(
          'SELECT pg_total_relation_size($1::regclass)::text AS bytes', [target.table],
        ) as Array<{ bytes: string }>;
        queryRunner.connection.logger.log('info', `M1 ${target.table} total bytes: ${sizes[0].bytes}`);
      }

      await this.lockTargets(queryRunner);
      const missing: typeof TARGETS[number][] = [];
      for (const target of TARGETS) {
        if (await this.hasUniqueTarget(queryRunner, target.table, target.columns)) continue;
        const columns = target.columns.map((column) => `"${column}"`).join(', ');
        const duplicates = await queryRunner.query(
          `SELECT 1 FROM "${target.table}" GROUP BY ${columns} HAVING count(*) > 1 LIMIT 1`,
        ) as unknown[];
        if (duplicates.length) throw new Error(`M1 duplicate target in ${target.table} (${columns})`);
        missing.push(target);
      }

      for (const target of missing) {
        const columns = target.columns.map((column) => `"${column}"`).join(', ');
        await queryRunner.query(
          `ALTER TABLE "${target.table}" ADD CONSTRAINT "${target.constraint}" UNIQUE (${columns})`,
        );
        await queryRunner.query(
          `COMMENT ON CONSTRAINT "${target.constraint}" ON "${target.table}" IS '${MIGRATION_MARKER}'`,
        );
      }
    });
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await this.withDdlLimits(queryRunner, async () => {
      await this.lockTargets(queryRunner);
      for (const target of [...TARGETS].reverse()) {
        const rows = await queryRunner.query(
          `SELECT obj_description(oid, 'pg_constraint') AS marker
           FROM pg_constraint WHERE conrelid = $1::regclass AND conname = $2 AND contype = 'u'`,
          [target.table, target.constraint],
        ) as Array<{ marker: string | null }>;
        if (rows[0]?.marker !== MIGRATION_MARKER) continue;
        // PostgreSQL refuses the drop if a later migration still references it.
        await queryRunner.query(
          `ALTER TABLE "${target.table}" DROP CONSTRAINT "${target.constraint}"`,
        );
      }
    });
  }

  private async hasUniqueTarget(
    queryRunner: QueryRunner, table: string, columns: readonly string[],
  ): Promise<boolean> {
    const rows = await queryRunner.query(
      `SELECT EXISTS (
         SELECT 1 FROM pg_index i
         WHERE i.indrelid = $1::regclass AND i.indisunique AND i.indisvalid
           AND i.indisready AND i.indimmediate AND i.indpred IS NULL
           AND i.indexprs IS NULL AND i.indnkeyatts = cardinality($2::text[])
           AND ARRAY(
             SELECT a.attname::text
             FROM unnest(i.indkey::smallint[]) WITH ORDINALITY AS k(attnum, ord)
             JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
             WHERE k.ord <= i.indnkeyatts ORDER BY a.attname
           ) = ARRAY(SELECT col FROM unnest($2::text[]) AS cols(col) ORDER BY col)
       ) AS present`,
      [table, [...columns]],
    ) as Array<{ present: boolean }>;
    return rows[0].present;
  }

  private async lockTargets(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'LOCK TABLE "warehouses", "products", "product_variants" IN ACCESS EXCLUSIVE MODE',
    );
  }

  private async withDdlLimits(queryRunner: QueryRunner, action: () => Promise<void>): Promise<void> {
    if (!queryRunner.isTransactionActive) throw new Error('M1 requires a migration transaction');
    const [previous] = await queryRunner.query(
      "SELECT current_setting('lock_timeout') AS lock_timeout, current_setting('statement_timeout') AS statement_timeout",
    ) as Array<{ lock_timeout: string; statement_timeout: string }>;
    await queryRunner.query(
      "SELECT set_config('lock_timeout', $1, true), set_config('statement_timeout', $2, true)",
      ['5s', '60s'],
    );
    await action();
    // The project runs all migrations in one transaction. Restore its settings
    // before the next migration; on failure the transaction rolls back.
    await queryRunner.query(
      "SELECT set_config('lock_timeout', $1, true), set_config('statement_timeout', $2, true)",
      [previous.lock_timeout, previous.statement_timeout],
    );
  }
}
