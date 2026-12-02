import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export enum AuthSessionEventType {
  LOGIN = 'login',
  LOGOUT = 'logout',
  SESSION_REVOKED = 'session_revoked',
  LOGOUT_ALL = 'logout_all',
}

export const AuthSessionEventReason = {
  USER_LOGOUT: 'user_logout',
  USER_REQUESTED: 'user_requested',
  USER_LOGOUT_ALL: 'user_logout_all',
} as const;

export type AuthSessionEventReason =
  (typeof AuthSessionEventReason)[keyof typeof AuthSessionEventReason];

@Entity('auth_session_events')
@Index('IDX_auth_session_events_target_occurred', [
  'targetUserId',
  'occurredAt',
])
@Index('IDX_auth_session_events_session_occurred', [
  'sessionId',
  'occurredAt',
])
@Check(
  'CHK_auth_session_events_event_type',
  '"event_type" IN (\'login\', \'logout\', \'session_revoked\', \'logout_all\')',
)
@Check('CHK_auth_session_events_outcome', '"outcome" = \'succeeded\'')
@Check(
  'CHK_auth_session_events_reason',
  '"reason" IS NULL OR "reason" IN (\'user_logout\', \'user_requested\', \'user_logout_all\')',
)
@Check(
  'CHK_auth_session_events_affected_count',
  '"affected_session_count" IS NULL OR "affected_session_count" >= 0',
)
export class AuthSessionEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'event_type', type: 'varchar', length: 32 })
  eventType: AuthSessionEventType;

  @CreateDateColumn({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;

  @Column({ name: 'actor_user_id', type: 'uuid' })
  actorUserId: string;

  @Column({ name: 'target_user_id', type: 'uuid' })
  targetUserId: string;

  @Column({ name: 'session_id', type: 'uuid', nullable: true })
  sessionId: string | null;

  @Column({ name: 'affected_session_count', type: 'integer', nullable: true })
  affectedSessionCount: number | null;

  @Column({ name: 'outcome', type: 'varchar', length: 16, default: 'succeeded' })
  outcome: 'succeeded';

  @Column({ name: 'reason', type: 'varchar', length: 255, nullable: true })
  reason: AuthSessionEventReason | null;
}
