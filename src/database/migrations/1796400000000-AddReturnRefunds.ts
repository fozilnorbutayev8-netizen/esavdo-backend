import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddReturnRefunds1796400000000 implements MigrationInterface {
  name = 'AddReturnRefunds1796400000000';
  async up(r: QueryRunner) {
    await r.query(`ALTER TABLE refunds ADD COLUMN return_request_id uuid REFERENCES return_requests(id) ON DELETE RESTRICT,
      DROP CONSTRAINT refunds_payment_attempt_id_seller_order_id_key, DROP CONSTRAINT refunds_reason_check,
      ADD CONSTRAINT refunds_reason_check CHECK(reason IN ('late_payment','seller_rejected','seller_timeout','return')),
      ADD CONSTRAINT chk_refund_return_reference CHECK((reason='return')=(return_request_id IS NOT NULL))`);
    await r.query('CREATE UNIQUE INDEX uq_refund_nonreturn_seller ON refunds(payment_attempt_id,seller_order_id) WHERE return_request_id IS NULL');
    await r.query('CREATE UNIQUE INDEX uq_refund_return ON refunds(return_request_id) WHERE return_request_id IS NOT NULL');
    await r.query(`ALTER TABLE return_requests DROP CONSTRAINT return_requests_status_check,
      ADD CONSTRAINT return_requests_status_check CHECK(status IN ('review_required','approved','withdrawn','dispute_required','received',
        'inspection_complete','inspection_review','refund_pending','resolved'))`);
    await r.query(`CREATE TABLE return_refund_calculations (
      return_request_id uuid PRIMARY KEY REFERENCES return_requests(id) ON DELETE RESTRICT,
      refund_id uuid UNIQUE REFERENCES refunds(id) ON DELETE RESTRICT, policy_version varchar(64) NOT NULL,
      item_allocations jsonb NOT NULL, delivery_amount numeric(20,0) NOT NULL CHECK(delivery_amount>=0),
      tax_amount numeric(20,0) NOT NULL CHECK(tax_amount>=0), total_amount numeric(20,0) NOT NULL CHECK(total_amount>=0),
      calculated_at timestamptz NOT NULL DEFAULT clock_timestamp(), CHECK((total_amount=0)=(refund_id IS NULL))
    )`);
    await r.query(`CREATE TABLE return_refund_events (
      return_request_id uuid NOT NULL REFERENCES return_refund_calculations(return_request_id) ON DELETE RESTRICT,
      action varchar(24) NOT NULL CHECK(action IN ('calculated','succeeded')), occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY(return_request_id,action)
    )`);
    await this.transitions(r,true);
    for (const table of ['return_refund_calculations','return_refund_events']) {
      await r.query('CREATE TRIGGER protect_return_history BEFORE UPDATE OR DELETE ON ' + table + ' FOR EACH ROW EXECUTE FUNCTION protect_return_request()');
      await r.query('CREATE TRIGGER protect_return_truncate BEFORE TRUNCATE ON ' + table + ' FOR EACH STATEMENT EXECUTE FUNCTION protect_return_request()');
    }
  }
  async down(r: QueryRunner) {
    if ((await r.query('SELECT 1 FROM return_refund_calculations LIMIT 1') as unknown[]).length ||
      (await r.query('SELECT 1 FROM refunds WHERE return_request_id IS NOT NULL LIMIT 1') as unknown[]).length) throw new Error('Return refund history exists');
    await r.query('DROP TABLE return_refund_events,return_refund_calculations');
    await r.query('DROP INDEX uq_refund_nonreturn_seller,uq_refund_return');
    await r.query(`ALTER TABLE refunds DROP CONSTRAINT chk_refund_return_reference, DROP CONSTRAINT refunds_reason_check,
      DROP COLUMN return_request_id, ADD CONSTRAINT refunds_reason_check CHECK(reason IN ('late_payment','seller_rejected','seller_timeout')),
      ADD CONSTRAINT refunds_payment_attempt_id_seller_order_id_key UNIQUE(payment_attempt_id,seller_order_id)`);
    await r.query(`ALTER TABLE return_requests DROP CONSTRAINT return_requests_status_check,
      ADD CONSTRAINT return_requests_status_check CHECK(status IN ('review_required','approved','withdrawn','dispute_required','received','inspection_complete','inspection_review'))`);
    await this.transitions(r,false);
  }
  private async transitions(r: QueryRunner, refunds: boolean) {
    await r.query(`CREATE OR REPLACE FUNCTION protect_return_request() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP<>'UPDATE' OR TG_TABLE_NAME<>'return_requests' THEN RAISE EXCEPTION 'return history is immutable'; END IF;
      IF (to_jsonb(NEW)-ARRAY['status','withdrawn_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','withdrawn_at'])
        OR NOT ((OLD.status='review_required' AND NEW.status IN ('approved','dispute_required','withdrawn'))
          OR (OLD.status='approved' AND NEW.status IN ('received','withdrawn'))
          OR (OLD.status='received' AND NEW.status IN ('inspection_complete','inspection_review'))
          ${refunds ? "OR (OLD.status='inspection_complete' AND NEW.status IN ('refund_pending','resolved')) OR (OLD.status='refund_pending' AND NEW.status='resolved')" : ''})
      THEN RAISE EXCEPTION 'invalid return transition'; END IF; RETURN NEW; END $$`);
  }
}
