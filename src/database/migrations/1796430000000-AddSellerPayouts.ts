import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSellerPayouts1796430000000 implements MigrationInterface {
  name = 'AddSellerPayouts1796430000000';
  async up(r: QueryRunner) {
    await r.query(`CREATE TABLE seller_payouts (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      seller_profile_id uuid NOT NULL REFERENCES seller_ledger_accounts(seller_profile_id) ON DELETE RESTRICT,
      request_key varchar(100) NOT NULL, amount numeric(20,0) NOT NULL CHECK(amount>0),
      fee numeric(20,0) NOT NULL CHECK(fee>=0 AND fee<amount), currency char(3) NOT NULL CHECK(currency='UZS'),
      policy_version varchar(64) NOT NULL, destination_reference varchar(160) NOT NULL,
      provider varchar(64) NOT NULL, provider_payout_id varchar(160),
      status varchar(16) NOT NULL CHECK(status IN ('requested','processing','succeeded','failed','cancelled')),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      UNIQUE(seller_profile_id,request_key), UNIQUE(provider,provider_payout_id), UNIQUE(id,seller_profile_id)
    )`);
    await r.query(`CREATE TABLE seller_ledger_movements (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), seller_profile_id uuid NOT NULL REFERENCES seller_ledger_accounts(seller_profile_id),
      seller_order_id uuid NOT NULL REFERENCES seller_orders(id), payout_id uuid,
      kind varchar(24) NOT NULL CHECK(kind IN ('release','reserve','paid','failed','cancelled','debt_offset')),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(id,seller_profile_id),
      FOREIGN KEY(payout_id,seller_profile_id) REFERENCES seller_payouts(id,seller_profile_id),
      FOREIGN KEY(seller_order_id,seller_profile_id) REFERENCES seller_orders(id,seller_profile_id),
      CHECK(kind NOT IN ('reserve','paid','failed','cancelled') OR payout_id IS NOT NULL)
    )`);
    await r.query(`CREATE FUNCTION protect_seller_payout() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Payout history is immutable'; END IF;
      IF (to_jsonb(NEW)-ARRAY['status','provider_payout_id','updated_at']) IS DISTINCT FROM
         (to_jsonb(OLD)-ARRAY['status','provider_payout_id','updated_at'])
        OR (OLD.provider_payout_id IS NOT NULL AND NEW.provider_payout_id IS DISTINCT FROM OLD.provider_payout_id)
        OR NOT ((OLD.status='requested' AND NEW.status IN ('processing','cancelled'))
          OR (OLD.status='processing' AND NEW.status IN ('processing','succeeded','failed','cancelled')))
      THEN RAISE EXCEPTION 'Invalid payout transition'; END IF;
      RETURN NEW; END $$`);
    await r.query('CREATE TRIGGER protect_payout_history BEFORE UPDATE OR DELETE ON seller_payouts FOR EACH ROW EXECUTE FUNCTION protect_seller_payout()');
    await r.query('CREATE TRIGGER protect_payout_truncate BEFORE TRUNCATE ON seller_payouts FOR EACH STATEMENT EXECUTE FUNCTION protect_seller_payout()');
    await r.query("CREATE UNIQUE INDEX uq_seller_release ON seller_ledger_movements(seller_order_id) WHERE kind='release'");
    await r.query("CREATE UNIQUE INDEX uq_payout_movement ON seller_ledger_movements(payout_id,seller_order_id,kind) WHERE payout_id IS NOT NULL");
    await r.query('ALTER TABLE seller_ledger_entries DISABLE TRIGGER protect_ledger_history');
    await r.query('ALTER TABLE seller_ledger_entries DROP CONSTRAINT seller_ledger_entries_bucket_check, DROP CONSTRAINT seller_ledger_entries_calculation_id_key, ALTER COLUMN calculation_id DROP NOT NULL');
    await r.query(`ALTER TABLE seller_ledger_entries ADD COLUMN movement_id uuid,
      ADD CONSTRAINT ledger_entry_source CHECK((calculation_id IS NULL) <> (movement_id IS NULL)),
      ADD CONSTRAINT ledger_entry_bucket CHECK(bucket IN ('pending','available','reserved','paid_out','payout_fee','debt')),
      ADD CONSTRAINT ledger_entry_calculation_bucket UNIQUE(calculation_id,bucket),
      ADD CONSTRAINT ledger_entry_movement_bucket UNIQUE(movement_id,bucket),
      ADD CONSTRAINT ledger_entry_movement_scope FOREIGN KEY(movement_id,seller_profile_id)
        REFERENCES seller_ledger_movements(id,seller_profile_id) ON DELETE RESTRICT`);
    await r.query('ALTER TABLE seller_ledger_entries ENABLE TRIGGER protect_ledger_history');
    for (const operation of ['UPDATE OR DELETE','TRUNCATE']) {
      await r.query('CREATE TRIGGER protect_movement_' + (operation==='TRUNCATE' ? 'truncate' : 'history') +
        ' BEFORE ' + operation + ' ON seller_ledger_movements FOR EACH ' +
        (operation==='TRUNCATE' ? 'STATEMENT' : 'ROW') + ' EXECUTE FUNCTION protect_seller_ledger()');
    }
  }
  async down(r: QueryRunner) {
    const rows = await r.query('SELECT 1 FROM seller_ledger_movements UNION ALL SELECT 1 FROM seller_payouts LIMIT 1') as unknown[];
    if (rows.length) throw new Error('Seller payout history exists');
    await r.query('ALTER TABLE seller_ledger_entries DROP CONSTRAINT ledger_entry_movement_scope, DROP CONSTRAINT ledger_entry_source, DROP CONSTRAINT ledger_entry_bucket, DROP CONSTRAINT ledger_entry_calculation_bucket, DROP CONSTRAINT ledger_entry_movement_bucket, DROP COLUMN movement_id, ALTER COLUMN calculation_id SET NOT NULL, ADD UNIQUE(calculation_id), ADD CHECK(bucket=\'pending\')');
    await r.query('DROP TABLE seller_ledger_movements, seller_payouts');
    await r.query('DROP FUNCTION protect_seller_payout()');
  }
}
