import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AllowSellerCancellationRefunds1796330000000 implements MigrationInterface {
  name = 'AllowSellerCancellationRefunds1796330000000';

  async up(r: QueryRunner) {
    await r.query('ALTER TABLE refunds DROP CONSTRAINT refunds_reason_check');
    await r.query("ALTER TABLE refunds ADD CONSTRAINT refunds_reason_check CHECK (reason IN ('late_payment','seller_rejected','seller_timeout'))");
  }

  async down(r: QueryRunner) {
    const rows = await r.query("SELECT 1 FROM refunds WHERE reason<>'late_payment' LIMIT 1") as unknown[];
    if (rows.length) throw new Error('Cannot roll back while seller refund history exists');
    await r.query('ALTER TABLE refunds DROP CONSTRAINT refunds_reason_check');
    await r.query("ALTER TABLE refunds ADD CONSTRAINT refunds_reason_check CHECK (reason='late_payment')");
  }
}
