import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddShipmentDelivery1796370000000 implements MigrationInterface {
  name = 'AddShipmentDelivery1796370000000';
  async up(r: QueryRunner) {
    await r.query('ALTER TABLE shipments ADD COLUMN in_transit_at timestamptz, ADD COLUMN delivered_at timestamptz');
    await r.query('ALTER TABLE shipments DROP CONSTRAINT shipments_status_check');
    await r.query("ALTER TABLE shipments ADD CONSTRAINT shipments_status_check CHECK(status IN ('pending','assigned','accepted','picked_up','in_transit','delivered'))");
    await r.query("ALTER TABLE shipments DROP CONSTRAINT shipments_check2");
    await r.query(`ALTER TABLE shipments ADD CONSTRAINT chk_shipment_pickup_time CHECK
      ((status IN ('picked_up','in_transit','delivered')) = (picked_up_at IS NOT NULL)),
      ADD CONSTRAINT chk_shipment_transit_time CHECK (status<>'in_transit' OR in_transit_at IS NOT NULL),
      ADD CONSTRAINT chk_shipment_delivery_time CHECK ((status='delivered') = (delivered_at IS NOT NULL))`);
    await r.query(`ALTER TABLE shipment_events DROP CONSTRAINT shipment_events_action_check;
      ALTER TABLE shipment_events ADD CONSTRAINT shipment_events_action_check CHECK
      (action IN ('created','assigned','accepted','rejected','expired','picked_up','in_transit','delivered'))`);
    await r.query(`CREATE TABLE shipment_delivery_evidence (
      shipment_id uuid PRIMARY KEY REFERENCES shipments(id) ON DELETE RESTRICT,
      evidence_reference varchar(160) NOT NULL UNIQUE CHECK(length(btrim(evidence_reference))>0),
      evidence_kind varchar(32) NOT NULL CHECK(evidence_kind IN ('buyer_confirmation','admin_alternative')),
      recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )`);
    await r.query(`CREATE TABLE seller_delivery_completion (
      seller_order_id uuid PRIMARY KEY REFERENCES seller_orders(id) ON DELETE RESTRICT,
      eligible_at timestamptz NOT NULL, completed_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )`);
    for (const table of ['shipment_delivery_evidence','seller_delivery_completion']) {
      await r.query('CREATE TRIGGER protect_history BEFORE UPDATE OR DELETE ON ' + table +
        ' FOR EACH ROW EXECUTE FUNCTION protect_shipment_history()');
      await r.query('CREATE TRIGGER protect_truncate BEFORE TRUNCATE ON ' + table +
        ' FOR EACH STATEMENT EXECUTE FUNCTION protect_shipment_history()');
    }
    await this.protect(r,true);
    await r.query('CREATE INDEX idx_seller_delivery_due ON shipments(seller_order_id,delivered_at) WHERE status=\'delivered\'');
  }
  async down(r: QueryRunner) {
    if ((await r.query("SELECT 1 FROM shipments WHERE status IN ('in_transit','delivered') LIMIT 1") as unknown[]).length ||
      (await r.query('SELECT 1 FROM seller_delivery_completion LIMIT 1') as unknown[]).length) throw new Error('Delivery history exists');
    await r.query('DROP INDEX idx_seller_delivery_due');
    await r.query('DROP TABLE shipment_delivery_evidence,seller_delivery_completion');
    await this.protect(r,false);
    await r.query(`ALTER TABLE shipments DROP CONSTRAINT chk_shipment_pickup_time, DROP CONSTRAINT chk_shipment_transit_time,
      DROP CONSTRAINT chk_shipment_delivery_time, DROP COLUMN in_transit_at, DROP COLUMN delivered_at,
      ADD CONSTRAINT shipments_check2 CHECK ((status='picked_up')=(picked_up_at IS NOT NULL))`);
    await r.query("ALTER TABLE shipments DROP CONSTRAINT shipments_status_check, ADD CONSTRAINT shipments_status_check CHECK(status IN ('pending','assigned','accepted','picked_up'))");
    await r.query(`ALTER TABLE shipment_events DROP CONSTRAINT shipment_events_action_check,
      ADD CONSTRAINT shipment_events_action_check CHECK(action IN ('created','assigned','accepted','rejected','expired','picked_up'))`);
  }
  private async protect(r: QueryRunner, delivery: boolean) {
    const fields = delivery ? ",'in_transit_at','delivered_at'" : '';
    const terminal = delivery ? `OR OLD.status='delivered' OR (OLD.status='in_transit' AND NEW.status<>'delivered')
      OR (OLD.picked_up_at IS NOT NULL AND (NEW.picked_up_at IS DISTINCT FROM OLD.picked_up_at
        OR NEW.courier_reference IS DISTINCT FROM OLD.courier_reference OR NEW.pickup_deadline_at IS DISTINCT FROM OLD.pickup_deadline_at))
      OR (OLD.in_transit_at IS NOT NULL AND NEW.in_transit_at IS DISTINCT FROM OLD.in_transit_at)` : '';
    const pickup = delivery ? "OR (OLD.status='picked_up' AND NEW.status<>'in_transit' AND NEW.status<>'delivered')" : "OR OLD.status='picked_up'";
    await r.query(`CREATE OR REPLACE FUNCTION protect_shipment_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP<>'UPDATE' OR TG_TABLE_NAME<>'shipments' THEN
        RAISE EXCEPTION 'shipment history is immutable' USING ERRCODE='55000'; END IF;
      IF (to_jsonb(NEW)-ARRAY['status','courier_reference','pickup_deadline_at','picked_up_at','updated_at'${fields}])
        IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','courier_reference','pickup_deadline_at','picked_up_at','updated_at'${fields}])
        ${terminal} ${pickup}
      THEN RAISE EXCEPTION 'shipment snapshot is immutable' USING ERRCODE='55000'; END IF;
      RETURN NEW; END $$`);
  }
}
