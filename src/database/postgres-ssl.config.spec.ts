import { describe, expect, it } from 'vitest';
import {
  createApplicationPostgresSslOptions,
  createMigrationPostgresSslOptions,
} from './postgres-ssl.config.js';

describe('PostgreSQL SSL configuration', () => {
  it('keeps application local development SSL disabled by default', () => {
    expect(createApplicationPostgresSslOptions({})).toBe(false);
  });

  it('enables verified application TLS and normalizes escaped CA newlines', () => {
    expect(createApplicationPostgresSslOptions({ DB_SSL: 'true' }))
      .toEqual({ rejectUnauthorized: true });
    expect(createApplicationPostgresSslOptions({
      DB_SSL: 'true',
      DB_SSL_CA: '-----BEGIN CERTIFICATE-----\\ntrusted-ca\\n-----END CERTIFICATE-----',
    })).toEqual({
      rejectUnauthorized: true,
      ca: '-----BEGIN CERTIFICATE-----\ntrusted-ca\n-----END CERTIFICATE-----',
    });
  });

  it.each(['yes', '1', 'enabled', ''])('rejects invalid application DB_SSL value %j', (value) => {
    expect(() => createApplicationPostgresSslOptions({ DB_SSL: value }))
      .toThrow('DB_SSL must be true or false');
  });

  it('rejects an application CA when application SSL is disabled or unset', () => {
    expect(() => createApplicationPostgresSslOptions({ DB_SSL: 'false', DB_SSL_CA: 'root-ca' }))
      .toThrow('DB_SSL_CA requires DB_SSL=true');
    expect(() => createApplicationPostgresSslOptions({ DB_SSL_CA: 'root-ca' }))
      .toThrow('DB_SSL_CA requires DB_SSL=true');
  });

  it('lets migration settings override application settings and otherwise inherits them', () => {
    expect(createMigrationPostgresSslOptions({ DB_SSL: 'true', DB_SSL_CA: 'application-ca' }))
      .toEqual({ rejectUnauthorized: true, ca: 'application-ca' });
    expect(createMigrationPostgresSslOptions({
      DB_SSL: 'true', DB_SSL_CA: 'application-ca',
      MIGRATION_DB_SSL: 'true', MIGRATION_DB_SSL_CA: 'migration-ca',
    })).toEqual({ rejectUnauthorized: true, ca: 'migration-ca' });
    expect(createMigrationPostgresSslOptions({
      DB_SSL: 'true', DB_SSL_CA: 'application-ca', MIGRATION_DB_SSL: 'false', MIGRATION_DB_SSL_CA: '',
    })).toBe(false);
  });

  it('rejects invalid migration booleans and CA with SSL disabled', () => {
    expect(() => createMigrationPostgresSslOptions({ MIGRATION_DB_SSL: 'required' }))
      .toThrow('MIGRATION_DB_SSL must be true or false');
    expect(() => createMigrationPostgresSslOptions({
      DB_SSL: 'true', MIGRATION_DB_SSL: 'false', MIGRATION_DB_SSL_CA: 'migration-ca',
    })).toThrow('MIGRATION_DB_SSL_CA requires MIGRATION_DB_SSL=true');
  });
});
