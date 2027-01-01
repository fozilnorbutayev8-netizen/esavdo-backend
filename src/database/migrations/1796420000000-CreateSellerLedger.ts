import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateSellerLedger1796420000000 implements MigrationInterface {
  name = 'CreateSellerLedger1796420000000';
  async up(r: QueryRunner) {
    await r.query(`CREATE TABLE seller_ledger_accounts (
      seller_profile_id uuid PRIMARY KEY REFERENCES seller_profiles(id) ON DELETE RESTRICT,
      currency char(3) NOT NULL DEFAULT 'UZS' CHECK(currency='UZS'), created_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )`);
    await r.query(`CREATE TABLE seller_ledger_calculations (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), parent_order_id uuid NOT NULL, seller_order_id uuid NOT NULL,
      seller_profile_id uuid NOT NULL REFERENCES seller_ledger_accounts(seller_profile_id) ON DELETE RESTRICT,
      payment_attempt_id uuid NOT NULL, refund_id uuid UNIQUE REFERENCES refunds(id) ON DELETE RESTRICT,
      kind varchar(24) NOT NULL CHECK(kind IN ('earning','refund_reversal')),
      policy_version varchar(64) NOT NULL CHECK(length(btrim(policy_version))>0),
      commission_policy_version varchar(64) NOT NULL, commission_rate_bps integer NOT NULL CHECK(commission_rate_bps BETWEEN 0 AND 10000),
      source_amount numeric(20,0) NOT NULL CHECK(source_amount>=0), seller_amount numeric(20,0) NOT NULL CHECK(seller_amount>=0),
      commission_amount numeric(20,0) NOT NULL CHECK(commission_amount>=0), excluded_amount numeric(20,0) NOT NULL CHECK(excluded_amount>=0),
      breakdown jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CHECK(source_amount=seller_amount+commission_amount+excluded_amount),
      CHECK((kind='refund_reversal')=(refund_id IS NOT NULL)), UNIQUE(id,seller_profile_id),
      FOREIGN KEY(seller_order_id,parent_order_id,seller_profile_id) REFERENCES seller_orders(id,parent_order_id,seller_profile_id) ON DELETE RESTRICT,
      FOREIGN KEY(payment_attempt_id,seller_order_id) REFERENCES payment_allocations(payment_attempt_id,seller_order_id) ON DELETE RESTRICT
    )`);
    await r.query("CREATE UNIQUE INDEX uq_seller_ledger_earning ON seller_ledger_calculations(seller_order_id) WHERE kind='earning'");
    await r.query(`CREATE TABLE seller_ledger_entries (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), seller_profile_id uuid NOT NULL REFERENCES seller_ledger_accounts(seller_profile_id) ON DELETE RESTRICT,
      calculation_id uuid NOT NULL UNIQUE, bucket varchar(16) NOT NULL CHECK(bucket='pending'),
      direction varchar(8) NOT NULL CHECK(direction IN ('credit','debit')), amount numeric(20,0) NOT NULL CHECK(amount>=0),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      FOREIGN KEY(calculation_id,seller_profile_id) REFERENCES seller_ledger_calculations(id,seller_profile_id) ON DELETE RESTRICT
    )`);
    await r.query('CREATE INDEX idx_seller_ledger_entries ON seller_ledger_entries(seller_profile_id,created_at,id)');
    await r.query(`CREATE FUNCTION protect_seller_ledger() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      RAISE EXCEPTION 'seller ledger history is immutable'; END $$`);
    for (const table of ['seller_ledger_accounts','seller_ledger_calculations','seller_ledger_entries']) {
      await r.query('CREATE TRIGGER protect_ledger_history BEFORE UPDATE OR DELETE ON ' + table + ' FOR EACH ROW EXECUTE FUNCTION protect_seller_ledger()');
      await r.query('CREATE TRIGGER protect_ledger_truncate BEFORE TRUNCATE ON ' + table + ' FOR EACH STATEMENT EXECUTE FUNCTION protect_seller_ledger()');
    }
  }
  async down(r: QueryRunner) {
    for (const table of ['seller_ledger_entries','seller_ledger_calculations','seller_ledger_accounts']) {
      if ((await r.query('SELECT 1 FROM ' + table + ' LIMIT 1') as unknown[]).length) throw new Error('Seller ledger history exists');
    }
    await r.query('DROP TABLE seller_ledger_entries,seller_ledger_calculations,seller_ledger_accounts');
    await r.query('DROP FUNCTION protect_seller_ledger()');
  }
}
