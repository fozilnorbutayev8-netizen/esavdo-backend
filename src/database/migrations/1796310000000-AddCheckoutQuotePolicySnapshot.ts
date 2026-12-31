import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCheckoutQuotePolicySnapshot1796310000000 implements MigrationInterface {
  name = 'AddCheckoutQuotePolicySnapshot1796310000000';

  async up(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive) throw new Error('Quote policy migration requires a transaction');
    await runner.query("SELECT set_config('lock_timeout','5s',true)");
    await runner.query('ALTER TABLE checkout_quotes ADD COLUMN policy_snapshot jsonb');
  }

  async down(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive) throw new Error('Quote policy migration requires a transaction');
    await runner.query("SELECT set_config('lock_timeout','5s',true)");
    await runner.query('LOCK TABLE checkout_quotes IN ACCESS EXCLUSIVE MODE');
    const rows = await runner.query('SELECT 1 FROM checkout_quotes WHERE policy_snapshot IS NOT NULL LIMIT 1') as unknown[];
    if (rows.length) throw new Error('Cannot remove recorded quote policy evidence');
    await runner.query('ALTER TABLE checkout_quotes DROP COLUMN policy_snapshot');
  }
}
