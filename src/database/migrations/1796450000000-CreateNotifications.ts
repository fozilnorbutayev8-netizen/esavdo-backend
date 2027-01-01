import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateNotifications1796450000000 implements MigrationInterface {
  name = 'CreateNotifications1796450000000';
  async up(r: QueryRunner) {
    await r.query(`CREATE TABLE notifications (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), source_event_id uuid NOT NULL REFERENCES outbox_events(id),
      user_id uuid NOT NULL REFERENCES users(id), template_key varchar(64) NOT NULL,
      template_version integer NOT NULL CHECK(template_version>0), parameters jsonb NOT NULL CHECK(jsonb_typeof(parameters)='object'),
      read_at timestamptz, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      UNIQUE(source_event_id,user_id,template_key)
    )`);
    await r.query('CREATE INDEX idx_notification_center ON notifications(user_id,created_at DESC,id DESC)');
    await r.query(`CREATE TABLE notification_deliveries (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), notification_id uuid NOT NULL REFERENCES notifications(id),
      channel varchar(16) NOT NULL CHECK(channel IN ('sms','telegram','email','push')),
      locale varchar(8) NOT NULL CHECK(locale IN ('uz','ru','en')), provider varchar(64) NOT NULL,
      status varchar(16) NOT NULL CHECK(status IN ('pending','processing','sent','failed')),
      provider_reference varchar(160), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(notification_id,channel),
      UNIQUE(provider,provider_reference)
    )`);
    await r.query(`CREATE TABLE notification_delivery_attempts (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), delivery_id uuid NOT NULL REFERENCES notification_deliveries(id),
      operation_id uuid NOT NULL, operation varchar(12) NOT NULL CHECK(operation IN ('send','lookup')),
      outcome varchar(16) NOT NULL CHECK(outcome IN ('started','sent','pending','failed','unknown','not_found')),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(operation_id,outcome)
    )`);
    await r.query('CREATE INDEX idx_notification_attempts ON notification_delivery_attempts(delivery_id,created_at,id)');
    await r.query(`CREATE FUNCTION protect_notification_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Notification history is immutable'; END IF;
      IF TG_TABLE_NAME='notifications' THEN
        IF (to_jsonb(NEW)-'read_at') IS DISTINCT FROM (to_jsonb(OLD)-'read_at') OR OLD.read_at IS NOT NULL OR NEW.read_at IS NULL
          THEN RAISE EXCEPTION 'Invalid notification update'; END IF;
      ELSIF TG_TABLE_NAME='notification_deliveries' THEN
        IF (to_jsonb(NEW)-ARRAY['status','provider_reference','updated_at']) IS DISTINCT FROM
          (to_jsonb(OLD)-ARRAY['status','provider_reference','updated_at'])
          OR (OLD.provider_reference IS NOT NULL AND NEW.provider_reference IS DISTINCT FROM OLD.provider_reference)
          OR NOT ((OLD.status='pending' AND NEW.status='processing') OR
            (OLD.status='processing' AND NEW.status IN ('pending','processing','sent','failed')))
          THEN RAISE EXCEPTION 'Invalid delivery transition'; END IF;
      ELSE RAISE EXCEPTION 'Notification history is immutable'; END IF;
      RETURN NEW; END $$`);
    for (const table of ['notifications','notification_deliveries','notification_delivery_attempts']) {
      await r.query('CREATE TRIGGER protect_notification BEFORE UPDATE OR DELETE ON ' + table + ' FOR EACH ROW EXECUTE FUNCTION protect_notification_history()');
      await r.query('CREATE TRIGGER protect_notification_truncate BEFORE TRUNCATE ON ' + table + ' FOR EACH STATEMENT EXECUTE FUNCTION protect_notification_history()');
    }
  }
  async down(r: QueryRunner) {
    if ((await r.query('SELECT 1 FROM notifications LIMIT 1') as unknown[]).length) throw new Error('Notification history exists');
    await r.query('DROP TABLE notification_delivery_attempts,notification_deliveries,notifications');
    await r.query('DROP FUNCTION protect_notification_history()');
  }
}
