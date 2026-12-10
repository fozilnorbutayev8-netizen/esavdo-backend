import type { DataSourceOptions } from 'typeorm';
import { createMigrationPostgresSslOptions } from './postgres-ssl.config.js';

function requiredValue(value: string | undefined, name: string): string {
  if (!value?.trim()) throw new Error(`Missing required environment variable: ${name}`);
  return value.trim();
}

function requiredSecret(value: string | undefined, name: string): string {
  if (!value?.trim()) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function databasePort(value: string | undefined): number {
  const raw = value ?? '5432';
  if (!/^\d+$/.test(raw)) throw new Error('MIGRATION_DB_PORT/DB_PORT must be an integer from 1 to 65535');
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('MIGRATION_DB_PORT/DB_PORT must be an integer from 1 to 65535');
  }
  return port;
}

export function createProductionMigrationDataSourceOptions(
  environment: NodeJS.ProcessEnv = process.env,
): DataSourceOptions {
  const host = requiredValue(environment.MIGRATION_DB_HOST ?? environment.DB_HOST, 'MIGRATION_DB_HOST or DB_HOST');
  const database = requiredValue(environment.MIGRATION_DB_DATABASE ?? environment.DB_DATABASE, 'MIGRATION_DB_DATABASE or DB_DATABASE');
  const username = requiredValue(environment.MIGRATION_DB_USERNAME, 'MIGRATION_DB_USERNAME');
  const password = requiredSecret(environment.MIGRATION_DB_PASSWORD, 'MIGRATION_DB_PASSWORD');

  return {
    type: 'postgres',
    host,
    port: databasePort(environment.MIGRATION_DB_PORT ?? environment.DB_PORT),
    username,
    password,
    database,
    ssl: createMigrationPostgresSslOptions(environment),
    entities: [],
    migrations: ['dist/database/migrations/*.js'],
    migrationsTransactionMode: 'all',
    synchronize: false,
  };
}
