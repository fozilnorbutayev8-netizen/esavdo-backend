import { getMetadataArgsStorage } from 'typeorm';
import { User } from '../../users/user.entity.js';
import { AuthSession } from './auth-session.entity.js';

describe('AuthSession entity mapping', () => {
  it('maps the session fields, indexes, and cascading User relation', () => {
    const metadata = getMetadataArgsStorage();
    const columns = metadata.columns.filter(
      (item) => item.target === AuthSession,
    );
    const relation = metadata.relations.find(
      (item) => item.target === AuthSession && item.propertyName === 'user',
    );
    const joinColumn = metadata.joinColumns.find(
      (item) => item.target === AuthSession && item.propertyName === 'user',
    );
    const inverseRelation = metadata.relations.find(
      (item) => item.target === User && item.propertyName === 'authSessions',
    );
    const indexNames = metadata.indices
      .filter((item) => item.target === AuthSession)
      .map((item) => item.name);

    expect(metadata.tables.find((item) => item.target === AuthSession)?.name).toBe(
      'auth_sessions',
    );
    expect(columns.map((item) => item.propertyName)).toEqual(
      expect.arrayContaining([
        'id',
        'deviceName',
        'createdAt',
        'lastSeenAt',
        'expiresAt',
        'revokedAt',
      ]),
    );
    expect(columns.find((item) => item.propertyName === 'deviceName')?.options)
      .toMatchObject({ name: 'device_name', type: 'varchar', length: 120 });
    expect(columns.find((item) => item.propertyName === 'lastSeenAt')?.options)
      .toMatchObject({ name: 'last_seen_at', type: 'timestamptz' });
    expect(columns.find((item) => item.propertyName === 'expiresAt')?.options)
      .toMatchObject({ name: 'expires_at', type: 'timestamptz' });
    expect(columns.find((item) => item.propertyName === 'revokedAt')?.options)
      .toMatchObject({ name: 'revoked_at', type: 'timestamptz', nullable: true });
    expect(relation?.relationType).toBe('many-to-one');
    expect(relation?.options).toMatchObject({ nullable: false, onDelete: 'CASCADE' });
    expect(joinColumn?.name).toBe('user_id');
    expect(inverseRelation?.relationType).toBe('one-to-many');
    expect(indexNames).toContain('IDX_auth_sessions_user_expires');
    expect(indexNames).toContain('IDX_auth_sessions_expires');
    expect(columns.some((item) => item.propertyName === 'active')).toBe(false);
  });
});
