import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatePaymentAndOutboxFoundation1796300000000 implements MigrationInterface {
  name = 'CreatePaymentAndOutboxFoundation1796300000000';

  async up(runner: QueryRunner): Promise<void> {
    const limits = await this.setDdlLimits(runner);
    await runner.query(`ALTER TABLE parent_orders ADD CONSTRAINT uq_parent_payment_amount
      UNIQUE (id,currency,grand_total_amount)`);
    await runner.query(`CREATE TABLE payment_attempts (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      parent_order_id uuid NOT NULL,
      attempt_number integer NOT NULL CHECK (attempt_number > 0),
      provider varchar(64) NOT NULL CHECK (provider ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
      provider_idempotency_key varchar(160) NOT NULL CHECK (length(btrim(provider_idempotency_key)) > 0),
      provider_transaction_id varchar(160) CHECK (length(btrim(provider_transaction_id)) > 0),
      amount numeric(20,0) NOT NULL CHECK (amount >= 0),
      currency char(3) NOT NULL CHECK (currency = 'UZS'),
      status varchar(32) NOT NULL DEFAULT 'created',
      result_category varchar(64) CHECK (result_category ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
      resolved_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT chk_payment_attempt_status CHECK (status IN
        ('created','pending','processing','succeeded','failed','cancelled','unknown_reconciliation')),
      CONSTRAINT chk_payment_attempt_resolution CHECK (
        (status IN ('succeeded','failed','cancelled')) = (resolved_at IS NOT NULL)),
      CONSTRAINT uq_payment_attempt_number UNIQUE (parent_order_id,attempt_number),
      CONSTRAINT uq_payment_attempt_provider_key UNIQUE (provider,provider_idempotency_key),
      CONSTRAINT uq_payment_attempt_provider_transaction UNIQUE (provider,provider_transaction_id),
      CONSTRAINT uq_payment_attempt_provider_scope UNIQUE (id,provider),
      CONSTRAINT uq_payment_attempt_order_currency UNIQUE (id,parent_order_id,currency),
      CONSTRAINT fk_payment_attempt_parent_amount FOREIGN KEY (parent_order_id,currency,amount)
        REFERENCES parent_orders(id,currency,grand_total_amount) ON DELETE RESTRICT
    )`);
    await runner.query(`CREATE UNIQUE INDEX uq_payment_attempt_active_parent ON payment_attempts (parent_order_id)
      WHERE status IN ('created','pending','processing','unknown_reconciliation')`);

    await runner.query(`CREATE TABLE payment_allocations (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      payment_attempt_id uuid NOT NULL,
      parent_order_id uuid NOT NULL,
      seller_order_id uuid NOT NULL,
      seller_profile_id uuid NOT NULL,
      currency char(3) NOT NULL CHECK (currency = 'UZS'),
      items_amount numeric(20,0) NOT NULL CHECK (items_amount >= 0),
      delivery_amount numeric(20,0) NOT NULL CHECK (delivery_amount >= 0),
      tax_amount numeric(20,0) CHECK (tax_amount >= 0),
      total_amount numeric(20,0) NOT NULL CHECK (total_amount >= 0),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT chk_payment_allocation_total CHECK (total_amount = items_amount + delivery_amount + coalesce(tax_amount,0)),
      CONSTRAINT uq_payment_allocation_seller UNIQUE (payment_attempt_id,seller_order_id),
      CONSTRAINT fk_payment_allocation_attempt FOREIGN KEY (payment_attempt_id,parent_order_id,currency)
        REFERENCES payment_attempts(id,parent_order_id,currency) ON DELETE RESTRICT,
      CONSTRAINT fk_payment_allocation_seller FOREIGN KEY (seller_order_id,parent_order_id,seller_profile_id)
        REFERENCES seller_orders(id,parent_order_id,seller_profile_id) ON DELETE RESTRICT
    )`);
    await runner.query('CREATE INDEX idx_payment_allocation_parent ON payment_allocations (parent_order_id,seller_order_id)');

    await runner.query(`CREATE TABLE payment_provider_inbox (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      provider varchar(64) NOT NULL CHECK (provider ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
      provider_event_id varchar(160) NOT NULL CHECK (length(btrim(provider_event_id)) > 0),
      provider_transaction_id varchar(160) CHECK (length(btrim(provider_transaction_id)) > 0),
      payment_attempt_id uuid,
      event_type varchar(80) NOT NULL CHECK (event_type ~ '^[a-z][a-z0-9_.:-]{0,79}$'),
      payload_sha256 char(64) NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
      amount numeric(20,0) CHECK (amount >= 0),
      currency char(3),
      verified_at timestamptz NOT NULL,
      received_at timestamptz NOT NULL DEFAULT now(),
      status varchar(32) NOT NULL DEFAULT 'received',
      result_category varchar(64) CHECK (result_category ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
      processed_at timestamptz,
      CONSTRAINT chk_provider_inbox_currency CHECK (
        (amount IS NULL AND currency IS NULL) OR (amount IS NOT NULL AND currency ~ '^[A-Z]{3}$' AND currency IS NOT NULL)),
      CONSTRAINT chk_provider_inbox_status CHECK (status IN
        ('received','processing','processed','ignored','reconciliation_required')),
      CONSTRAINT chk_provider_inbox_processed CHECK ((status IN ('processed','ignored')) = (processed_at IS NOT NULL)),
      CONSTRAINT uq_provider_inbox_event UNIQUE (provider,provider_event_id),
      CONSTRAINT fk_provider_inbox_attempt FOREIGN KEY (payment_attempt_id,provider)
        REFERENCES payment_attempts(id,provider) ON DELETE RESTRICT
    )`);
    await runner.query(`CREATE INDEX idx_provider_inbox_pending ON payment_provider_inbox (received_at,id)
      WHERE status IN ('received','processing','reconciliation_required')`);

    await runner.query(`CREATE TABLE outbox_events (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      event_type varchar(80) NOT NULL CHECK (event_type ~ '^[a-z][a-z0-9_.-]{0,79}$'),
      aggregate_type varchar(64) NOT NULL CHECK (aggregate_type ~ '^[a-z][a-z0-9_.-]{0,63}$'),
      aggregate_id uuid NOT NULL,
      aggregate_version integer NOT NULL CHECK (aggregate_version > 0),
      idempotency_key varchar(255) NOT NULL CHECK (length(btrim(idempotency_key)) > 0),
      payload jsonb NOT NULL DEFAULT '{}'::jsonb,
      status varchar(16) NOT NULL DEFAULT 'ready',
      attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
      available_at timestamptz NOT NULL DEFAULT now(),
      next_retry_at timestamptz,
      lease_token uuid,
      lease_owner varchar(80) CHECK (lease_owner ~ '^[a-zA-Z0-9_.-]{1,80}$'),
      lease_until timestamptz,
      processed_at timestamptz,
      dead_letter_at timestamptz,
      error_category varchar(64) CHECK (error_category ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_outbox_idempotency UNIQUE (idempotency_key),
      CONSTRAINT chk_outbox_status CHECK (status IN ('ready','leased','processed','dead_letter')),
      CONSTRAINT chk_outbox_lease CHECK (
        (status = 'leased' AND lease_token IS NOT NULL AND lease_owner IS NOT NULL AND lease_until IS NOT NULL) OR
        (status <> 'leased' AND lease_token IS NULL AND lease_owner IS NULL AND lease_until IS NULL)),
      CONSTRAINT chk_outbox_processed CHECK ((status = 'processed') = (processed_at IS NOT NULL)),
      CONSTRAINT chk_outbox_dead_letter CHECK ((status = 'dead_letter') = (dead_letter_at IS NOT NULL)),
      CONSTRAINT chk_outbox_retry CHECK (next_retry_at IS NULL OR status = 'ready'),
      CONSTRAINT chk_outbox_payload CHECK (
        jsonb_typeof(payload) = 'object' AND payload - ARRAY['referenceId','correlationId'] = '{}'::jsonb
        AND (NOT payload ? 'referenceId' OR (jsonb_typeof(payload->'referenceId') = 'string'
          AND payload->>'referenceId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
        AND (NOT payload ? 'correlationId' OR (jsonb_typeof(payload->'correlationId') = 'string'
          AND payload->>'correlationId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')))
    )`);
    await runner.query(`CREATE INDEX idx_outbox_ready ON outbox_events (coalesce(next_retry_at,available_at),id)
      WHERE status = 'ready'`);
    await runner.query(`CREATE INDEX idx_outbox_expired_lease ON outbox_events (lease_until,id)
      WHERE status = 'leased'`);

    await runner.query(`CREATE FUNCTION protect_payment_attempt_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP <> 'UPDATE' THEN RAISE EXCEPTION 'payment history is immutable' USING ERRCODE='55000'; END IF;
      IF (to_jsonb(NEW) - ARRAY['status','result_category','resolved_at','updated_at','provider_transaction_id'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','result_category','resolved_at','updated_at','provider_transaction_id'])
        OR (OLD.provider_transaction_id IS NOT NULL AND NEW.provider_transaction_id IS DISTINCT FROM OLD.provider_transaction_id)
      THEN RAISE EXCEPTION 'payment attempt identity is immutable' USING ERRCODE='55000'; END IF;
      RETURN NEW;
    END $$`);
    await runner.query(`CREATE FUNCTION protect_provider_inbox_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP <> 'UPDATE' THEN RAISE EXCEPTION 'provider inbox history is immutable' USING ERRCODE='55000'; END IF;
      IF (to_jsonb(NEW) - ARRAY['status','result_category','processed_at','payment_attempt_id'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','result_category','processed_at','payment_attempt_id'])
        OR OLD.status IN ('processed','ignored')
        OR (OLD.payment_attempt_id IS NOT NULL AND NEW.payment_attempt_id IS DISTINCT FROM OLD.payment_attempt_id)
      THEN RAISE EXCEPTION 'provider inbox envelope is immutable' USING ERRCODE='55000'; END IF;
      RETURN NEW;
    END $$`);
    await runner.query(`CREATE FUNCTION protect_outbox_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP <> 'UPDATE' THEN RAISE EXCEPTION 'outbox history is immutable' USING ERRCODE='55000'; END IF;
      IF (to_jsonb(NEW) - ARRAY['status','attempts','next_retry_at','lease_token','lease_owner','lease_until',
          'processed_at','dead_letter_at','error_category'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','attempts','next_retry_at','lease_token','lease_owner','lease_until',
          'processed_at','dead_letter_at','error_category'])
        OR OLD.status IN ('processed','dead_letter') OR NEW.attempts < OLD.attempts
      THEN RAISE EXCEPTION 'outbox envelope and terminal result are immutable' USING ERRCODE='55000'; END IF;
      RETURN NEW;
    END $$`);
    await runner.query(`CREATE FUNCTION reject_payment_allocation_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      RAISE EXCEPTION 'payment allocations are immutable' USING ERRCODE='55000';
    END $$`);
    for (const [table, fn] of [
      ['payment_attempts','protect_payment_attempt_identity'], ['payment_provider_inbox','protect_provider_inbox_identity'],
      ['outbox_events','protect_outbox_identity'], ['payment_allocations','reject_payment_allocation_mutation'],
    ]) {
      await runner.query('CREATE TRIGGER protect_history BEFORE UPDATE OR DELETE ON ' + table +
        ' FOR EACH ROW EXECUTE FUNCTION ' + fn + '()');
      await runner.query('CREATE TRIGGER protect_history_truncate BEFORE TRUNCATE ON ' + table +
        ' FOR EACH STATEMENT EXECUTE FUNCTION ' + fn + '()');
    }
    await this.restoreDdlLimits(runner, limits);
  }

  async down(runner: QueryRunner): Promise<void> {
    const limits = await this.setDdlLimits(runner);
    await runner.query('LOCK TABLE payment_allocations,payment_provider_inbox,outbox_events,payment_attempts IN ACCESS EXCLUSIVE MODE');
    for (const table of ['payment_allocations','payment_provider_inbox','outbox_events','payment_attempts']) {
      if ((await runner.query('SELECT 1 FROM ' + table + ' LIMIT 1') as unknown[]).length) {
        throw new Error('M6 rollback refused: payment or outbox history exists');
      }
    }
    for (const table of ['payment_allocations','payment_provider_inbox','outbox_events','payment_attempts']) {
      await runner.query('DROP TABLE ' + table);
    }
    for (const fn of ['reject_payment_allocation_mutation','protect_outbox_identity','protect_provider_inbox_identity','protect_payment_attempt_identity']) {
      await runner.query('DROP FUNCTION ' + fn + '()');
    }
    await runner.query('ALTER TABLE parent_orders DROP CONSTRAINT uq_parent_payment_amount');
    await this.restoreDdlLimits(runner, limits);
  }

  private async setDdlLimits(runner: QueryRunner): Promise<{ lock_timeout: string; statement_timeout: string }> {
    if (!runner.isTransactionActive) throw new Error('M6 requires a migration transaction');
    const [previous] = await runner.query(
      "SELECT current_setting('lock_timeout') AS lock_timeout, current_setting('statement_timeout') AS statement_timeout",
    ) as Array<{ lock_timeout: string; statement_timeout: string }>;
    await runner.query("SELECT set_config('lock_timeout',$1,true),set_config('statement_timeout',$2,true)", ['5s','60s']);
    return previous;
  }

  private async restoreDdlLimits(runner: QueryRunner, previous: { lock_timeout: string; statement_timeout: string }): Promise<void> {
    await runner.query("SELECT set_config('lock_timeout',$1,true),set_config('statement_timeout',$2,true)",
      [previous.lock_timeout,previous.statement_timeout]);
  }
}
