import { getMetadataArgsStorage } from 'typeorm';
import {
  AuthSessionEvent,
  AuthSessionEventType,
} from './auth-session-event.entity.js';

describe('AuthSessionEvent entity mapping', () => {
  it('maps append-only event data without foreign-key relations', () => {
    const metadata = getMetadataArgsStorage();
    const columns = metadata.columns.filter(
      (item) => item.target === AuthSessionEvent,
    );
    const indexNames = metadata.indices
      .filter((item) => item.target === AuthSessionEvent)
      .map((item) => item.name);
    const checkNames = metadata.checks
      .filter((item) => item.target === AuthSessionEvent)
      .map((item) => item.name);

    expect(metadata.tables.find((item) => item.target === AuthSessionEvent)?.name)
      .toBe('auth_session_events');
    expect(columns.map((item) => item.propertyName)).toEqual(
      expect.arrayContaining([
        'id',
        'eventType',
        'occurredAt',
        'actorUserId',
        'targetUserId',
        'sessionId',
        'affectedSessionCount',
        'outcome',
        'reason',
      ]),
    );
    expect(metadata.relations.filter((item) => item.target === AuthSessionEvent))
      .toHaveLength(0);
    expect(metadata.joinColumns.filter((item) => item.target === AuthSessionEvent))
      .toHaveLength(0);
    expect(indexNames).toContain('IDX_auth_session_events_target_occurred');
    expect(indexNames).toContain('IDX_auth_session_events_session_occurred');
    expect(checkNames).toContain('CHK_auth_session_events_event_type');
    expect(checkNames).toContain('CHK_auth_session_events_outcome');
    expect(checkNames).toContain('CHK_auth_session_events_affected_count');
    expect(Object.values(AuthSessionEventType)).toEqual([
      'login',
      'logout',
      'session_revoked',
      'logout_all',
    ]);
  });
});
