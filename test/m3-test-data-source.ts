import { DataSource } from 'typeorm';
import type { DataSourceOptions } from 'typeorm';
import { AddCheckoutIdempotencyAndParentOrder1798444481001 } from '../src/database/migrations/1798444481001-AddCheckoutIdempotencyAndParentOrder.js';
import { CheckoutIdempotencyClaim } from '../src/checkout/checkout-idempotency-claim.entity.js';
import { ParentOrder } from '../src/checkout/parent-order.entity.js';

const required = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`Refusing M3 PostgreSQL tests: missing ${name}`);
  return value;
};

const runId = required('M3_TEST_RUN_ID');
if (!/^[0-9a-f]{32}$/.test(runId)) {
  throw new Error('Refusing M3 PostgreSQL tests: runtime identifier is outside the allowlist');
}

const port = Number(required('M3_TEST_POSTGRES_PORT'));
if (!Number.isInteger(port) || port < 49152 || port > 65535) {
  throw new Error('Refusing M3 PostgreSQL tests: runtime port is outside the ephemeral-port allowlist');
}

const password = required('M3_TEST_POSTGRES_PASSWORD');
if (!/^[A-Za-z0-9_-]{40,}$/.test(password)) {
  throw new Error('Refusing M3 PostgreSQL tests: password does not meet the generated format');
}

const expectedContainer = `esavdo-m3-pg-test-${runId}`;
const expectedVolume = `esavdo_m3_pg_test_data_${runId}`;
if (required('M3_TEST_CONTAINER_NAME') !== expectedContainer || required('M3_TEST_VOLUME_NAME') !== expectedVolume) {
  throw new Error('Refusing M3 PostgreSQL tests: runtime resource names are outside the generated allowlist');
}

export const M3_TEST_DATABASE_TARGET = Object.freeze({
  type: 'postgres' as const,
  host: '127.0.0.1',
  port,
  username: 'm3_test',
  password,
  database: 'esavdo_m3_test',
});

export function assertSafeM3TestDataSourceOptions(options: DataSourceOptions): void {
  const candidate = options as Partial<DataSourceOptions> & {
    url?: unknown; connectionString?: unknown; username?: string; password?: string;
    database?: string; host?: string; port?: number;
  };
  if (
    candidate.type !== 'postgres' ||
    candidate.host !== M3_TEST_DATABASE_TARGET.host ||
    candidate.port !== M3_TEST_DATABASE_TARGET.port ||
    candidate.username !== M3_TEST_DATABASE_TARGET.username ||
    candidate.password !== M3_TEST_DATABASE_TARGET.password ||
    candidate.database !== M3_TEST_DATABASE_TARGET.database ||
    candidate.url !== undefined || candidate.connectionString !== undefined
  ) {
    throw new Error('Refusing M3 PostgreSQL tests: unsafe or alternate connection options');
  }
}

export async function initializeM3TestDataSource(): Promise<DataSource> {
  const options: DataSourceOptions = {
    ...M3_TEST_DATABASE_TARGET,
    entities: [CheckoutIdempotencyClaim, ParentOrder],
    migrations: [AddCheckoutIdempotencyAndParentOrder1798444481001],
    migrationsRun: false,
    synchronize: false,
    dropSchema: false,
    logging: false,
    extra: { application_name: 'esavdo-m3-postgres-integration-test', connectionTimeoutMillis: 5000 },
  };
  assertSafeM3TestDataSourceOptions(options);
  const dataSource = new DataSource(options);
  await dataSource.initialize();

  const rows = await dataSource.query(`
    SELECT current_database() AS database_name,
      inet_server_port() AS server_port,
      current_setting('server_version') AS server_version,
      current_user AS database_user
  `) as Array<{ database_name: string; server_port: number; server_version: string; database_user: string }>;
  const row = rows[0];
  if (
    row?.database_name !== 'esavdo_m3_test' ||
    Number(row.server_port) !== 5432 ||
    !row.server_version.startsWith('17.') ||
    row.database_user !== 'm3_test'
  ) {
    await dataSource.destroy();
    throw new Error('Refusing M3 PostgreSQL tests: connected server identity did not match');
  }
  await dataSource.query(`
    CREATE TABLE IF NOT EXISTS "users" (
      "id" uuid PRIMARY KEY,
      "phone" varchar(20) NOT NULL UNIQUE
    )
  `);

  await dataSource.runMigrations({ transaction: 'all' });
  return dataSource;
}
