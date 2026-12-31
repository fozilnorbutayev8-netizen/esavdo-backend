import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateShipmentAllocation1796360000000 implements MigrationInterface {
  name = 'CreateShipmentAllocation1796360000000';
  async up(r: QueryRunner) {
    await r.query(`CREATE TABLE shipments (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), parent_order_id uuid NOT NULL,
      seller_order_id uuid NOT NULL, seller_profile_id uuid NOT NULL, warehouse_id uuid NOT NULL,
      quote_id uuid NOT NULL, quote_shipment_id uuid NOT NULL UNIQUE,
      delivery_mode varchar(32) NOT NULL CHECK(delivery_mode IN ('marketplace_courier','seller_delivery')),
      quote_snapshot jsonb NOT NULL, status varchar(24) NOT NULL DEFAULT 'pending'
        CHECK(status IN ('pending','assigned','accepted','picked_up')),
      courier_reference varchar(160), pickup_deadline_at timestamptz, picked_up_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      UNIQUE(id,seller_order_id),
      FOREIGN KEY(seller_order_id,parent_order_id,seller_profile_id)
        REFERENCES seller_orders(id,parent_order_id,seller_profile_id) ON DELETE RESTRICT,
      FOREIGN KEY(warehouse_id,seller_profile_id) REFERENCES warehouses(id,seller_id) ON DELETE RESTRICT,
      FOREIGN KEY(quote_shipment_id,quote_id,seller_profile_id)
        REFERENCES checkout_quote_shipments(id,quote_id,seller_profile_id) ON DELETE RESTRICT,
      CHECK ((courier_reference IS NULL) = (pickup_deadline_at IS NULL)),
      CHECK (status NOT IN ('assigned','accepted') OR courier_reference IS NOT NULL),
      CHECK ((status='picked_up') = (picked_up_at IS NOT NULL))
    )`);
    await r.query(`CREATE TABLE shipment_items (
      shipment_id uuid NOT NULL, seller_order_id uuid NOT NULL, order_item_id uuid NOT NULL,
      product_id uuid NOT NULL, variant_id uuid NOT NULL, reservation_item_id uuid NOT NULL,
      quantity integer NOT NULL CHECK(quantity>0), PRIMARY KEY(shipment_id,order_item_id),
      FOREIGN KEY(shipment_id,seller_order_id) REFERENCES shipments(id,seller_order_id) ON DELETE RESTRICT,
      FOREIGN KEY(order_item_id,seller_order_id,product_id,variant_id)
        REFERENCES order_items(id,seller_order_id,product_id,variant_id) ON DELETE RESTRICT,
      FOREIGN KEY(reservation_item_id) REFERENCES inventory_reservation_items(id) ON DELETE RESTRICT
    )`);
    await r.query(`CREATE TABLE courier_assignments (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), shipment_id uuid NOT NULL REFERENCES shipments(id) ON DELETE RESTRICT,
      courier_reference varchar(160) NOT NULL CHECK(length(btrim(courier_reference))>0),
      status varchar(16) NOT NULL CHECK(status IN ('assigned','accepted','rejected','expired','picked_up')),
      pickup_deadline_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )`);
    await r.query("CREATE UNIQUE INDEX uq_courier_assignment_active ON courier_assignments(shipment_id) WHERE status IN ('assigned','accepted')");
    await r.query(`CREATE TABLE shipment_events (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), shipment_id uuid NOT NULL REFERENCES shipments(id) ON DELETE RESTRICT,
      action varchar(16) NOT NULL CHECK(action IN ('created','assigned','accepted','rejected','expired','picked_up')),
      courier_reference varchar(160), occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )`);
    await r.query("CREATE UNIQUE INDEX uq_shipment_terminal_event ON shipment_events(shipment_id,action) WHERE action IN ('created','picked_up')");
    await r.query('CREATE INDEX idx_shipment_seller_status ON shipments(seller_order_id,status)');
    await r.query(`CREATE FUNCTION protect_shipment_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP<>'UPDATE' OR TG_TABLE_NAME<>'shipments' THEN
        RAISE EXCEPTION 'shipment history is immutable' USING ERRCODE='55000'; END IF;
      IF (to_jsonb(NEW)-ARRAY['status','courier_reference','pickup_deadline_at','picked_up_at','updated_at'])
        IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','courier_reference','pickup_deadline_at','picked_up_at','updated_at'])
        OR OLD.status='picked_up' THEN RAISE EXCEPTION 'shipment snapshot is immutable' USING ERRCODE='55000'; END IF;
      RETURN NEW; END $$`);
    await r.query(`CREATE FUNCTION protect_courier_assignment() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'assignment history is immutable' USING ERRCODE='55000'; END IF;
      IF (to_jsonb(NEW)-ARRAY['status','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','updated_at'])
        OR NOT ((OLD.status='assigned' AND NEW.status IN ('accepted','rejected','expired'))
          OR (OLD.status='accepted' AND NEW.status IN ('picked_up','expired')))
        THEN RAISE EXCEPTION 'invalid assignment transition' USING ERRCODE='55000'; END IF;
      RETURN NEW; END $$`);
    await r.query('CREATE TRIGGER protect_assignment BEFORE UPDATE OR DELETE ON courier_assignments ' +
      'FOR EACH ROW EXECUTE FUNCTION protect_courier_assignment()');
    await r.query('CREATE TRIGGER protect_assignment_truncate BEFORE TRUNCATE ON courier_assignments ' +
      'FOR EACH STATEMENT EXECUTE FUNCTION protect_courier_assignment()');
    for (const table of ['shipments','shipment_items','shipment_events']) {
      await r.query('CREATE TRIGGER protect_shipment BEFORE UPDATE OR DELETE ON ' + table +
        ' FOR EACH ROW EXECUTE FUNCTION protect_shipment_history()');
      await r.query('CREATE TRIGGER protect_shipment_truncate BEFORE TRUNCATE ON ' + table +
        ' FOR EACH STATEMENT EXECUTE FUNCTION protect_shipment_history()');
    }
  }
  async down(r: QueryRunner) {
    if ((await r.query('SELECT 1 FROM shipments LIMIT 1') as unknown[]).length) throw new Error('Shipment history exists');
    await r.query('DROP TABLE shipment_events,courier_assignments,shipment_items,shipments');
    await r.query('DROP FUNCTION protect_shipment_history()');
    await r.query('DROP FUNCTION protect_courier_assignment()');
  }
}
