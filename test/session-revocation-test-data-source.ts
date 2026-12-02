import { execFileSync } from 'node:child_process';
import { DataSource } from 'typeorm';
import type { DataSourceOptions } from 'typeorm';
import { CreateUsers1795789822571 } from '../src/database/migrations/1795789822571-CreateUsers.js';
import { AddPasswordSetupToken1795789822572 } from '../src/database/migrations/1795789822572-AddPasswordSetupToken.js';
import { CreateAuthSessionsAndEvents1796200000000 } from '../src/database/migrations/1796200000000-CreateAuthSessionsAndEvents.js';
import { ConstrainAuthSessionEventReasons1796210000000 } from '../src/database/migrations/1796210000000-ConstrainAuthSessionEventReasons.js';
import { Permission } from '../src/modules/roles/permission.entity.js';
import { Role } from '../src/modules/roles/role.entity.js';
import { AuthSessionEvent } from '../src/modules/auth/sessions/auth-session-event.entity.js';
import { AuthSession } from '../src/modules/auth/sessions/auth-session.entity.js';
import { SellerProfile } from '../src/modules/sellers/seller-profile.entity.js';
import { User } from '../src/modules/users/user.entity.js';

export const SESSION_TEST_DATABASE_TARGET = Object.freeze({
  type: 'postgres' as const,
  host: '127.0.0.1',
  port: 55439,
  username: 'session_test',
  password: 'session_test_only_password',
  database: 'esavdo_session_test',
});

const SESSION_TEST_RUNTIME_TARGET = Object.freeze({
  ...SESSION_TEST_DATABASE_TARGET,
  username: 'session_test_runtime',
  password: 'session_test_runtime_only_password',
});

const SESSION_TEST_DOCKER = Object.freeze({
  context: 'desktop-linux',
  container: 'esavdo-session-revocation-pg-test',
  image: 'postgres:17',
  project: 'esavdo-session-revocation-test',
  service: 'session-revocation-postgres',
  hostBinding: '5432/tcp=127.0.0.1:55439;',
  volumeBinding: 'esavdo_session_revocation_test_data=/var/lib/postgresql/data;',
});

type PostgresConnectionOptions = Extract<DataSourceOptions, { type: 'postgres' }>;

type GuardableTarget = Pick<
  PostgresConnectionOptions,
  'type' | 'host' | 'port' | 'database'
>;

export function assertSessionTestDatabaseTarget(
  target: GuardableTarget,
): void {
  if (
    target.type !== SESSION_TEST_DATABASE_TARGET.type ||
    target.host !== SESSION_TEST_DATABASE_TARGET.host ||
    target.port !== SESSION_TEST_DATABASE_TARGET.port ||
    target.database !== SESSION_TEST_DATABASE_TARGET.database
  ) {
    throw new Error(
      'Refusing PostgreSQL integration tests: target is outside the session test database allowlist',
    );
  }
}

function assertNoAlternativeConnectionOptions(
  options: PostgresConnectionOptions,
): void {
  const candidate = options as unknown as {
    url?: unknown;
    connectionString?: unknown;
    socketPath?: unknown;
    replication?: unknown;
    service?: unknown;
    ssl?: unknown;
    options?: unknown;
    username?: string;
    password?: string;
    extra?: Record<string, unknown>;
  };
  const alternativeKeys = [
    'connectionString',
    'host',
    'port',
    'user',
    'username',
    'password',
    'database',
    'service',
    'socketPath',
    'replication',
    'ssl',
    'options',
  ];
  const extraHasAlternativeTarget = alternativeKeys.some(
    (key) => candidate.extra?.[key] !== undefined,
  );
  const expectedUsername =
    options.username === SESSION_TEST_DATABASE_TARGET.username ||
    options.username === SESSION_TEST_RUNTIME_TARGET.username;
  const expectedPassword =
    (options.username === SESSION_TEST_DATABASE_TARGET.username &&
      options.password === SESSION_TEST_DATABASE_TARGET.password) ||
    (options.username === SESSION_TEST_RUNTIME_TARGET.username &&
      options.password === SESSION_TEST_RUNTIME_TARGET.password);

  if (
    candidate.url !== undefined ||
    candidate.connectionString !== undefined ||
    candidate.socketPath !== undefined ||
    candidate.replication !== undefined ||
    candidate.service !== undefined ||
    candidate.ssl !== undefined ||
    candidate.options !== undefined ||
    extraHasAlternativeTarget ||
    !expectedUsername ||
    !expectedPassword
  ) {
    throw new Error(
      'Refusing PostgreSQL integration tests: alternative connection parameters are forbidden',
    );
  }
}

export function assertSafeSessionTestDataSourceOptions(
  options: PostgresConnectionOptions,
): void {
  assertSessionTestDatabaseTarget(options);
  assertNoAlternativeConnectionOptions(options);
}

function runDockerReadOnly(args: string[]): string {
  try {
    return execFileSync('docker.exe', args, {
      encoding: 'utf8',
      timeout: 10_000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    throw new Error(
      'Refusing PostgreSQL integration tests: Docker Desktop identity could not be verified',
    );
  }
}

function assertSessionTestContainer(): void {
  if (runDockerReadOnly(['context', 'show']) !== SESSION_TEST_DOCKER.context) {
    throw new Error(
      'Refusing PostgreSQL integration tests: Docker context is not the dedicated local context',
    );
  }

  const container = SESSION_TEST_DOCKER.container;
  const containerName = runDockerReadOnly([
    'inspect', '--format', '{{.Name}}', container,
  ]);
  const containerId = runDockerReadOnly([
    'inspect', '--format', '{{.Id}}', container,
  ]);
  const image = runDockerReadOnly([
    'inspect', '--format', '{{.Config.Image}}', container,
  ]);
  const state = runDockerReadOnly([
    'inspect', '--format', '{{.State.Status}}', container,
  ]);
  const health = runDockerReadOnly([
    'inspect',
    '--format', '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}',
    container,
  ]);
  const project = runDockerReadOnly([
    'inspect',
    '--format', '{{index .Config.Labels "com.docker.compose.project"}}',
    container,
  ]);
  const service = runDockerReadOnly([
    'inspect',
    '--format', '{{index .Config.Labels "com.docker.compose.service"}}',
    container,
  ]);
  const ports = runDockerReadOnly(['port', container, '5432/tcp'])
    .split(/\r?\n/)
    .map((line) => `${line.endsWith(':55439') ? '5432/tcp=' : ''}${line};`)
    .join('');
  const volumes = runDockerReadOnly([
    'inspect',
    '--format', '{{range .Mounts}}{{.Name}}={{.Destination}};{{end}}',
    container,
  ]);

  if (
    containerName !== `/${SESSION_TEST_DOCKER.container}` ||
    !/^[0-9a-f]{64}$/i.test(containerId) ||
    image !== SESSION_TEST_DOCKER.image ||
    state !== 'running' ||
    health !== 'healthy' ||
    project !== SESSION_TEST_DOCKER.project ||
    service !== SESSION_TEST_DOCKER.service ||
    ports !== SESSION_TEST_DOCKER.hostBinding ||
    volumes !== SESSION_TEST_DOCKER.volumeBinding
  ) {
    throw new Error(
      'Refusing PostgreSQL integration tests: Docker container, port, or volume did not match the isolated test target',
    );
  }
}

function createDataSource(
  target: typeof SESSION_TEST_DATABASE_TARGET | typeof SESSION_TEST_RUNTIME_TARGET,
): DataSource {
  const options: PostgresConnectionOptions = {
    ...target,
    entities: [User, Role, Permission, SellerProfile, AuthSession, AuthSessionEvent],
    migrations: [
      CreateUsers1795789822571,
      AddPasswordSetupToken1795789822572,
      CreateAuthSessionsAndEvents1796200000000,
      ConstrainAuthSessionEventReasons1796210000000,
    ],
    migrationsRun: false,
    synchronize: false,
    dropSchema: false,
    logging: false,
    extra: {
      application_name: 'esavdo-session-revocation-integration-test',
      connectionTimeoutMillis: 5_000,
    },
  };

  assertSafeSessionTestDataSourceOptions(options);
  return new DataSource(options);
}

export function createSessionTestDataSource(): DataSource {
  return createDataSource(SESSION_TEST_DATABASE_TARGET);
}

function createSessionRuntimeDataSource(): DataSource {
  return createDataSource(SESSION_TEST_RUNTIME_TARGET);
}

async function provisionSessionRuntimeRole(dataSource: DataSource): Promise<void> {
  await dataSource.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_roles WHERE rolname = 'session_test_runtime'
      ) THEN
        CREATE ROLE session_test_runtime
          LOGIN PASSWORD 'session_test_runtime_only_password'
          NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
      END IF;
    END;
    $$
  `);
  await dataSource.query(`
    ALTER ROLE session_test_runtime
      LOGIN PASSWORD 'session_test_runtime_only_password'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT
  `);

  const roleState = (await dataSource.query(`
    SELECT role.rolsuper, role.rolcreatedb, role.rolcreaterole,
           role.rolreplication, role.rolbypassrls, role.rolinherit,
           EXISTS (
             SELECT 1 FROM pg_auth_members membership
             WHERE membership.member = role.oid
           ) AS has_role_memberships,
           EXISTS (
             SELECT 1 FROM pg_class object
             JOIN pg_namespace schema ON schema.oid = object.relnamespace
             WHERE schema.nspname = 'public'
               AND object.relname IN (
                 'users', 'auth_sessions', 'auth_session_events'
               )
               AND object.relowner = role.oid
           ) AS owns_application_tables
    FROM pg_roles role
    WHERE role.rolname = 'session_test_runtime'
  `)) as Array<{
    rolsuper: boolean;
    rolcreatedb: boolean;
    rolcreaterole: boolean;
    rolreplication: boolean;
    rolbypassrls: boolean;
    rolinherit: boolean;
    has_role_memberships: boolean;
    owns_application_tables: boolean;
  }>;
  const role = roleState[0];
  if (
    !role ||
    role.rolsuper ||
    role.rolcreatedb ||
    role.rolcreaterole ||
    role.rolreplication ||
    role.rolbypassrls ||
    role.rolinherit ||
    role.has_role_memberships ||
    role.owns_application_tables
  ) {
    throw new Error(
      'Refusing PostgreSQL integration tests: runtime test role is not isolated from DDL privileges',
    );
  }

  await dataSource.query(
    'REVOKE ALL PRIVILEGES ON DATABASE "esavdo_session_test" FROM session_test_runtime',
  );
  await dataSource.query(
    'GRANT CONNECT ON DATABASE "esavdo_session_test" TO session_test_runtime',
  );
  await dataSource.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
  await dataSource.query(
    'REVOKE ALL PRIVILEGES ON SCHEMA public FROM session_test_runtime',
  );
  await dataSource.query(
    'GRANT USAGE ON SCHEMA public TO session_test_runtime',
  );
  for (const table of ['users', 'auth_sessions', 'auth_session_events']) {
    await dataSource.query(
      `REVOKE ALL PRIVILEGES ON TABLE public."${table}" FROM session_test_runtime`,
    );
  }
  await dataSource.query(
    'GRANT SELECT ON TABLE public."users" TO session_test_runtime',
  );
  await dataSource.query(
    'GRANT UPDATE ("updated_at") ON TABLE public."users" TO session_test_runtime',
  );
  await dataSource.query(
    'GRANT SELECT, INSERT ON TABLE public."auth_sessions" TO session_test_runtime',
  );
  await dataSource.query(
    'GRANT UPDATE ("revoked_at", "last_seen_at") ON TABLE public."auth_sessions" TO session_test_runtime',
  );
  await dataSource.query(
    'GRANT INSERT ON TABLE public."auth_session_events" TO session_test_runtime',
  );
}

async function assertConnectedTestDatabase(
  dataSource: DataSource,
  expectedUser: string,
): Promise<void> {
  const rows = (await dataSource.query(
    `SELECT current_database() AS database_name,
            inet_server_port() AS server_port,
            current_setting('server_version') AS server_version,
            current_user AS database_user`,
  )) as Array<{
    database_name: string;
    server_port: number;
    server_version: string;
    database_user: string;
  }>;
  const actual = rows[0];
  if (
    actual?.database_name !== SESSION_TEST_DATABASE_TARGET.database ||
    Number(actual.server_port) !== 5432 ||
    !actual.server_version.startsWith('17.') ||
    actual.database_user !== expectedUser
  ) {
    throw new Error(
      'Refusing PostgreSQL integration tests: connected PostgreSQL identity did not match the isolated test target',
    );
  }
}

export async function initializeSessionTestDatabase(): Promise<DataSource> {
  assertSessionTestContainer();
  const dataSource = createSessionTestDataSource();

  await dataSource.initialize();
  try {
    await assertConnectedTestDatabase(
      dataSource,
      SESSION_TEST_DATABASE_TARGET.username,
    );
    await dataSource.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
    await dataSource.runMigrations({ transaction: 'all' });
    await provisionSessionRuntimeRole(dataSource);
    return dataSource;
  } catch (error) {
    await dataSource.destroy();
    throw error;
  }
}

export async function initializeSessionRuntimeDataSource(): Promise<DataSource> {
  assertSessionTestContainer();
  const dataSource = createSessionRuntimeDataSource();

  await dataSource.initialize();
  try {
    await assertConnectedTestDatabase(
      dataSource,
      SESSION_TEST_RUNTIME_TARGET.username,
    );
    return dataSource;
  } catch (error) {
    await dataSource.destroy();
    throw error;
  }
}
