import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateReturnDisputes1796410000000 implements MigrationInterface {
  name = 'CreateReturnDisputes1796410000000';
  async up(r: QueryRunner) {
    await r.query(`CREATE TABLE return_disputes (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), return_request_id uuid NOT NULL REFERENCES return_requests(id) ON DELETE RESTRICT,
      stage varchar(24) NOT NULL CHECK(stage IN ('seller_decision','inspection')),
      status varchar(24) NOT NULL DEFAULT 'seller_review' CHECK(status IN ('seller_review','escalated','resolved')),
      opened_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT, opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      escalated_at timestamptz, resolved_at timestamptz, resolution_actor_id uuid REFERENCES users(id) ON DELETE RESTRICT,
      resolution_reference varchar(160) UNIQUE, resolution_outcome varchar(24) CHECK(resolution_outcome IN ('uphold','reconsider')),
      resolution_note varchar(1000), UNIQUE(return_request_id,stage),
      CHECK((status='seller_review' AND escalated_at IS NULL) OR (status<>'seller_review' AND escalated_at IS NOT NULL)),
      CHECK((status='resolved')=(resolved_at IS NOT NULL)),
      CHECK((status='resolved')=(resolution_actor_id IS NOT NULL AND resolution_reference IS NOT NULL AND resolution_outcome IS NOT NULL AND resolution_note IS NOT NULL))
    )`);
    await r.query(`CREATE TABLE return_dispute_messages (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), dispute_id uuid NOT NULL REFERENCES return_disputes(id) ON DELETE RESTRICT,
      actor_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT, actor_role varchar(12) NOT NULL CHECK(actor_role IN ('buyer','seller')),
      message varchar(2000) NOT NULL CHECK(length(btrim(message))>0), evidence_references jsonb NOT NULL CHECK(jsonb_typeof(evidence_references)='array'),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )`);
    await r.query(`CREATE TABLE return_dispute_events (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), dispute_id uuid NOT NULL REFERENCES return_disputes(id) ON DELETE RESTRICT,
      action varchar(16) NOT NULL CHECK(action IN ('opened','message','escalated','resolved')),
      result_status varchar(24) NOT NULL CHECK(result_status IN ('seller_review','escalated','resolved')),
      actor_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      operation_claim_id uuid NOT NULL UNIQUE REFERENCES order_operation_claims(id) ON DELETE RESTRICT,
      message_id uuid REFERENCES return_dispute_messages(id) ON DELETE RESTRICT, occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )`);
    await r.query('CREATE INDEX idx_return_dispute_messages ON return_dispute_messages(dispute_id,created_at,id)');
    await r.query(`CREATE FUNCTION protect_return_dispute() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP<>'UPDATE' OR TG_TABLE_NAME<>'return_disputes' THEN RAISE EXCEPTION 'dispute history is immutable'; END IF;
      IF (to_jsonb(NEW)-ARRAY['status','escalated_at','resolved_at','resolution_actor_id','resolution_reference','resolution_outcome','resolution_note'])
        IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','escalated_at','resolved_at','resolution_actor_id','resolution_reference','resolution_outcome','resolution_note'])
        OR NOT ((OLD.status='seller_review' AND NEW.status='escalated') OR (OLD.status='escalated' AND NEW.status='resolved'
          AND NEW.escalated_at IS NOT DISTINCT FROM OLD.escalated_at)) THEN RAISE EXCEPTION 'invalid dispute transition'; END IF;
      RETURN NEW; END $$`);
    for (const table of ['return_disputes','return_dispute_messages','return_dispute_events']) {
      await r.query('CREATE TRIGGER protect_dispute_history BEFORE UPDATE OR DELETE ON ' + table + ' FOR EACH ROW EXECUTE FUNCTION protect_return_dispute()');
      await r.query('CREATE TRIGGER protect_dispute_truncate BEFORE TRUNCATE ON ' + table + ' FOR EACH STATEMENT EXECUTE FUNCTION protect_return_dispute()');
    }
    await this.transitions(r,true);
  }
  async down(r: QueryRunner) {
    if ((await r.query('SELECT 1 FROM return_disputes LIMIT 1') as unknown[]).length) throw new Error('Dispute history exists');
    await r.query('DROP TABLE return_dispute_events,return_dispute_messages,return_disputes');
    await r.query('DROP FUNCTION protect_return_dispute()');
    await this.transitions(r,false);
  }
  private async transitions(r: QueryRunner, disputes: boolean) {
    await r.query(`CREATE OR REPLACE FUNCTION protect_return_request() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP<>'UPDATE' OR TG_TABLE_NAME<>'return_requests' THEN RAISE EXCEPTION 'return history is immutable'; END IF;
      IF (to_jsonb(NEW)-ARRAY['status','withdrawn_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','withdrawn_at'])
        OR NOT ((OLD.status='review_required' AND NEW.status IN ('approved','dispute_required','withdrawn'))
          OR (OLD.status='approved' AND NEW.status IN ('received','withdrawn'))
          OR (OLD.status='received' AND NEW.status IN ('inspection_complete','inspection_review'))
          OR (OLD.status='inspection_complete' AND NEW.status IN ('refund_pending','resolved')) OR (OLD.status='refund_pending' AND NEW.status='resolved')
          ${disputes ? "OR (OLD.status='dispute_required' AND NEW.status IN ('approved','resolved')) OR (OLD.status='inspection_review' AND NEW.status='resolved')" : ''})
      THEN RAISE EXCEPTION 'invalid return transition'; END IF; RETURN NEW; END $$`);
  }
}
