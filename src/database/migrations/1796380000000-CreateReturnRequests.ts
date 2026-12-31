import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateReturnRequests1796380000000 implements MigrationInterface {
  name = 'CreateReturnRequests1796380000000';

  async up(r: QueryRunner) {
    await r.query(`ALTER TABLE order_operation_claims DROP CONSTRAINT chk_operation_claim_type,
      ADD CONSTRAINT chk_operation_claim_type CHECK(operation_type IN
        ('provider_event','seller_command','reservation_transition','expiry_job','return_command'))`);
    await r.query(`CREATE TABLE return_requests (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), buyer_user_id uuid NOT NULL, parent_order_id uuid NOT NULL,
      seller_order_id uuid NOT NULL, seller_profile_id uuid NOT NULL, shipment_id uuid NOT NULL,
      status varchar(24) NOT NULL CHECK(status IN ('review_required','approved','withdrawn')),
      reason varchar(300) NOT NULL CHECK(length(btrim(reason))>0), comment varchar(1000),
      evidence_references jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(evidence_references)='array'),
      requested_at timestamptz NOT NULL DEFAULT clock_timestamp(), withdrawn_at timestamptz,
      CHECK ((status='withdrawn')=(withdrawn_at IS NOT NULL)), UNIQUE(id,shipment_id),
      FOREIGN KEY(parent_order_id,buyer_user_id) REFERENCES parent_orders(id,buyer_user_id) ON DELETE RESTRICT,
      FOREIGN KEY(seller_order_id,parent_order_id,seller_profile_id)
        REFERENCES seller_orders(id,parent_order_id,seller_profile_id) ON DELETE RESTRICT,
      FOREIGN KEY(shipment_id,seller_order_id) REFERENCES shipments(id,seller_order_id) ON DELETE RESTRICT
    )`);
    await r.query(`CREATE TABLE return_request_items (
      return_request_id uuid NOT NULL, shipment_id uuid NOT NULL, order_item_id uuid NOT NULL,
      quantity integer NOT NULL CHECK(quantity>0), policy_snapshot jsonb NOT NULL, policy_version varchar(64),
      PRIMARY KEY(return_request_id,order_item_id),
      FOREIGN KEY(return_request_id,shipment_id) REFERENCES return_requests(id,shipment_id) ON DELETE RESTRICT,
      FOREIGN KEY(shipment_id,order_item_id) REFERENCES shipment_items(shipment_id,order_item_id) ON DELETE RESTRICT
    )`);
    await r.query(`CREATE TABLE return_request_events (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), return_request_id uuid NOT NULL REFERENCES return_requests(id) ON DELETE RESTRICT,
      action varchar(24) NOT NULL CHECK(action IN ('review_required','approved','withdrawn')),
      operation_claim_id uuid NOT NULL UNIQUE REFERENCES order_operation_claims(id) ON DELETE RESTRICT,
      occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )`);
    await r.query('CREATE INDEX idx_return_request_shipment ON return_requests(shipment_id,status)');
    await r.query('CREATE INDEX idx_return_item_order ON return_request_items(order_item_id)');
    await r.query(`CREATE FUNCTION protect_return_request() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP<>'UPDATE' OR TG_TABLE_NAME<>'return_requests' THEN RAISE EXCEPTION 'return history is immutable'; END IF;
      IF (to_jsonb(NEW)-ARRAY['status','withdrawn_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','withdrawn_at'])
        OR OLD.status='withdrawn' OR NEW.status<>'withdrawn' THEN RAISE EXCEPTION 'invalid return transition'; END IF;
      RETURN NEW; END $$`);
    for (const table of ['return_requests','return_request_items','return_request_events']) {
      await r.query('CREATE TRIGGER protect_return_history BEFORE UPDATE OR DELETE ON ' + table +
        ' FOR EACH ROW EXECUTE FUNCTION protect_return_request()');
      await r.query('CREATE TRIGGER protect_return_truncate BEFORE TRUNCATE ON ' + table +
        ' FOR EACH STATEMENT EXECUTE FUNCTION protect_return_request()');
    }
  }

  async down(r: QueryRunner) {
    if ((await r.query("SELECT 1 FROM order_operation_claims WHERE operation_type='return_command' LIMIT 1") as unknown[]).length ||
      (await r.query('SELECT 1 FROM return_requests LIMIT 1') as unknown[]).length) throw new Error('Return history exists');
    await r.query('DROP TABLE return_request_events,return_request_items,return_requests');
    await r.query('DROP FUNCTION protect_return_request()');
    await r.query(`ALTER TABLE order_operation_claims DROP CONSTRAINT chk_operation_claim_type,
      ADD CONSTRAINT chk_operation_claim_type CHECK(operation_type IN ('provider_event','seller_command','reservation_transition','expiry_job'))`);
  }
}
