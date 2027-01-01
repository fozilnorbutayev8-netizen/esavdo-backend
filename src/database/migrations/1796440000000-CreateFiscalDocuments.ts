import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateFiscalDocuments1796440000000 implements MigrationInterface {
  name = 'CreateFiscalDocuments1796440000000';
  async up(r: QueryRunner) {
    await r.query('ALTER TABLE payment_attempts ADD CONSTRAINT uq_fiscal_payment_parent UNIQUE(id,parent_order_id)');
    await r.query(`CREATE TABLE fiscal_decisions (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), parent_order_id uuid NOT NULL REFERENCES parent_orders(id),
      payment_attempt_id uuid NOT NULL REFERENCES payment_attempts(id), refund_id uuid UNIQUE REFERENCES refunds(id),
      outcome varchar(12) NOT NULL CHECK(outcome IN ('issue','skip')), policy_version varchar(64) NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(id,parent_order_id),
      FOREIGN KEY(refund_id,payment_attempt_id) REFERENCES refunds(id,payment_attempt_id),
      FOREIGN KEY(payment_attempt_id,parent_order_id) REFERENCES payment_attempts(id,parent_order_id)
    )`);
    await r.query("CREATE UNIQUE INDEX uq_fiscal_payment_decision ON fiscal_decisions(payment_attempt_id) WHERE refund_id IS NULL");
    await r.query(`CREATE TABLE fiscal_documents (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), decision_id uuid NOT NULL UNIQUE, parent_order_id uuid NOT NULL,
      kind varchar(16) NOT NULL CHECK(kind IN ('receipt','correction')),
      original_document_id uuid REFERENCES fiscal_documents(id), provider varchar(64) NOT NULL,
      amount numeric(20,0) NOT NULL CHECK(amount>=0), currency char(3) NOT NULL CHECK(currency='UZS'),
      document_data jsonb NOT NULL CHECK(jsonb_typeof(document_data)='object'),
      status varchar(16) NOT NULL CHECK(status IN ('requested','processing','issued','failed')),
      provider_document_id varchar(160), receipt_number varchar(160), verification_reference varchar(500),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      UNIQUE(provider,provider_document_id), UNIQUE(id,parent_order_id),
      FOREIGN KEY(decision_id,parent_order_id) REFERENCES fiscal_decisions(id,parent_order_id),
      CHECK((kind='correction')=(original_document_id IS NOT NULL)),
      CHECK(status<>'issued' OR (provider_document_id IS NOT NULL AND receipt_number IS NOT NULL))
    )`);
    await r.query("CREATE UNIQUE INDEX uq_fiscal_parent_receipt ON fiscal_documents(parent_order_id) WHERE kind='receipt'");
    await r.query(`CREATE TABLE fiscal_allocations (
      document_id uuid NOT NULL, parent_order_id uuid NOT NULL, seller_order_id uuid NOT NULL, seller_profile_id uuid NOT NULL,
      amount numeric(20,0) NOT NULL CHECK(amount>=0), tax_amount numeric(20,0) CHECK(tax_amount>=0 AND tax_amount<=amount),
      details jsonb NOT NULL CHECK(jsonb_typeof(details)='object'), PRIMARY KEY(document_id,seller_order_id),
      FOREIGN KEY(document_id,parent_order_id) REFERENCES fiscal_documents(id,parent_order_id),
      FOREIGN KEY(seller_order_id,parent_order_id,seller_profile_id) REFERENCES seller_orders(id,parent_order_id,seller_profile_id)
    )`);
    await r.query(`CREATE FUNCTION protect_fiscal_document() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP<>'UPDATE' OR TG_TABLE_NAME<>'fiscal_documents' THEN RAISE EXCEPTION 'Fiscal history is immutable'; END IF;
      IF (to_jsonb(NEW)-ARRAY['status','provider_document_id','receipt_number','verification_reference','updated_at'])
        IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','provider_document_id','receipt_number','verification_reference','updated_at'])
        OR (OLD.provider_document_id IS NOT NULL AND NEW.provider_document_id IS DISTINCT FROM OLD.provider_document_id)
        OR NOT ((OLD.status='requested' AND NEW.status='processing') OR
          (OLD.status='processing' AND NEW.status IN ('processing','issued','failed')))
      THEN RAISE EXCEPTION 'Invalid fiscal transition'; END IF;
      RETURN NEW; END $$`);
    for (const table of ['fiscal_decisions','fiscal_documents','fiscal_allocations']) {
      await r.query('CREATE TRIGGER protect_fiscal_history BEFORE UPDATE OR DELETE ON ' + table + ' FOR EACH ROW EXECUTE FUNCTION protect_fiscal_document()');
      await r.query('CREATE TRIGGER protect_fiscal_truncate BEFORE TRUNCATE ON ' + table + ' FOR EACH STATEMENT EXECUTE FUNCTION protect_fiscal_document()');
    }
  }
  async down(r: QueryRunner) {
    if ((await r.query('SELECT 1 FROM fiscal_decisions LIMIT 1') as unknown[]).length) throw new Error('Fiscal history exists');
    await r.query('DROP TABLE fiscal_allocations,fiscal_documents,fiscal_decisions');
    await r.query('DROP FUNCTION protect_fiscal_document()');
    await r.query('ALTER TABLE payment_attempts DROP CONSTRAINT uq_fiscal_payment_parent');
  }
}
