import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateInventoryReservations1796290000000 implements MigrationInterface {
  name = 'CreateInventoryReservations1796290000000';

  async up(runner: QueryRunner): Promise<void> {
    const limits = await this.setDdlLimits(runner);
    await runner.query(`CREATE TABLE inventory_reservations (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      parent_order_id uuid NOT NULL,
      seller_order_id uuid NOT NULL,
      seller_profile_id uuid NOT NULL,
      status varchar(24) NOT NULL DEFAULT 'payment_pending',
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT chk_reservation_status CHECK (status IN
        ('payment_pending','confirmed','partially_settled','released','expired','consumed')),
      CONSTRAINT uq_reservation_seller_order UNIQUE (seller_order_id),
      CONSTRAINT uq_reservation_scope UNIQUE (id, seller_order_id, seller_profile_id),
      CONSTRAINT fk_reservation_seller_order FOREIGN KEY (seller_order_id,parent_order_id,seller_profile_id)
        REFERENCES seller_orders(id,parent_order_id,seller_profile_id) ON DELETE RESTRICT
    )`);
    await runner.query('CREATE INDEX idx_reservation_parent ON inventory_reservations (parent_order_id, id)');
    await runner.query(`CREATE TABLE inventory_reservation_items (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      reservation_id uuid NOT NULL,
      seller_order_id uuid NOT NULL,
      order_item_id uuid NOT NULL,
      seller_profile_id uuid NOT NULL,
      warehouse_id uuid NOT NULL,
      product_id uuid NOT NULL,
      variant_id uuid NOT NULL,
      operation_key varchar(255) NOT NULL,
      reserved_quantity integer NOT NULL,
      remaining_quantity integer NOT NULL,
      consumed_quantity integer NOT NULL DEFAULT 0,
      released_quantity integer NOT NULL DEFAULT 0,
      status varchar(24) NOT NULL DEFAULT 'payment_pending',
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT chk_reservation_item_key CHECK (length(btrim(operation_key)) > 0),
      CONSTRAINT chk_reservation_item_counters CHECK (
        reserved_quantity > 0 AND remaining_quantity >= 0 AND consumed_quantity >= 0 AND released_quantity >= 0
        AND reserved_quantity::bigint = remaining_quantity::bigint + consumed_quantity + released_quantity),
      CONSTRAINT chk_reservation_item_status CHECK (
        (status IN ('payment_pending','confirmed') AND remaining_quantity = reserved_quantity) OR
        (status = 'partially_settled' AND remaining_quantity > 0 AND remaining_quantity < reserved_quantity) OR
        (status = 'consumed' AND remaining_quantity = 0 AND consumed_quantity = reserved_quantity) OR
        (status IN ('released','expired') AND remaining_quantity = 0 AND released_quantity > 0)),
      CONSTRAINT uq_reservation_item_operation UNIQUE (operation_key),
      CONSTRAINT uq_reservation_item_allocation UNIQUE (reservation_id,order_item_id,warehouse_id),
      CONSTRAINT uq_reservation_item_event_scope UNIQUE (id,reservation_id),
      CONSTRAINT fk_reservation_item_reservation FOREIGN KEY (reservation_id,seller_order_id,seller_profile_id)
        REFERENCES inventory_reservations(id,seller_order_id,seller_profile_id) ON DELETE RESTRICT,
      CONSTRAINT fk_reservation_item_order_item FOREIGN KEY (order_item_id,seller_order_id,product_id,variant_id)
        REFERENCES order_items(id,seller_order_id,product_id,variant_id) ON DELETE RESTRICT,
      CONSTRAINT fk_reservation_item_warehouse FOREIGN KEY (warehouse_id,seller_profile_id)
        REFERENCES warehouses(id,seller_id) ON DELETE RESTRICT,
      CONSTRAINT fk_reservation_item_balance FOREIGN KEY (warehouse_id,variant_id)
        REFERENCES warehouse_inventories(warehouse_id,variant_id) ON DELETE RESTRICT
    )`);
    await runner.query(`CREATE INDEX idx_reservation_item_active_balance
      ON inventory_reservation_items (warehouse_id,variant_id,reservation_id)
      INCLUDE (remaining_quantity)
      WHERE remaining_quantity > 0 AND status IN ('payment_pending','confirmed','partially_settled')`);
    await runner.query('CREATE INDEX idx_reservation_item_order_item ON inventory_reservation_items (order_item_id)');
    await runner.query(`CREATE INDEX idx_parent_order_payment_expiry ON parent_orders (payment_expires_at,id)
      WHERE payment_status IN ('pending','processing') AND order_status = 'awaiting_payment'`);
    await runner.query(`CREATE TABLE inventory_reservation_events (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      reservation_id uuid NOT NULL,
      reservation_item_id uuid NOT NULL,
      operation_key varchar(255) NOT NULL,
      event_type varchar(24) NOT NULL,
      previous_status varchar(24),
      new_status varchar(24) NOT NULL,
      previous_remaining_quantity integer,
      previous_consumed_quantity integer,
      previous_released_quantity integer,
      new_remaining_quantity integer NOT NULL,
      new_consumed_quantity integer NOT NULL,
      new_released_quantity integer NOT NULL,
      actor_user_id uuid REFERENCES users(id) ON DELETE RESTRICT,
      reason text,
      correlation_id uuid NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT fk_reservation_event_item FOREIGN KEY (reservation_item_id,reservation_id)
        REFERENCES inventory_reservation_items(id,reservation_id) ON DELETE RESTRICT,
      CONSTRAINT uq_reservation_event_operation UNIQUE (reservation_item_id,operation_key),
      CONSTRAINT chk_reservation_event_key CHECK (length(btrim(operation_key)) > 0),
      CONSTRAINT chk_reservation_event_type CHECK (event_type IN ('held','confirmed','released','expired','consumed')),
      CONSTRAINT chk_reservation_event_status CHECK (
        new_status IN ('payment_pending','confirmed','partially_settled','released','expired','consumed')
        AND (previous_status IS NULL OR previous_status IN
          ('payment_pending','confirmed','partially_settled','released','expired','consumed'))),
      CONSTRAINT chk_reservation_event_previous CHECK (
        (event_type = 'held' AND previous_status IS NULL AND previous_remaining_quantity IS NULL
          AND previous_consumed_quantity IS NULL AND previous_released_quantity IS NULL) OR
        (event_type <> 'held' AND previous_status IS NOT NULL AND previous_remaining_quantity IS NOT NULL
          AND previous_consumed_quantity IS NOT NULL AND previous_released_quantity IS NOT NULL
          AND previous_remaining_quantity >= 0 AND previous_consumed_quantity >= 0 AND previous_released_quantity >= 0)),
      CONSTRAINT chk_reservation_event_new CHECK (
        new_remaining_quantity >= 0 AND new_consumed_quantity >= 0 AND new_released_quantity >= 0)
    )`);
    await runner.query('CREATE INDEX idx_reservation_event_history ON inventory_reservation_events (reservation_id,created_at,id)');
    await runner.query(`CREATE FUNCTION protect_reservation_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      RAISE EXCEPTION 'reservation events are append-only' USING ERRCODE = '55000';
    END $$`);
    await runner.query(`CREATE FUNCTION protect_reservation_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP <> 'UPDATE' THEN
        RAISE EXCEPTION 'reservation history cannot be deleted' USING ERRCODE = '55000';
      END IF;
      IF TG_TABLE_NAME = 'inventory_reservations' THEN
        IF (to_jsonb(NEW) - ARRAY['status','updated_at']) IS DISTINCT FROM
           (to_jsonb(OLD) - ARRAY['status','updated_at']) THEN
          RAISE EXCEPTION 'reservation identity is immutable' USING ERRCODE = '55000';
        END IF;
      ELSE
        IF (to_jsonb(NEW) - ARRAY['status','remaining_quantity','consumed_quantity','released_quantity','updated_at'])
          IS DISTINCT FROM
           (to_jsonb(OLD) - ARRAY['status','remaining_quantity','consumed_quantity','released_quantity','updated_at'])
          OR NEW.remaining_quantity > OLD.remaining_quantity OR NEW.consumed_quantity < OLD.consumed_quantity
          OR NEW.released_quantity < OLD.released_quantity THEN
          RAISE EXCEPTION 'reservation allocation identity and settled quantities are immutable' USING ERRCODE = '55000';
        END IF;
      END IF;
      RETURN NEW;
    END $$`);
    for (const table of ['inventory_reservations','inventory_reservation_items','inventory_reservation_events']) {
      const fn = table === 'inventory_reservation_events' ? 'protect_reservation_event' : 'protect_reservation_identity';
      await runner.query(`CREATE TRIGGER protect_history BEFORE UPDATE OR DELETE ON ${table}
        FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
      await runner.query(`CREATE TRIGGER protect_history_truncate BEFORE TRUNCATE ON ${table}
        FOR EACH STATEMENT EXECUTE FUNCTION ${fn}()`);
    }
    await this.restoreDdlLimits(runner, limits);
  }

  async down(runner: QueryRunner): Promise<void> {
    const limits = await this.setDdlLimits(runner);
    await runner.query('LOCK TABLE inventory_reservations, inventory_reservation_items, inventory_reservation_events IN ACCESS EXCLUSIVE MODE');
    for (const table of ['inventory_reservations','inventory_reservation_items','inventory_reservation_events']) {
      if ((await runner.query(`SELECT 1 FROM ${table} LIMIT 1`) as unknown[]).length) {
        throw new Error('M5 rollback refused: reservation history exists');
      }
    }
    await runner.query('DROP TABLE inventory_reservation_events');
    await runner.query('DROP TABLE inventory_reservation_items');
    await runner.query('DROP TABLE inventory_reservations');
    await runner.query('DROP INDEX idx_parent_order_payment_expiry');
    await runner.query('DROP FUNCTION protect_reservation_identity()');
    await runner.query('DROP FUNCTION protect_reservation_event()');
    await this.restoreDdlLimits(runner, limits);
  }

  private async setDdlLimits(runner: QueryRunner): Promise<{ lock_timeout: string; statement_timeout: string }> {
    if (!runner.isTransactionActive) throw new Error('M5 requires a migration transaction');
    const [previous] = await runner.query(
      "SELECT current_setting('lock_timeout') AS lock_timeout, current_setting('statement_timeout') AS statement_timeout",
    ) as Array<{ lock_timeout: string; statement_timeout: string }>;
    await runner.query("SELECT set_config('lock_timeout', $1, true), set_config('statement_timeout', $2, true)", ['5s','60s']);
    return previous;
  }

  private async restoreDdlLimits(runner: QueryRunner, previous: { lock_timeout: string; statement_timeout: string }): Promise<void> {
    await runner.query("SELECT set_config('lock_timeout', $1, true), set_config('statement_timeout', $2, true)",
      [previous.lock_timeout, previous.statement_timeout]);
  }
}
