import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCheckoutIdempotencyAndParentOrder1798444481001
  implements MigrationInterface {
  name = 'AddCheckoutIdempotencyAndParentOrder1798444481001';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "checkout_idempotency_claims" (
        "id" uuid PRIMARY KEY,
        "buyer_user_id" uuid NOT NULL,
        "operation_key" varchar(255) NOT NULL,
        "request_hash" varchar(64) NOT NULL,
        "status" varchar(32) NOT NULL,
        "result_payload" jsonb,
        "result_http_status" int,
        "result_version" int NOT NULL DEFAULT 0,
        "parent_order_id" uuid,
        "created_at" timestamptz NOT NULL DEFAULT clock_timestamp(),
        "updated_at" timestamptz NOT NULL DEFAULT clock_timestamp(),
        CONSTRAINT "CK_checkout_idempotency_claim_completed_result"
          CHECK ("status" <> 'completed'
            OR ("result_payload" IS NOT NULL
              AND "result_http_status" IS NOT NULL
              AND "result_version" IS NOT NULL)),
        CONSTRAINT "CK_checkout_idempotency_claim_status"
          CHECK ("status" IN ('processing', 'completed')),
        CONSTRAINT "UQ_checkout_idempotency_buyer_operation"
          UNIQUE ("buyer_user_id", "operation_key") NOT DEFERRABLE,
        CONSTRAINT "UQ_checkout_idempotency_id_buyer" UNIQUE ("id", "buyer_user_id")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "parent_orders" (
        "id" uuid PRIMARY KEY,
        "buyer_user_id" uuid NOT NULL,
        "checkout_claim_id" uuid NOT NULL,
        "payment_status" varchar(32) NOT NULL,
        "order_status" varchar(32) NOT NULL,
        "payment_expires_at" timestamptz NOT NULL,
        "items_subtotal_amount" numeric(19,2) NOT NULL DEFAULT 0,
        "delivery_amount" numeric(19,2) NOT NULL DEFAULT 0,
        "grand_total_amount" numeric(19,2) NOT NULL DEFAULT 0,
        "created_at" timestamptz NOT NULL DEFAULT clock_timestamp(),
        "updated_at" timestamptz NOT NULL DEFAULT clock_timestamp(),
        CONSTRAINT "UQ_parent_orders_id_buyer" UNIQUE ("id", "buyer_user_id"),
        CONSTRAINT "UQ_parent_orders_checkout_claim" UNIQUE ("checkout_claim_id")
      )
    `);

    await queryRunner.query(`
      ALTER TABLE "checkout_idempotency_claims"
        ADD CONSTRAINT "FK_checkout_idempotency_buyer"
        FOREIGN KEY ("buyer_user_id") REFERENCES "users"("id")
        ON DELETE RESTRICT
    `);

    await queryRunner.query(`
      ALTER TABLE "parent_orders"
        ADD CONSTRAINT "FK_parent_orders_buyer"
        FOREIGN KEY ("buyer_user_id") REFERENCES "users"("id")
        ON DELETE RESTRICT
    `);

    await queryRunner.query(`
      ALTER TABLE "parent_orders"
        ADD CONSTRAINT "FK_parent_orders_claim_buyer"
        FOREIGN KEY ("checkout_claim_id", "buyer_user_id")
        REFERENCES "checkout_idempotency_claims" ("id", "buyer_user_id")
        ON DELETE RESTRICT
        DEFERRABLE INITIALLY DEFERRED
    `);

    await queryRunner.query(`
      ALTER TABLE "checkout_idempotency_claims"
        ADD CONSTRAINT "FK_claim_parent_order_buyer"
        FOREIGN KEY ("parent_order_id", "buyer_user_id")
        REFERENCES "parent_orders" ("id", "buyer_user_id")
        ON DELETE RESTRICT
        DEFERRABLE INITIALLY DEFERRED
    `);

    await queryRunner.query(`
      CREATE INDEX "IX_checkout_idempotency_buyer"
        ON "checkout_idempotency_claims" ("buyer_user_id")
    `);

    await queryRunner.query(`
      CREATE INDEX "IX_parent_orders_buyer"
        ON "parent_orders" ("buyer_user_id")
    `);

    await queryRunner.query(`
      CREATE INDEX "IX_parent_orders_expiry_pending"
        ON "parent_orders" ("payment_expires_at", "id")
        WHERE "payment_status" IN ('pending', 'processing')
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION check_claim_completed_at_commit()
      RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        v_claim_id uuid;
        v_claim_status text;
        v_claim_buyer uuid;
        v_parent_id uuid;
        v_result_payload jsonb;
        v_result_http_status int;
        v_result_version int;
        v_parent_buyer uuid;
        v_parent_claim_id uuid;
      BEGIN
        SELECT id, status, buyer_user_id, parent_order_id,
               result_payload, result_http_status, result_version
          INTO v_claim_id, v_claim_status, v_claim_buyer, v_parent_id,
               v_result_payload, v_result_http_status, v_result_version
        FROM checkout_idempotency_claims
        WHERE id = NEW.id;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'claim % missing at commit', NEW.id;
        END IF;

        IF v_claim_status IS DISTINCT FROM 'completed' THEN
          RAISE EXCEPTION 'claim % is not completed at commit', NEW.id;
        END IF;

        IF v_parent_id IS NULL THEN
          RAISE EXCEPTION 'claim % has no parent_order_id at commit', NEW.id;
        END IF;

        IF v_result_payload IS NULL
           OR v_result_http_status IS NULL
           OR v_result_version IS NULL THEN
          RAISE EXCEPTION 'claim % result fields incomplete at commit', NEW.id;
        END IF;

        SELECT id, buyer_user_id, checkout_claim_id
          INTO v_parent_id, v_parent_buyer, v_parent_claim_id
        FROM parent_orders
        WHERE id = v_parent_id;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'claim % parent_order missing at commit', NEW.id;
        END IF;

        IF v_parent_buyer IS DISTINCT FROM v_claim_buyer THEN
          RAISE EXCEPTION 'claim %/parent buyer mismatch at commit', NEW.id;
        END IF;

        IF v_parent_claim_id IS DISTINCT FROM v_claim_id THEN
          RAISE EXCEPTION 'parent_order % does not reference claim % at commit',
            v_parent_id, v_claim_id;
        END IF;

        RETURN NULL;
      END $$;
    `);

    await queryRunner.query(`
      CREATE CONSTRAINT TRIGGER trg_claim_reciprocal_at_commit
      AFTER INSERT OR UPDATE ON checkout_idempotency_claims
      DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION check_claim_completed_at_commit();
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION check_parent_claim_at_commit()
      RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        v_parent_id uuid;
        v_parent_buyer uuid;
        v_parent_claim_id uuid;
        v_claim_id uuid;
        v_claim_buyer uuid;
        v_claim_status text;
        v_claim_parent_id uuid;
      BEGIN
        SELECT id, buyer_user_id, checkout_claim_id
          INTO v_parent_id, v_parent_buyer, v_parent_claim_id
        FROM parent_orders
        WHERE id = NEW.id;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'parent_order % missing at commit', NEW.id;
        END IF;

        SELECT id, buyer_user_id, status, parent_order_id
          INTO v_claim_id, v_claim_buyer, v_claim_status, v_claim_parent_id
        FROM checkout_idempotency_claims
        WHERE id = v_parent_claim_id;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'parent_order % claim % missing at commit',
            NEW.id, v_parent_claim_id;
        END IF;

        IF v_parent_buyer IS DISTINCT FROM v_claim_buyer THEN
          RAISE EXCEPTION 'buyer mismatch at commit for parent_order %', NEW.id;
        END IF;

        IF v_claim_status IS DISTINCT FROM 'completed' THEN
          RAISE EXCEPTION 'claim % not completed at commit for parent_order %',
            v_claim_id, NEW.id;
        END IF;

        IF v_claim_parent_id IS DISTINCT FROM v_parent_id THEN
          RAISE EXCEPTION 'claim % does not reference parent_order % at commit',
            v_claim_id, v_parent_id;
        END IF;

        IF v_parent_claim_id IS DISTINCT FROM v_claim_id THEN
          RAISE EXCEPTION 'parent_order % does not reference claim % at commit',
            v_parent_id, v_claim_id;
        END IF;

        RETURN NULL;
      END $$;
    `);

    await queryRunner.query(`
      CREATE CONSTRAINT TRIGGER trg_parent_claim_at_commit
      AFTER INSERT OR UPDATE ON parent_orders
      DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION check_parent_claim_at_commit();
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION guard_parent_order_payment_expiry()
      RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.payment_expires_at IS DISTINCT FROM OLD.payment_expires_at THEN
          RAISE EXCEPTION 'payment_expires_at is immutable';
        END IF;
        RETURN NEW;
      END $$;
    `);

    await queryRunner.query(`
      CREATE TRIGGER trg_parent_order_payment_expiry_immutable
      BEFORE UPDATE ON parent_orders
      FOR EACH ROW EXECUTE FUNCTION guard_parent_order_payment_expiry();
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const rows = await queryRunner.query(`
      SELECT
        (SELECT count(*) FROM "checkout_idempotency_claims")::int AS claims,
        (SELECT count(*) FROM "parent_orders")::int AS parent_orders
    `) as Array<{ claims: number; parent_orders: number }>;
    if (Number(rows[0]?.claims ?? 0) > 0 || Number(rows[0]?.parent_orders ?? 0) > 0) {
      throw new Error(
        'Cannot roll back M3 while checkout idempotency or parent order data exists',
      );
    }

    await queryRunner.query('DROP TRIGGER IF EXISTS trg_parent_order_payment_expiry_immutable ON "parent_orders"');
    await queryRunner.query('DROP FUNCTION IF EXISTS guard_parent_order_payment_expiry()');
    await queryRunner.query('DROP TRIGGER IF EXISTS trg_parent_claim_at_commit ON "parent_orders"');
    await queryRunner.query('DROP FUNCTION IF EXISTS check_parent_claim_at_commit()');
    await queryRunner.query('DROP TRIGGER IF EXISTS trg_claim_reciprocal_at_commit ON "checkout_idempotency_claims"');
    await queryRunner.query('DROP FUNCTION IF EXISTS check_claim_completed_at_commit()');
    await queryRunner.query('DROP INDEX IF EXISTS "IX_parent_orders_expiry_pending"');
    await queryRunner.query('DROP INDEX IF EXISTS "IX_parent_orders_buyer"');
    await queryRunner.query('DROP INDEX IF EXISTS "IX_checkout_idempotency_buyer"');
    await queryRunner.query('ALTER TABLE "parent_orders" DROP CONSTRAINT IF EXISTS "FK_parent_orders_claim_buyer"');
    await queryRunner.query('ALTER TABLE "checkout_idempotency_claims" DROP CONSTRAINT IF EXISTS "FK_claim_parent_order_buyer"');
    await queryRunner.query('ALTER TABLE "parent_orders" DROP CONSTRAINT IF EXISTS "FK_parent_orders_buyer"');
    await queryRunner.query('ALTER TABLE "checkout_idempotency_claims" DROP CONSTRAINT IF EXISTS "FK_checkout_idempotency_buyer"');
    await queryRunner.query('DROP TABLE IF EXISTS "parent_orders"');
    await queryRunner.query('DROP TABLE IF EXISTS "checkout_idempotency_claims"');
  }
}
