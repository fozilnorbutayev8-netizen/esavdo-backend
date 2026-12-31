import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCheckoutQuoteEvidence1796260000000 implements MigrationInterface {
  name = 'CreateCheckoutQuoteEvidence1796260000000';

  async up(runner: QueryRunner): Promise<void> {
    const limits = await this.setDdlLimits(runner);
    await runner.query(`CREATE TABLE checkout_quotes (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      buyer_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      cart_fingerprint varchar(128) NOT NULL CHECK (length(btrim(cart_fingerprint)) > 0),
      currency char(3) NOT NULL CHECK (currency = 'UZS'),
      calculation_version varchar(64) NOT NULL CHECK (length(btrim(calculation_version)) > 0),
      payload_hash varchar(128) NOT NULL CHECK (length(btrim(payload_hash)) > 0),
      delivery_address_snapshot jsonb NOT NULL,
      items_subtotal_amount numeric(20,0) NOT NULL CHECK (items_subtotal_amount >= 0),
      discount_amount numeric(20,0) NOT NULL CHECK (discount_amount >= 0),
      delivery_amount numeric(20,0) NOT NULL CHECK (delivery_amount >= 0),
      tax_amount numeric(20,0) CHECK (tax_amount >= 0),
      grand_total_amount numeric(20,0) NOT NULL,
      creation_transaction varchar(20) NOT NULL DEFAULT pg_current_xact_id()::text,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      CONSTRAINT chk_quote_expiry CHECK (expires_at > created_at),
      CONSTRAINT chk_quote_total CHECK (grand_total_amount = items_subtotal_amount + delivery_amount + coalesce(tax_amount, 0)),
      CONSTRAINT uq_quote_buyer UNIQUE (id, buyer_user_id),
      CONSTRAINT uq_quote_buyer_hash UNIQUE (id, buyer_user_id, payload_hash)
    )`);
    await runner.query('CREATE INDEX idx_quote_buyer_created ON checkout_quotes (buyer_user_id, created_at DESC)');
    await runner.query('CREATE INDEX idx_quote_expiry ON checkout_quotes (expires_at)');

    await runner.query(`CREATE TABLE checkout_quote_items (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      quote_id uuid NOT NULL,
      buyer_user_id uuid NOT NULL,
      cart_item_id uuid NOT NULL,
      product_id uuid NOT NULL,
      variant_id uuid NOT NULL,
      seller_profile_id uuid NOT NULL,
      requested_quantity integer NOT NULL CHECK (requested_quantity > 0),
      is_available boolean NOT NULL,
      unavailable_reason varchar(64),
      product_name_snapshot varchar(255) NOT NULL,
      variant_name_snapshot varchar(150) NOT NULL,
      sku_snapshot varchar(40) NOT NULL,
      attributes_snapshot jsonb NOT NULL,
      old_unit_price numeric(20,0) CHECK (old_unit_price >= 0),
      current_unit_price numeric(20,0) CHECK (current_unit_price >= 0),
      marketplace_discount_amount numeric(20,0) NOT NULL CHECK (marketplace_discount_amount >= 0),
      seller_discount_amount numeric(20,0) NOT NULL CHECK (seller_discount_amount >= 0),
      discount_inputs_snapshot jsonb NOT NULL,
      gross_line_amount numeric(20,0) NOT NULL CHECK (gross_line_amount >= 0),
      net_line_amount numeric(20,0) NOT NULL CHECK (net_line_amount >= 0),
      CONSTRAINT chk_quote_item_availability CHECK (
        (is_available AND unavailable_reason IS NULL AND current_unit_price IS NOT NULL) OR
        (NOT is_available AND unavailable_reason IS NOT NULL AND length(btrim(unavailable_reason)) > 0)),
      CONSTRAINT chk_quote_item_net CHECK (
        (NOT is_available OR gross_line_amount = current_unit_price * requested_quantity) AND
        net_line_amount = gross_line_amount - marketplace_discount_amount - seller_discount_amount),
      CONSTRAINT uq_quote_item_scope UNIQUE (id, quote_id, seller_profile_id),
      CONSTRAINT uq_quote_item_quote UNIQUE (id, quote_id),
      CONSTRAINT uq_quote_item_price UNIQUE (id, quote_id, is_available, current_unit_price),
      CONSTRAINT uq_quote_cart_item UNIQUE (quote_id, cart_item_id),
      CONSTRAINT fk_quote_item_buyer FOREIGN KEY (quote_id, buyer_user_id)
        REFERENCES checkout_quotes(id, buyer_user_id) ON DELETE RESTRICT,
      CONSTRAINT fk_quote_item_product FOREIGN KEY (product_id, seller_profile_id)
        REFERENCES products(id, seller_id) ON DELETE RESTRICT,
      CONSTRAINT fk_quote_item_variant FOREIGN KEY (variant_id, product_id)
        REFERENCES product_variants(id, product_id) ON DELETE RESTRICT
    )`);

    await runner.query(`CREATE TABLE checkout_quote_shipments (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      quote_id uuid NOT NULL,
      buyer_user_id uuid NOT NULL,
      seller_profile_id uuid NOT NULL,
      warehouse_id uuid NOT NULL,
      delivery_mode varchar(32) NOT NULL CHECK (delivery_mode IN ('marketplace_courier','seller_delivery')),
      road_distance_m integer NOT NULL CHECK (road_distance_m >= 0),
      eta_value numeric(12,3) NOT NULL CHECK (eta_value >= 0),
      eta_unit varchar(32) NOT NULL CHECK (length(btrim(eta_unit)) > 0),
      route_provider varchar(100) NOT NULL CHECK (length(btrim(route_provider)) > 0),
      route_reference varchar(255),
      route_version varchar(100),
      route_calculated_at timestamptz NOT NULL,
      tariff_id varchar(100) NOT NULL CHECK (length(btrim(tariff_id)) > 0),
      tariff_version varchar(100) NOT NULL CHECK (length(btrim(tariff_version)) > 0),
      tariff_inputs_snapshot jsonb NOT NULL,
      delivery_fee numeric(20,0) NOT NULL CHECK (delivery_fee >= 0),
      destination_snapshot jsonb NOT NULL,
      CONSTRAINT uq_quote_shipment_scope UNIQUE (id, quote_id, seller_profile_id),
      CONSTRAINT uq_quote_shipment_quote UNIQUE (id, quote_id),
      CONSTRAINT fk_quote_shipment_buyer FOREIGN KEY (quote_id, buyer_user_id)
        REFERENCES checkout_quotes(id, buyer_user_id) ON DELETE RESTRICT,
      CONSTRAINT fk_quote_shipment_warehouse FOREIGN KEY (warehouse_id, seller_profile_id)
        REFERENCES warehouses(id, seller_id) ON DELETE RESTRICT
    )`);
    await runner.query(`CREATE TABLE checkout_quote_shipment_items (
      quote_shipment_id uuid NOT NULL,
      quote_item_id uuid NOT NULL,
      quote_id uuid NOT NULL,
      seller_profile_id uuid NOT NULL,
      quantity integer NOT NULL CHECK (quantity > 0),
      PRIMARY KEY (quote_shipment_id, quote_item_id),
      CONSTRAINT fk_quote_allocation_shipment FOREIGN KEY (quote_shipment_id, quote_id, seller_profile_id)
        REFERENCES checkout_quote_shipments(id, quote_id, seller_profile_id) ON DELETE RESTRICT,
      CONSTRAINT fk_quote_allocation_item FOREIGN KEY (quote_item_id, quote_id, seller_profile_id)
        REFERENCES checkout_quote_items(id, quote_id, seller_profile_id) ON DELETE RESTRICT
    )`);
    await runner.query(`CREATE TABLE checkout_consents (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      quote_id uuid NOT NULL,
      buyer_user_id uuid NOT NULL,
      quote_hash varchar(128) NOT NULL,
      consent_hash varchar(128) NOT NULL CHECK (length(btrim(consent_hash)) > 0),
      accepted_shipment_plan jsonb NOT NULL,
      accepted_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_consent_scope UNIQUE (id, quote_id, buyer_user_id),
      CONSTRAINT fk_consent_quote_hash FOREIGN KEY (quote_id, buyer_user_id, quote_hash)
        REFERENCES checkout_quotes(id, buyer_user_id, payload_hash) ON DELETE RESTRICT
    )`);
    await runner.query(`CREATE TABLE checkout_consent_items (
      consent_id uuid NOT NULL,
      quote_id uuid NOT NULL,
      buyer_user_id uuid NOT NULL,
      quote_item_id uuid NOT NULL,
      selected boolean NOT NULL,
      accepted_unit_price numeric(20,0),
      PRIMARY KEY (consent_id, quote_item_id),
      CONSTRAINT chk_consent_item_price CHECK (
        (selected AND accepted_unit_price IS NOT NULL AND accepted_unit_price >= 0) OR
        (NOT selected AND accepted_unit_price IS NULL)),
      CONSTRAINT fk_consent_item_consent FOREIGN KEY (consent_id, quote_id, buyer_user_id)
        REFERENCES checkout_consents(id, quote_id, buyer_user_id) ON DELETE RESTRICT,
      CONSTRAINT fk_consent_item_quote FOREIGN KEY (quote_item_id, quote_id)
        REFERENCES checkout_quote_items(id, quote_id) ON DELETE RESTRICT,
      CONSTRAINT fk_consent_item_accepted_price FOREIGN KEY (quote_item_id, quote_id, selected, accepted_unit_price)
        REFERENCES checkout_quote_items(id, quote_id, is_available, current_unit_price) ON DELETE RESTRICT
    )`);
    await runner.query(`CREATE FUNCTION reject_checkout_evidence_mutation() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN
        RAISE EXCEPTION 'checkout evidence is immutable' USING ERRCODE = '55000';
      END $$`);
    for (const table of this.tables) {
      await runner.query(`CREATE TRIGGER immutable_checkout_evidence BEFORE UPDATE OR DELETE ON ${table}
        FOR EACH ROW EXECUTE FUNCTION reject_checkout_evidence_mutation()`);
      await runner.query(`CREATE TRIGGER immutable_checkout_evidence_truncate BEFORE TRUNCATE ON ${table}
        FOR EACH STATEMENT EXECUTE FUNCTION reject_checkout_evidence_mutation()`);
    }
    // Record the top-level transaction even when a caller uses a savepoint.
    await runner.query(`CREATE FUNCTION stamp_checkout_quote_transaction() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN
        NEW.creation_transaction := pg_current_xact_id()::text;
        RETURN NEW;
      END $$`);
    await runner.query(`CREATE TRIGGER stamp_quote_transaction BEFORE INSERT ON checkout_quotes
      FOR EACH ROW EXECUTE FUNCTION stamp_checkout_quote_transaction()`);
    // Quote children must be inserted in the quote's creation transaction.
    // Consent can be recorded later, against the completed immutable quote.
    await runner.query(`CREATE FUNCTION require_checkout_quote_creation_transaction() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM checkout_quotes WHERE id = NEW.quote_id AND creation_transaction = pg_current_xact_id()::text
        ) OR EXISTS (SELECT 1 FROM checkout_consents WHERE quote_id = NEW.quote_id) THEN
          RAISE EXCEPTION 'quote children must be created with the quote' USING ERRCODE = '55000';
        END IF;
        RETURN NEW;
      END $$`);
    for (const table of ['checkout_quote_items', 'checkout_quote_shipments', 'checkout_quote_shipment_items']) {
      await runner.query(`CREATE TRIGGER lock_quote_evidence BEFORE INSERT ON ${table}
        FOR EACH ROW EXECUTE FUNCTION require_checkout_quote_creation_transaction()`);
    }
    await runner.query(`CREATE FUNCTION check_checkout_consent_choices() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM checkout_quote_items WHERE quote_id = NEW.quote_id)
          OR EXISTS (
            SELECT 1 FROM checkout_quote_items qi WHERE qi.quote_id = NEW.quote_id
            AND NOT EXISTS (SELECT 1 FROM checkout_consent_items ci
              WHERE ci.consent_id = NEW.id AND ci.quote_item_id = qi.id)
          ) THEN
          RAISE EXCEPTION 'consent must record every quote item'
            USING ERRCODE = '23514', CONSTRAINT = 'chk_consent_all_quote_items';
        END IF;
        IF jsonb_typeof(NEW.accepted_shipment_plan) <> 'array' THEN
          RAISE EXCEPTION 'accepted shipment plan must be an array'
            USING ERRCODE = '23514', CONSTRAINT = 'chk_consent_shipment_plan';
        END IF;
        IF EXISTS (
          SELECT 1 FROM checkout_consent_items ci
          JOIN checkout_quote_items qi ON qi.id = ci.quote_item_id
          WHERE ci.consent_id = NEW.id AND ci.selected
          AND qi.requested_quantity <> coalesce((
            SELECT sum(a.quantity) FROM checkout_quote_shipment_items a
            WHERE a.quote_item_id = qi.id AND a.quote_id = NEW.quote_id
          ), 0)
        ) OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(NEW.accepted_shipment_plan) e
          WHERE NOT EXISTS (
            SELECT 1 FROM checkout_quote_shipments s
            WHERE s.quote_id = NEW.quote_id AND s.id::text = e->>'quoteShipmentId'
              AND s.delivery_fee::text = e->>'deliveryFee'
              AND EXISTS (
                SELECT 1 FROM checkout_quote_shipment_items a
                JOIN checkout_consent_items ci ON ci.quote_item_id = a.quote_item_id
                WHERE a.quote_shipment_id = s.id AND ci.consent_id = NEW.id AND ci.selected
              )
          )
        ) OR EXISTS (
          SELECT 1 FROM checkout_quote_shipment_items a
          JOIN checkout_consent_items ci ON ci.quote_item_id = a.quote_item_id
          WHERE ci.consent_id = NEW.id AND ci.selected AND NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements(NEW.accepted_shipment_plan) e
            WHERE e->>'quoteShipmentId' = a.quote_shipment_id::text
          )
        ) OR (SELECT count(*) FROM jsonb_array_elements(NEW.accepted_shipment_plan)) <>
          (SELECT count(DISTINCT e->>'quoteShipmentId') FROM jsonb_array_elements(NEW.accepted_shipment_plan) e)
        THEN
          RAISE EXCEPTION 'accepted shipment plan does not match selected quote allocations'
            USING ERRCODE = '23514', CONSTRAINT = 'chk_consent_shipment_plan';
        END IF;
        RETURN NEW;
      END $$`);
    await runner.query(`CREATE CONSTRAINT TRIGGER consent_all_quote_items
      AFTER INSERT ON checkout_consents DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION check_checkout_consent_choices()`);
    await this.restoreDdlLimits(runner, limits);
  }

  async down(runner: QueryRunner): Promise<void> {
    const limits = await this.setDdlLimits(runner);
    // Prevent inserts racing the history check. Never remove persisted evidence.
    await runner.query(`LOCK TABLE ${this.tables.join(', ')} IN ACCESS EXCLUSIVE MODE`);
    for (const table of this.tables) {
      const rows = await runner.query(`SELECT 1 FROM ${table} LIMIT 1`) as unknown[];
      if (rows.length) throw new Error('M2 rollback refused: checkout evidence exists');
    }
    for (const table of [...this.tables].reverse()) await runner.query(`DROP TABLE ${table}`);
    await runner.query('DROP FUNCTION check_checkout_consent_choices()');
    await runner.query('DROP FUNCTION require_checkout_quote_creation_transaction()');
    await runner.query('DROP FUNCTION stamp_checkout_quote_transaction()');
    await runner.query('DROP FUNCTION reject_checkout_evidence_mutation()');
    await this.restoreDdlLimits(runner, limits);
  }

  private readonly tables = [
    'checkout_quotes', 'checkout_quote_items', 'checkout_quote_shipments',
    'checkout_quote_shipment_items', 'checkout_consents', 'checkout_consent_items',
  ];

  private async setDdlLimits(runner: QueryRunner): Promise<{ lock_timeout: string; statement_timeout: string }> {
    if (!runner.isTransactionActive) throw new Error('M2 requires a migration transaction');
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
