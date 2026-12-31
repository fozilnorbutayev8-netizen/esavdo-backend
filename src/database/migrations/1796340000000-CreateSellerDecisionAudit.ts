import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateSellerDecisionAudit1796340000000 implements MigrationInterface {
  name = 'CreateSellerDecisionAudit1796340000000';
  async up(r: QueryRunner) {
    await r.query(`CREATE TABLE seller_order_decisions (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      seller_order_id uuid NOT NULL REFERENCES seller_orders(id) ON DELETE RESTRICT,
      operation_claim_id uuid NOT NULL UNIQUE REFERENCES order_operation_claims(id) ON DELETE RESTRICT,
      actor_user_id uuid REFERENCES users(id) ON DELETE RESTRICT,
      action varchar(16) NOT NULL CHECK(action IN ('accept','reject','timeout')),
      previous_status varchar(40) NOT NULL CHECK(previous_status='awaiting_seller_confirmation'),
      new_status varchar(40) NOT NULL CHECK(new_status IN ('confirmed','cancelled')),
      reason text, occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CHECK ((action='timeout') = (actor_user_id IS NULL)),
      CHECK ((action='accept' AND new_status='confirmed' AND reason IS NULL)
        OR (action IN ('reject','timeout') AND new_status='cancelled' AND reason IS NOT NULL
          AND length(btrim(reason)) BETWEEN 1 AND 300))
    )`);
    await r.query('CREATE INDEX idx_seller_decision_order ON seller_order_decisions(seller_order_id,occurred_at,id)');
    await r.query(`CREATE FUNCTION reject_seller_decision_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      RAISE EXCEPTION 'seller decision history is immutable' USING ERRCODE='55000';
    END $$`);
    await r.query('CREATE TRIGGER protect_seller_decision BEFORE UPDATE OR DELETE ON seller_order_decisions ' +
      'FOR EACH ROW EXECUTE FUNCTION reject_seller_decision_mutation()');
    await r.query('CREATE TRIGGER protect_seller_decision_truncate BEFORE TRUNCATE ON seller_order_decisions ' +
      'FOR EACH STATEMENT EXECUTE FUNCTION reject_seller_decision_mutation()');
  }
  async down(r: QueryRunner) {
    const rows = await r.query('SELECT 1 FROM seller_order_decisions LIMIT 1') as unknown[];
    if (rows.length) throw new Error('Cannot roll back seller decision history');
    await r.query('DROP TABLE seller_order_decisions');
    await r.query('DROP FUNCTION reject_seller_decision_mutation()');
  }
}
