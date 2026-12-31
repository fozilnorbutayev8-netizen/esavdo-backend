import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateSellerOrdersAndOrderItems1796280000000 implements MigrationInterface {
  name = 'CreateSellerOrdersAndOrderItems1796280000000';

  async up(runner: QueryRunner): Promise<void> {
    const limits = await this.setDdlLimits(runner);
    await runner.query(`CREATE TABLE seller_orders (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      parent_order_id uuid NOT NULL REFERENCES parent_orders(id) ON DELETE RESTRICT,
      seller_profile_id uuid NOT NULL REFERENCES seller_profiles(id) ON DELETE RESTRICT,
      seller_order_number varchar(64) NOT NULL,
      fulfillment_status varchar(40) NOT NULL DEFAULT 'awaiting_payment',
      cancellation_status varchar(16) NOT NULL DEFAULT 'none',
      items_subtotal_amount numeric(20,0) NOT NULL CHECK (items_subtotal_amount >= 0),
      discount_amount numeric(20,0) NOT NULL CHECK (discount_amount >= 0),
      delivery_amount numeric(20,0) NOT NULL CHECK (delivery_amount >= 0),
      commission_rate_snapshot integer NOT NULL,
      commission_policy_version varchar(64) NOT NULL,
      seller_response_deadline_at timestamptz,
      accepted_at timestamptz,
      rejected_at timestamptz,
      cancelled_at timestamptz,
      action_actor_user_id uuid REFERENCES users(id) ON DELETE RESTRICT,
      action_reason text,
      version integer NOT NULL DEFAULT 1,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT chk_seller_order_number CHECK (length(btrim(seller_order_number)) > 0),
      CONSTRAINT chk_seller_order_status CHECK (fulfillment_status IN
        ('awaiting_payment','awaiting_seller_confirmation','confirmed','preparing','ready_to_ship',
         'partially_shipped','shipped','partially_delivered','delivered','completed','cancelled')),
      CONSTRAINT chk_seller_cancellation_status CHECK (cancellation_status IN ('none','partial','full')),
      CONSTRAINT chk_seller_commission_rate CHECK (commission_rate_snapshot BETWEEN 0 AND 10000),
      CONSTRAINT chk_seller_commission_policy CHECK (length(btrim(commission_policy_version)) > 0),
      CONSTRAINT chk_seller_response_deadline CHECK (
        (fulfillment_status <> 'awaiting_payment' OR seller_response_deadline_at IS NULL) AND
        (fulfillment_status <> 'awaiting_seller_confirmation' OR seller_response_deadline_at IS NOT NULL)),
      CONSTRAINT chk_seller_order_reason CHECK (
        (rejected_at IS NULL AND cancelled_at IS NULL) OR
        (action_reason IS NOT NULL AND length(btrim(action_reason)) > 0)),
      CONSTRAINT chk_seller_order_version CHECK (version > 0),
      CONSTRAINT uq_seller_order_parent_seller UNIQUE (parent_order_id, seller_profile_id),
      CONSTRAINT uq_seller_order_number UNIQUE (seller_profile_id, seller_order_number),
      CONSTRAINT uq_seller_order_seller UNIQUE (id, seller_profile_id),
      CONSTRAINT uq_seller_order_parent_seller_scope UNIQUE (id, parent_order_id, seller_profile_id)
    )`);
    await runner.query('CREATE INDEX idx_seller_order_status_created ON seller_orders (seller_profile_id, fulfillment_status, created_at DESC)');
    await runner.query(`CREATE INDEX idx_seller_order_deadline ON seller_orders (seller_response_deadline_at, id)
      WHERE fulfillment_status = 'awaiting_seller_confirmation'`);

    await runner.query(`CREATE TABLE order_items (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      seller_order_id uuid NOT NULL,
      seller_profile_id uuid NOT NULL,
      product_id uuid NOT NULL,
      variant_id uuid NOT NULL,
      quantity integer NOT NULL,
      product_name_snapshot varchar(255) NOT NULL,
      variant_name_snapshot varchar(150) NOT NULL,
      sku_snapshot varchar(40) NOT NULL,
      attributes_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
      unit_price_snapshot numeric(20,0) NOT NULL,
      gross_line_amount numeric(20,0) NOT NULL,
      marketplace_discount_amount numeric(20,0) NOT NULL,
      seller_discount_amount numeric(20,0) NOT NULL,
      discount_amount numeric(20,0) NOT NULL,
      net_line_amount numeric(20,0) NOT NULL,
      discount_allocation_snapshot jsonb NOT NULL,
      return_policy_snapshot jsonb NOT NULL,
      pricing_version varchar(64) NOT NULL,
      cancelled_quantity integer NOT NULL DEFAULT 0,
      remaining_unshipped_quantity integer NOT NULL,
      shipped_not_delivered_quantity integer NOT NULL DEFAULT 0,
      delivered_pending_completion_quantity integer NOT NULL DEFAULT 0,
      completed_quantity integer NOT NULL DEFAULT 0,
      returned_quantity integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT chk_order_item_quantity CHECK (quantity > 0),
      CONSTRAINT chk_order_item_amounts CHECK (unit_price_snapshot >= 0 AND gross_line_amount >= 0
        AND marketplace_discount_amount >= 0 AND seller_discount_amount >= 0 AND discount_amount >= 0 AND net_line_amount >= 0
        AND gross_line_amount = unit_price_snapshot * quantity
        AND discount_amount = marketplace_discount_amount + seller_discount_amount
        AND net_line_amount = gross_line_amount - discount_amount),
      CONSTRAINT chk_order_item_counters CHECK (
        cancelled_quantity >= 0 AND remaining_unshipped_quantity >= 0 AND shipped_not_delivered_quantity >= 0
        AND delivered_pending_completion_quantity >= 0 AND completed_quantity >= 0 AND returned_quantity >= 0
        AND quantity = cancelled_quantity::bigint + remaining_unshipped_quantity + shipped_not_delivered_quantity
          + delivered_pending_completion_quantity + completed_quantity
        AND returned_quantity::bigint <= delivered_pending_completion_quantity::bigint + completed_quantity),
      CONSTRAINT chk_order_item_pricing_version CHECK (length(btrim(pricing_version)) > 0),
      CONSTRAINT uq_order_item_scope UNIQUE (id, seller_order_id, product_id, variant_id),
      CONSTRAINT fk_order_item_seller_order FOREIGN KEY (seller_order_id, seller_profile_id)
        REFERENCES seller_orders(id, seller_profile_id) ON DELETE RESTRICT,
      CONSTRAINT fk_order_item_product FOREIGN KEY (product_id, seller_profile_id)
        REFERENCES products(id, seller_id) ON DELETE RESTRICT,
      CONSTRAINT fk_order_item_variant FOREIGN KEY (variant_id, product_id)
        REFERENCES product_variants(id, product_id) ON DELETE RESTRICT
    )`);
    await runner.query(`CREATE FUNCTION protect_seller_order_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP <> 'UPDATE' THEN
        RAISE EXCEPTION 'seller order history is immutable' USING ERRCODE = '55000';
      END IF;
      IF (to_jsonb(NEW) - ARRAY['fulfillment_status','cancellation_status','seller_response_deadline_at',
        'accepted_at','rejected_at','cancelled_at','action_actor_user_id','action_reason','version','updated_at'])
        IS DISTINCT FROM
        (to_jsonb(OLD) - ARRAY['fulfillment_status','cancellation_status','seller_response_deadline_at',
        'accepted_at','rejected_at','cancelled_at','action_actor_user_id','action_reason','version','updated_at'])
        OR (OLD.seller_response_deadline_at IS NOT NULL AND
          NEW.seller_response_deadline_at IS DISTINCT FROM OLD.seller_response_deadline_at)
      THEN RAISE EXCEPTION 'seller order snapshot and deadline are immutable' USING ERRCODE = '55000'; END IF;
      RETURN NEW;
    END $$`);
    await runner.query(`CREATE FUNCTION protect_order_item_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP <> 'UPDATE' THEN
        RAISE EXCEPTION 'order item history is immutable' USING ERRCODE = '55000';
      END IF;
      IF (to_jsonb(NEW) - ARRAY['cancelled_quantity','remaining_unshipped_quantity','shipped_not_delivered_quantity',
        'delivered_pending_completion_quantity','completed_quantity','returned_quantity']) IS DISTINCT FROM
        (to_jsonb(OLD) - ARRAY['cancelled_quantity','remaining_unshipped_quantity','shipped_not_delivered_quantity',
        'delivered_pending_completion_quantity','completed_quantity','returned_quantity'])
      THEN RAISE EXCEPTION 'order item snapshot is immutable' USING ERRCODE = '55000'; END IF;
      RETURN NEW;
    END $$`);
    for (const [table, fn] of [['seller_orders', 'protect_seller_order_snapshot'], ['order_items', 'protect_order_item_snapshot']]) {
      await runner.query(`CREATE TRIGGER protect_snapshot BEFORE UPDATE OR DELETE ON ${table}
        FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
      await runner.query(`CREATE TRIGGER protect_snapshot_truncate BEFORE TRUNCATE ON ${table}
        FOR EACH STATEMENT EXECUTE FUNCTION ${fn}()`);
    }
    await this.restoreDdlLimits(runner, limits);
  }

  async down(runner: QueryRunner): Promise<void> {
    const limits = await this.setDdlLimits(runner);
    await runner.query('LOCK TABLE seller_orders, order_items IN ACCESS EXCLUSIVE MODE');
    for (const table of ['seller_orders', 'order_items']) {
      if ((await runner.query(`SELECT 1 FROM ${table} LIMIT 1`) as unknown[]).length) {
        throw new Error('M4 rollback refused: seller order history exists');
      }
    }
    await runner.query('DROP TABLE order_items');
    await runner.query('DROP TABLE seller_orders');
    await runner.query('DROP FUNCTION protect_order_item_snapshot()');
    await runner.query('DROP FUNCTION protect_seller_order_snapshot()');
    await this.restoreDdlLimits(runner, limits);
  }

  private async setDdlLimits(runner: QueryRunner): Promise<{ lock_timeout: string; statement_timeout: string }> {
    if (!runner.isTransactionActive) throw new Error('M4 requires a migration transaction');
    const [previous] = await runner.query(
      "SELECT current_setting('lock_timeout') AS lock_timeout, current_setting('statement_timeout') AS statement_timeout",
    ) as Array<{ lock_timeout: string; statement_timeout: string }>;
    await runner.query("SELECT set_config('lock_timeout', $1, true), set_config('statement_timeout', $2, true)", ['5s', '60s']);
    return previous;
  }

  private async restoreDdlLimits(runner: QueryRunner, previous: { lock_timeout: string; statement_timeout: string }): Promise<void> {
    await runner.query("SELECT set_config('lock_timeout', $1, true), set_config('statement_timeout', $2, true)",
      [previous.lock_timeout, previous.statement_timeout]);
  }
}
