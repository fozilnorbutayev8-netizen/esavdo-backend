import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddReturnHandling1796390000000 implements MigrationInterface {
  name = 'AddReturnHandling1796390000000';
  async up(r: QueryRunner) {
    await r.query(`ALTER TABLE return_requests DROP CONSTRAINT return_requests_status_check,
      ADD CONSTRAINT return_requests_status_check CHECK(status IN ('review_required','approved','withdrawn','dispute_required','received','inspection_complete','inspection_review'))`);
    await r.query(`ALTER TABLE return_request_events DROP CONSTRAINT return_request_events_action_check,
      ADD CONSTRAINT return_request_events_action_check CHECK(action IN ('review_required','approved','withdrawn','dispute_required','received','inspection_complete','inspection_review')),
      ADD COLUMN actor_user_id uuid REFERENCES users(id) ON DELETE RESTRICT, ADD COLUMN note varchar(300)`);
    await r.query(`CREATE TABLE return_receipts (
      return_request_id uuid PRIMARY KEY REFERENCES return_requests(id) ON DELETE RESTRICT,
      warehouse_id uuid NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
      received_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT, received_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )`);
    await r.query(`CREATE TABLE return_inspections (
      return_request_id uuid PRIMARY KEY REFERENCES return_receipts(return_request_id) ON DELETE RESTRICT,
      inspected_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT, inspected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      evidence_references jsonb NOT NULL CHECK(jsonb_typeof(evidence_references)='array')
    )`);
    await r.query(`CREATE TABLE return_inspection_items (
      return_request_id uuid NOT NULL, order_item_id uuid NOT NULL,
      sellable_quantity integer NOT NULL CHECK(sellable_quantity>=0),
      unsellable_quantity integer NOT NULL CHECK(unsellable_quantity>=0), rejected_quantity integer NOT NULL CHECK(rejected_quantity>=0),
      item_condition varchar(300) NOT NULL CHECK(length(btrim(item_condition))>0),
      PRIMARY KEY(return_request_id,order_item_id),
      FOREIGN KEY(return_request_id,order_item_id) REFERENCES return_request_items(return_request_id,order_item_id) ON DELETE RESTRICT,
      FOREIGN KEY(return_request_id) REFERENCES return_inspections(return_request_id) ON DELETE RESTRICT
    )`);
    await r.query(`CREATE OR REPLACE FUNCTION protect_return_request() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP<>'UPDATE' OR TG_TABLE_NAME<>'return_requests' THEN RAISE EXCEPTION 'return history is immutable'; END IF;
      IF (to_jsonb(NEW)-ARRAY['status','withdrawn_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','withdrawn_at'])
        OR NOT ((OLD.status='review_required' AND NEW.status IN ('approved','dispute_required','withdrawn'))
          OR (OLD.status='approved' AND NEW.status IN ('received','withdrawn'))
          OR (OLD.status='received' AND NEW.status IN ('inspection_complete','inspection_review')))
      THEN RAISE EXCEPTION 'invalid return transition'; END IF;
      RETURN NEW; END $$`);
    for (const table of ['return_receipts','return_inspections','return_inspection_items']) {
      await r.query('CREATE TRIGGER protect_return_history BEFORE UPDATE OR DELETE ON ' + table +
        ' FOR EACH ROW EXECUTE FUNCTION protect_return_request()');
      await r.query('CREATE TRIGGER protect_return_truncate BEFORE TRUNCATE ON ' + table +
        ' FOR EACH STATEMENT EXECUTE FUNCTION protect_return_request()');
    }
  }
  async down(r: QueryRunner) {
    if ((await r.query("SELECT 1 FROM return_request_events WHERE action NOT IN ('review_required','approved','withdrawn') OR actor_user_id IS NOT NULL LIMIT 1") as unknown[]).length ||
      (await r.query("SELECT 1 FROM return_requests WHERE status NOT IN ('review_required','approved','withdrawn') LIMIT 1") as unknown[]).length ||
      (await r.query('SELECT 1 FROM return_receipts LIMIT 1') as unknown[]).length) throw new Error('Return handling history exists');
    await r.query('DROP TABLE return_inspection_items,return_inspections,return_receipts');
    await r.query(`ALTER TABLE return_request_events DROP CONSTRAINT return_request_events_action_check,
      DROP COLUMN actor_user_id, DROP COLUMN note,
      ADD CONSTRAINT return_request_events_action_check CHECK(action IN ('review_required','approved','withdrawn'))`);
    await r.query(`ALTER TABLE return_requests DROP CONSTRAINT return_requests_status_check,
      ADD CONSTRAINT return_requests_status_check CHECK(status IN ('review_required','approved','withdrawn'))`);
    await r.query(`CREATE OR REPLACE FUNCTION protect_return_request() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP<>'UPDATE' OR TG_TABLE_NAME<>'return_requests' THEN RAISE EXCEPTION 'return history is immutable'; END IF;
      IF (to_jsonb(NEW)-ARRAY['status','withdrawn_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','withdrawn_at'])
        OR OLD.status='withdrawn' OR NEW.status<>'withdrawn' THEN RAISE EXCEPTION 'invalid return transition'; END IF;
      RETURN NEW; END $$`);
  }
}
