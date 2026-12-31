import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCheckoutClaimsAndParentOrders1796270000000 implements MigrationInterface {
  name = 'CreateCheckoutClaimsAndParentOrders1796270000000';

  async up(runner: QueryRunner): Promise<void> {
    const limits = await this.setDdlLimits(runner);
    await runner.query(`ALTER TABLE checkout_consents ADD CONSTRAINT uq_consent_scope_hash
      UNIQUE (id, quote_id, buyer_user_id, consent_hash)`);
    await runner.query(`CREATE TABLE checkout_claims (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      buyer_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      idempotency_key varchar(255) NOT NULL,
      request_hash varchar(128) NOT NULL,
      parent_order_id uuid NOT NULL,
      state varchar(16) NOT NULL DEFAULT 'processing',
      result_version integer NOT NULL DEFAULT 1,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      completed_at timestamptz,
      CONSTRAINT chk_checkout_claim_key CHECK (length(btrim(idempotency_key)) > 0),
      CONSTRAINT chk_checkout_claim_hash CHECK (length(btrim(request_hash)) > 0),
      CONSTRAINT chk_checkout_claim_state CHECK (state IN ('processing','completed')),
      CONSTRAINT chk_checkout_claim_completion CHECK ((state = 'completed') = (completed_at IS NOT NULL)),
      CONSTRAINT chk_checkout_claim_version CHECK (result_version > 0),
      CONSTRAINT uq_checkout_claim_key UNIQUE (buyer_user_id, idempotency_key),
      CONSTRAINT uq_checkout_claim_order UNIQUE (parent_order_id),
      CONSTRAINT uq_checkout_claim_buyer UNIQUE (id, buyer_user_id),
      CONSTRAINT uq_checkout_claim_order_buyer UNIQUE (parent_order_id, buyer_user_id),
      CONSTRAINT uq_checkout_claim_pair UNIQUE (id, buyer_user_id, parent_order_id)
    )`);
    await runner.query(`CREATE TABLE parent_orders (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      public_order_number varchar(64) NOT NULL,
      buyer_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      checkout_claim_id uuid NOT NULL,
      currency char(3) NOT NULL CHECK (currency = 'UZS'),
      order_status varchar(32) NOT NULL DEFAULT 'awaiting_payment',
      payment_status varchar(32) NOT NULL DEFAULT 'pending',
      items_subtotal_amount numeric(20,0) NOT NULL CHECK (items_subtotal_amount >= 0),
      discount_amount numeric(20,0) NOT NULL CHECK (discount_amount >= 0),
      delivery_amount numeric(20,0) NOT NULL CHECK (delivery_amount >= 0),
      tax_amount numeric(20,0) CHECK (tax_amount >= 0),
      grand_total_amount numeric(20,0) NOT NULL CHECK (grand_total_amount >= 0),
      accepted_quote_id uuid NOT NULL,
      accepted_consent_id uuid NOT NULL,
      accepted_quote_hash varchar(128) NOT NULL,
      accepted_consent_hash varchar(128) NOT NULL,
      delivery_address_snapshot jsonb NOT NULL,
      payment_expires_at timestamptz NOT NULL DEFAULT (now() + interval '15 minutes'),
      paid_at timestamptz,
      version integer NOT NULL DEFAULT 1,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT chk_parent_order_number CHECK (length(btrim(public_order_number)) > 0),
      CONSTRAINT chk_parent_order_status CHECK (order_status IN
        ('awaiting_payment','cancelled','completed','partially_completed','partially_cancelled','in_progress')),
      CONSTRAINT chk_parent_payment_status CHECK (payment_status IN
        ('pending','processing','paid','failed','expired','partially_refunded','refunded','reconciliation_required')),
      CONSTRAINT chk_parent_order_total CHECK
        (grand_total_amount = items_subtotal_amount + delivery_amount + coalesce(tax_amount, 0)),
      CONSTRAINT chk_parent_order_deadline CHECK (payment_expires_at = created_at + interval '15 minutes'),
      CONSTRAINT chk_parent_order_version CHECK (version > 0),
      CONSTRAINT uq_parent_order_number UNIQUE (public_order_number),
      CONSTRAINT uq_parent_order_claim UNIQUE (checkout_claim_id),
      CONSTRAINT uq_parent_order_buyer UNIQUE (id, buyer_user_id),
      CONSTRAINT uq_parent_order_pair UNIQUE (id, buyer_user_id, checkout_claim_id),
      CONSTRAINT fk_parent_order_claim FOREIGN KEY (checkout_claim_id, buyer_user_id, id)
        REFERENCES checkout_claims(id, buyer_user_id, parent_order_id)
        ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
      CONSTRAINT fk_parent_order_quote FOREIGN KEY (accepted_quote_id, buyer_user_id, accepted_quote_hash)
        REFERENCES checkout_quotes(id, buyer_user_id, payload_hash) ON DELETE RESTRICT,
      CONSTRAINT fk_parent_order_consent FOREIGN KEY
        (accepted_consent_id, accepted_quote_id, buyer_user_id, accepted_consent_hash)
        REFERENCES checkout_consents(id, quote_id, buyer_user_id, consent_hash) ON DELETE RESTRICT
    )`);
    await runner.query(`ALTER TABLE checkout_claims ADD CONSTRAINT fk_checkout_claim_parent
      FOREIGN KEY (parent_order_id, buyer_user_id, id)
      REFERENCES parent_orders(id, buyer_user_id, checkout_claim_id)
      ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED`);
    await runner.query('CREATE INDEX idx_parent_order_buyer_created ON parent_orders (buyer_user_id, created_at DESC)');
    await runner.query('CREATE INDEX idx_parent_order_status_created ON parent_orders (order_status, created_at)');

    await runner.query(`CREATE TABLE order_operation_claims (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      operation_type varchar(32) NOT NULL,
      scope_id uuid NOT NULL,
      operation_key varchar(255) NOT NULL,
      request_hash varchar(128) NOT NULL,
      state varchar(16) NOT NULL DEFAULT 'processing',
      result_reference uuid,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      completed_at timestamptz,
      CONSTRAINT chk_operation_claim_type CHECK (operation_type IN
        ('provider_event','seller_command','reservation_transition','expiry_job')),
      CONSTRAINT chk_operation_claim_key CHECK (length(btrim(operation_key)) > 0),
      CONSTRAINT chk_operation_claim_hash CHECK (length(btrim(request_hash)) > 0),
      CONSTRAINT chk_operation_claim_state CHECK (state IN ('processing','completed')),
      CONSTRAINT chk_operation_claim_completion CHECK ((state = 'completed') = (completed_at IS NOT NULL)),
      CONSTRAINT chk_operation_claim_result CHECK (state = 'completed' OR result_reference IS NULL),
      CONSTRAINT uq_operation_claim_key UNIQUE (operation_type, scope_id, operation_key)
    )`);
    await runner.query(`CREATE FUNCTION protect_checkout_claim() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP <> 'UPDATE' THEN
        RAISE EXCEPTION 'claim history is immutable' USING ERRCODE = '55000';
      END IF;
      IF (to_jsonb(NEW) - ARRAY['state','completed_at','updated_at','result_reference']) IS DISTINCT FROM
         (to_jsonb(OLD) - ARRAY['state','completed_at','updated_at','result_reference'])
         OR OLD.state = 'completed'
         OR (NEW.state = 'processing' AND NEW.completed_at IS NOT NULL) THEN
        RAISE EXCEPTION 'claim identity and completed results are immutable' USING ERRCODE = '55000';
      END IF;
      RETURN NEW;
    END $$`);
    await runner.query(`CREATE FUNCTION protect_parent_order() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP <> 'UPDATE' THEN
        RAISE EXCEPTION 'parent order history is immutable' USING ERRCODE = '55000';
      END IF;
      IF (to_jsonb(NEW) - ARRAY['order_status','payment_status','paid_at','version','updated_at']) IS DISTINCT FROM
         (to_jsonb(OLD) - ARRAY['order_status','payment_status','paid_at','version','updated_at'])
         OR (OLD.paid_at IS NOT NULL AND NEW.paid_at IS DISTINCT FROM OLD.paid_at) THEN
        RAISE EXCEPTION 'parent order snapshot is immutable' USING ERRCODE = '55000';
      END IF;
      RETURN NEW;
    END $$`);
    await runner.query(`CREATE FUNCTION check_parent_order_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      quote_row checkout_quotes%ROWTYPE;
      consent_row checkout_consents%ROWTYPE;
      item_count bigint;
      item_total numeric;
      discount_total numeric;
      delivery_total numeric;
    BEGIN
      SELECT * INTO STRICT quote_row FROM checkout_quotes WHERE id = NEW.accepted_quote_id;
      SELECT * INTO STRICT consent_row FROM checkout_consents WHERE id = NEW.accepted_consent_id;
      IF NEW.created_at < quote_row.created_at OR NEW.created_at >= quote_row.expires_at
        OR NEW.created_at < consent_row.accepted_at
        OR NEW.delivery_address_snapshot IS DISTINCT FROM quote_row.delivery_address_snapshot
      THEN
        RAISE EXCEPTION 'order evidence is expired or mismatched'
          USING ERRCODE = '23514', CONSTRAINT = 'chk_parent_order_evidence';
      END IF;
      SELECT count(*), coalesce(sum(qi.net_line_amount), 0),
        coalesce(sum(qi.marketplace_discount_amount + qi.seller_discount_amount), 0)
      INTO item_count, item_total, discount_total
      FROM checkout_consent_items ci JOIN checkout_quote_items qi ON qi.id = ci.quote_item_id
      WHERE ci.consent_id = NEW.accepted_consent_id AND ci.selected;
      SELECT coalesce(sum(s.delivery_fee), 0) INTO delivery_total
      FROM checkout_quote_shipments s WHERE s.quote_id = NEW.accepted_quote_id
        AND EXISTS (
          SELECT 1 FROM checkout_quote_shipment_items a
          JOIN checkout_consent_items ci ON ci.quote_item_id = a.quote_item_id
          WHERE a.quote_shipment_id = s.id AND ci.consent_id = NEW.accepted_consent_id AND ci.selected
        );
      IF item_count = 0 OR NEW.items_subtotal_amount <> item_total
        OR NEW.discount_amount <> discount_total OR NEW.delivery_amount <> delivery_total
      THEN
        RAISE EXCEPTION 'order totals do not match accepted evidence'
          USING ERRCODE = '23514', CONSTRAINT = 'chk_parent_order_evidence_totals';
      END IF;
      RETURN NEW;
    END $$`);
    await runner.query(`CREATE CONSTRAINT TRIGGER parent_order_evidence AFTER INSERT ON parent_orders
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_parent_order_evidence()`);
    for (const table of ['checkout_claims', 'order_operation_claims', 'parent_orders']) {
      const fn = table === 'parent_orders' ? 'protect_parent_order' : 'protect_checkout_claim';
      await runner.query(`CREATE TRIGGER protect_history BEFORE UPDATE OR DELETE ON ${table}
        FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
      await runner.query(`CREATE TRIGGER protect_history_truncate BEFORE TRUNCATE ON ${table}
        FOR EACH STATEMENT EXECUTE FUNCTION ${fn}()`);
    }
    await this.restoreDdlLimits(runner, limits);
  }

  async down(runner: QueryRunner): Promise<void> {
    const limits = await this.setDdlLimits(runner);
    await runner.query('LOCK TABLE checkout_claims, parent_orders, order_operation_claims IN ACCESS EXCLUSIVE MODE');
    for (const table of ['checkout_claims', 'parent_orders', 'order_operation_claims']) {
      if ((await runner.query(`SELECT 1 FROM ${table} LIMIT 1`) as unknown[]).length) {
        throw new Error('M3 rollback refused: order or claim history exists');
      }
    }
    await runner.query('ALTER TABLE checkout_claims DROP CONSTRAINT fk_checkout_claim_parent');
    await runner.query('DROP TABLE parent_orders');
    await runner.query('DROP TABLE checkout_claims');
    await runner.query('DROP TABLE order_operation_claims');
    await runner.query('DROP FUNCTION protect_parent_order()');
    await runner.query('DROP FUNCTION check_parent_order_evidence()');
    await runner.query('DROP FUNCTION protect_checkout_claim()');
    await runner.query('ALTER TABLE checkout_consents DROP CONSTRAINT uq_consent_scope_hash');
    await this.restoreDdlLimits(runner, limits);
  }

  private async setDdlLimits(runner: QueryRunner): Promise<{ lock_timeout: string; statement_timeout: string }> {
    if (!runner.isTransactionActive) throw new Error('M3 requires a migration transaction');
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
