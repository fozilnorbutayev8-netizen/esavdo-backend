import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Seller-scoped full refunds for payments captured after the payment deadline. */
export class CreateLatePaymentRefunds1796320000000 implements MigrationInterface {
  name = 'CreateLatePaymentRefunds1796320000000';

  async up(r: QueryRunner): Promise<void> {
    await r.query(`CREATE TABLE refunds (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      parent_order_id uuid NOT NULL, seller_order_id uuid NOT NULL, seller_profile_id uuid NOT NULL,
      payment_attempt_id uuid NOT NULL, currency char(3) NOT NULL CHECK (currency='UZS'),
      amount numeric(20,0) NOT NULL CHECK (amount>0),
      idempotency_key varchar(160) NOT NULL CHECK (length(btrim(idempotency_key))>0),
      reason varchar(32) NOT NULL CHECK (reason='late_payment'),
      status varchar(32) NOT NULL DEFAULT 'requested' CHECK (status IN
        ('requested','processing','reconciliation_required','succeeded')),
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(parent_order_id,idempotency_key), UNIQUE(payment_attempt_id,seller_order_id),
      UNIQUE(id,seller_order_id), UNIQUE(id,payment_attempt_id),
      FOREIGN KEY(payment_attempt_id,seller_order_id) REFERENCES payment_allocations(payment_attempt_id,seller_order_id) ON DELETE RESTRICT,
      FOREIGN KEY(payment_attempt_id,parent_order_id,currency) REFERENCES payment_attempts(id,parent_order_id,currency) ON DELETE RESTRICT,
      FOREIGN KEY(seller_order_id,parent_order_id,seller_profile_id)
        REFERENCES seller_orders(id,parent_order_id,seller_profile_id) ON DELETE RESTRICT
    )`);
    await r.query(`CREATE TABLE refund_items (
      refund_id uuid NOT NULL, seller_order_id uuid NOT NULL, order_item_id uuid NOT NULL,
      product_id uuid NOT NULL, variant_id uuid NOT NULL, quantity integer NOT NULL CHECK(quantity>0),
      amount numeric(20,0) NOT NULL CHECK(amount>=0), PRIMARY KEY(refund_id,order_item_id),
      FOREIGN KEY(refund_id,seller_order_id) REFERENCES refunds(id,seller_order_id) ON DELETE RESTRICT,
      FOREIGN KEY(order_item_id,seller_order_id,product_id,variant_id)
        REFERENCES order_items(id,seller_order_id,product_id,variant_id) ON DELETE RESTRICT
    )`);
    await r.query(`CREATE TABLE refund_attempts (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), refund_id uuid NOT NULL UNIQUE, payment_attempt_id uuid NOT NULL,
      provider varchar(64) NOT NULL, provider_idempotency_key varchar(160) NOT NULL,
      provider_refund_id varchar(160), status varchar(32) NOT NULL DEFAULT 'created'
        CHECK(status IN ('created','processing','unknown_reconciliation','succeeded','failed')),
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(provider,provider_idempotency_key), UNIQUE(provider,provider_refund_id),
      FOREIGN KEY(refund_id,payment_attempt_id) REFERENCES refunds(id,payment_attempt_id) ON DELETE RESTRICT,
      FOREIGN KEY(payment_attempt_id,provider) REFERENCES payment_attempts(id,provider) ON DELETE RESTRICT
    )`);
    await r.query(`CREATE FUNCTION protect_refund_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP <> 'UPDATE' THEN RAISE EXCEPTION 'refund history is immutable' USING ERRCODE='55000'; END IF;
      IF TG_TABLE_NAME='refunds' THEN
        IF (to_jsonb(NEW)-ARRAY['status','updated_at']) IS DISTINCT FROM
          (to_jsonb(OLD)-ARRAY['status','updated_at']) OR OLD.status='succeeded'
          THEN RAISE EXCEPTION 'refund identity is immutable' USING ERRCODE='55000'; END IF;
      ELSIF TG_TABLE_NAME='refund_attempts' THEN
        IF (to_jsonb(NEW)-ARRAY['status','updated_at','provider_refund_id']) IS DISTINCT FROM
          (to_jsonb(OLD)-ARRAY['status','updated_at','provider_refund_id']) OR OLD.status IN ('succeeded','failed')
          OR (OLD.provider_refund_id IS NOT NULL AND NEW.provider_refund_id IS DISTINCT FROM OLD.provider_refund_id)
          THEN RAISE EXCEPTION 'refund attempt identity is immutable' USING ERRCODE='55000'; END IF;
      ELSE RAISE EXCEPTION 'refund items are immutable' USING ERRCODE='55000'; END IF;
      RETURN NEW;
    END $$`);
    for (const table of ['refunds','refund_items','refund_attempts']) {
      await r.query('CREATE TRIGGER protect_history BEFORE UPDATE OR DELETE ON ' + table +
        ' FOR EACH ROW EXECUTE FUNCTION protect_refund_history()');
    }
  }

  async down(r: QueryRunner): Promise<void> {
    await r.query('DROP TABLE refund_attempts,refund_items,refunds');
    await r.query('DROP FUNCTION protect_refund_history()');
  }
}
