import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateSellerPreparation1796350000000 implements MigrationInterface {
  name = 'CreateSellerPreparation1796350000000';

  async up(r: QueryRunner) {
    await r.query(`CREATE TABLE seller_preparation_policies (
      revision bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      version varchar(64) NOT NULL UNIQUE, hours integer NOT NULL CHECK(hours>0 AND hours<=876000),
      actor_user_id uuid REFERENCES users(id) ON DELETE RESTRICT, reason text,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 1 AND 300)
    )`);
    await r.query("INSERT INTO seller_preparation_policies (version,hours) VALUES ('default-24h-v1',24)");
    await r.query(`ALTER TABLE seller_orders ADD COLUMN preparation_started_at timestamptz,
      ADD COLUMN preparation_deadline_at timestamptz, ADD COLUMN preparation_policy_version varchar(64),
      ADD COLUMN ready_to_ship_at timestamptz`);
    await this.protect(r,true);
    await r.query(`UPDATE seller_orders SET preparation_deadline_at=accepted_at+interval '24 hours',
      preparation_policy_version='default-24h-v1' WHERE accepted_at IS NOT NULL`);
    await r.query(`ALTER TABLE seller_orders ADD CONSTRAINT chk_seller_preparation_snapshot CHECK (
      (preparation_deadline_at IS NULL) = (preparation_policy_version IS NULL)
      AND (preparation_started_at IS NULL OR preparation_deadline_at IS NOT NULL)
      AND (ready_to_ship_at IS NULL OR preparation_started_at IS NOT NULL))`);
    await r.query(`CREATE TABLE seller_preparation_events (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      seller_order_id uuid NOT NULL REFERENCES seller_orders(id) ON DELETE RESTRICT,
      operation_claim_id uuid NOT NULL UNIQUE REFERENCES order_operation_claims(id) ON DELETE RESTRICT,
      actor_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      action varchar(16) NOT NULL CHECK(action IN ('start','ready','extend')),
      previous_status varchar(40) NOT NULL, new_status varchar(40) NOT NULL,
      previous_deadline_at timestamptz NOT NULL, new_deadline_at timestamptz NOT NULL,
      reason text, occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CHECK ((action='extend' AND reason IS NOT NULL AND length(btrim(reason)) BETWEEN 1 AND 300
        AND new_deadline_at>previous_deadline_at AND previous_status=new_status)
        OR (action IN ('start','ready') AND reason IS NULL AND new_deadline_at=previous_deadline_at))
    )`);
    await r.query('CREATE INDEX idx_seller_preparation_history ON seller_preparation_events(seller_order_id,occurred_at,id)');
    await r.query(`CREATE FUNCTION reject_seller_preparation_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      RAISE EXCEPTION 'seller preparation history is immutable' USING ERRCODE='55000'; END $$`);
    await r.query('CREATE TRIGGER protect_preparation_history BEFORE UPDATE OR DELETE ON seller_preparation_events ' +
      'FOR EACH ROW EXECUTE FUNCTION reject_seller_preparation_mutation()');
    await r.query('CREATE TRIGGER protect_preparation_truncate BEFORE TRUNCATE ON seller_preparation_events ' +
      'FOR EACH STATEMENT EXECUTE FUNCTION reject_seller_preparation_mutation()');
    await r.query('CREATE TRIGGER protect_policy_history BEFORE UPDATE OR DELETE ON seller_preparation_policies ' +
      'FOR EACH ROW EXECUTE FUNCTION reject_seller_preparation_mutation()');
    await r.query('CREATE TRIGGER protect_policy_truncate BEFORE TRUNCATE ON seller_preparation_policies ' +
      'FOR EACH STATEMENT EXECUTE FUNCTION reject_seller_preparation_mutation()');
  }

  async down(r: QueryRunner) {
    const rows = await r.query('SELECT 1 FROM seller_orders WHERE preparation_deadline_at IS NOT NULL LIMIT 1') as unknown[];
    if (rows.length) throw new Error('Cannot roll back preparation snapshots');
    const policies = await r.query('SELECT 1 FROM seller_preparation_policies WHERE actor_user_id IS NOT NULL LIMIT 1') as unknown[];
    if (policies.length) throw new Error('Cannot roll back preparation policy history');
    await r.query('DROP TABLE seller_preparation_events');
    await r.query('DROP TABLE seller_preparation_policies');
    await r.query('DROP FUNCTION reject_seller_preparation_mutation()');
    await r.query('ALTER TABLE seller_orders DROP CONSTRAINT chk_seller_preparation_snapshot');
    await this.protect(r,false);
    await r.query('ALTER TABLE seller_orders DROP COLUMN preparation_started_at, DROP COLUMN preparation_deadline_at, ' +
      'DROP COLUMN preparation_policy_version, DROP COLUMN ready_to_ship_at');
  }

  private async protect(r: QueryRunner, enabled: boolean) {
    const extra = enabled ? ",'preparation_started_at','preparation_deadline_at','preparation_policy_version','ready_to_ship_at'" : '';
    const fields = "'fulfillment_status','cancellation_status','seller_response_deadline_at','accepted_at','rejected_at'," +
      "'cancelled_at','action_actor_user_id','action_reason','version','updated_at'" + extra;
    const checks = enabled ? `OR (OLD.preparation_started_at IS NOT NULL AND NEW.preparation_started_at IS DISTINCT FROM OLD.preparation_started_at)
      OR (OLD.ready_to_ship_at IS NOT NULL AND NEW.ready_to_ship_at IS DISTINCT FROM OLD.ready_to_ship_at)
      OR (OLD.preparation_policy_version IS NOT NULL AND NEW.preparation_policy_version IS DISTINCT FROM OLD.preparation_policy_version)
      OR (OLD.preparation_deadline_at IS NOT NULL AND
        (NEW.preparation_deadline_at IS NULL OR NEW.preparation_deadline_at<OLD.preparation_deadline_at))` : '';
    await r.query(`CREATE OR REPLACE FUNCTION protect_seller_order_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP <> 'UPDATE' THEN RAISE EXCEPTION 'seller order history is immutable' USING ERRCODE='55000'; END IF;
      IF (to_jsonb(NEW)-ARRAY[${fields}]) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY[${fields}])
        OR (OLD.seller_response_deadline_at IS NOT NULL AND NEW.seller_response_deadline_at IS DISTINCT FROM OLD.seller_response_deadline_at)
        ${checks}
      THEN RAISE EXCEPTION 'seller order snapshot is immutable' USING ERRCODE='55000'; END IF;
      RETURN NEW; END $$`);
  }
}
