import { describe, expect, it } from 'vitest';
import { createProductionMigrationDataSourceOptions } from './production-migration.config.js';

describe('production TypeORM migration configuration', () => {
  const migrationCredentials = {
    MIGRATION_DB_USERNAME: 'schema_migrator',
    MIGRATION_DB_PASSWORD: 'migration-secret',
  };

  it('requires MIGRATION_DB_USERNAME and does not fall back to DB_USERNAME', () => {
    expect(() => createProductionMigrationDataSourceOptions({
      ...migrationCredentials,
      MIGRATION_DB_USERNAME: undefined,
      DB_HOST: 'db.internal',
      DB_DATABASE: 'esavdo',
      DB_USERNAME: 'application_user',
      DB_PASSWORD: 'application-secret',
    })).toThrow('MIGRATION_DB_USERNAME');
  });

  it('requires MIGRATION_DB_PASSWORD and does not fall back to DB_PASSWORD', () => {
    expect(() => createProductionMigrationDataSourceOptions({
      MIGRATION_DB_USERNAME: 'schema_migrator',
      MIGRATION_DB_PASSWORD: undefined,
      DB_HOST: 'db.internal',
      DB_DATABASE: 'esavdo',
      DB_USERNAME: 'application_user',
      DB_PASSWORD: 'application-secret',
    })).toThrow('MIGRATION_DB_PASSWORD');
  });

  it('requires a database endpoint before exposing a DataSource config', () => {
    expect(() => createProductionMigrationDataSourceOptions(migrationCredentials))
      .toThrow('MIGRATION_DB_HOST or DB_HOST');
  });

  it('currently permits the migration username to equal the application username', () => {
    const options = createProductionMigrationDataSourceOptions({
      ...migrationCredentials,
      DB_HOST: 'db.internal',
      DB_DATABASE: 'esavdo',
      DB_USERNAME: 'shared_user',
      MIGRATION_DB_USERNAME: 'shared_user',
    });
    expect(options).toMatchObject({ username: 'shared_user' });
  });

  it('uses compiled JavaScript migrations, disables synchronize, and supports separate connection settings', () => {
    const options = createProductionMigrationDataSourceOptions({
      ...migrationCredentials,
      DB_HOST: 'application-db.internal',
      DB_DATABASE: 'application_db',
      DB_PORT: '5432',
      MIGRATION_DB_HOST: 'migration-db.internal',
      MIGRATION_DB_DATABASE: 'production_db',
      MIGRATION_DB_PORT: '5544',
    });

    expect(options).toMatchObject({
      type: 'postgres',
      host: 'migration-db.internal',
      port: 5544,
      username: 'schema_migrator',
      password: 'migration-secret',
      database: 'production_db',
      entities: [],
      migrations: ['dist/database/migrations/*.js'],
      migrationsTransactionMode: 'all',
      synchronize: false,
    });
  });

  it('preserves migration password bytes instead of normalizing the secret', () => {
    const options = createProductionMigrationDataSourceOptions({
      ...migrationCredentials,
      MIGRATION_DB_PASSWORD: ' secret with spaces ',
      DB_HOST: 'db.internal',
      DB_DATABASE: 'esavdo',
    });
    expect(options).toMatchObject({ password: ' secret with spaces ' });
  });

  it('keeps local SSL disabled unless explicitly enabled', () => {
    const options = createProductionMigrationDataSourceOptions({
      ...migrationCredentials,
      DB_HOST: 'localhost',
      DB_DATABASE: 'esavdo',
    });
    expect(options.ssl).toBe(false);
  });

  it('enables TLS with certificate verification and accepts an optional trusted CA', () => {
    const verified = createProductionMigrationDataSourceOptions({
      ...migrationCredentials,
      DB_HOST: 'db.internal',
      DB_DATABASE: 'esavdo',
      MIGRATION_DB_SSL: 'true',
    });
    expect(verified.ssl).toEqual({ rejectUnauthorized: true });

    const withCa = createProductionMigrationDataSourceOptions({
      ...migrationCredentials,
      DB_HOST: 'db.internal',
      DB_DATABASE: 'esavdo',
      MIGRATION_DB_SSL: 'true',
      MIGRATION_DB_SSL_CA: '-----BEGIN CERTIFICATE-----\\nroot-ca\\n-----END CERTIFICATE-----',
    });
    expect(withCa.ssl).toEqual({
      rejectUnauthorized: true,
      ca: '-----BEGIN CERTIFICATE-----\nroot-ca\n-----END CERTIFICATE-----',
    });
  });

  it('uses migration SSL variables first and falls back to the application DB SSL variables', () => {
    const inherited = createProductionMigrationDataSourceOptions({
      ...migrationCredentials,
      DB_HOST: 'db.internal',
      DB_DATABASE: 'esavdo',
      DB_SSL: 'true',
      DB_SSL_CA: 'application-ca',
    });
    expect(inherited.ssl).toEqual({ rejectUnauthorized: true, ca: 'application-ca' });

    const overridden = createProductionMigrationDataSourceOptions({
      ...migrationCredentials,
      DB_HOST: 'db.internal',
      DB_DATABASE: 'esavdo',
      DB_SSL: 'true',
      DB_SSL_CA: 'application-ca',
      MIGRATION_DB_SSL: 'false',
      MIGRATION_DB_SSL_CA: '',
    });
    expect(overridden.ssl).toBe(false);

    const migrationCa = createProductionMigrationDataSourceOptions({
      ...migrationCredentials,
      DB_HOST: 'db.internal',
      DB_DATABASE: 'esavdo',
      DB_SSL: 'true',
      DB_SSL_CA: 'application-ca',
      MIGRATION_DB_SSL_CA: 'migration-ca',
    });
    expect(migrationCa.ssl).toEqual({ rejectUnauthorized: true, ca: 'migration-ca' });
  });

  it('rejects invalid SSL modes and a CA supplied while SSL is disabled', () => {
    expect(() => createProductionMigrationDataSourceOptions({
      ...migrationCredentials,
      DB_HOST: 'db.internal',
      DB_DATABASE: 'esavdo',
      MIGRATION_DB_SSL: 'required',
    })).toThrow('MIGRATION_DB_SSL must be true or false');

    expect(() => createProductionMigrationDataSourceOptions({
      ...migrationCredentials,
      DB_HOST: 'db.internal',
      DB_DATABASE: 'esavdo',
      MIGRATION_DB_SSL: 'false',
      MIGRATION_DB_SSL_CA: 'root-ca',
    })).toThrow('MIGRATION_DB_SSL_CA requires MIGRATION_DB_SSL=true');
  });

  it.each(['0', '65536', '5432x'])('rejects invalid database port %s', (port) => {
    expect(() => createProductionMigrationDataSourceOptions({
      ...migrationCredentials,
      DB_HOST: 'db.internal',
      DB_DATABASE: 'esavdo',
      MIGRATION_DB_PORT: port,
    })).toThrow('MIGRATION_DB_PORT/DB_PORT must be an integer from 1 to 65535');
  });
});
