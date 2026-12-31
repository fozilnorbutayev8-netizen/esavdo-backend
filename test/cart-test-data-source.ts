import { AddCheckoutQuotePolicySnapshot1796310000000 } from '../src/database/migrations/1796310000000-AddCheckoutQuotePolicySnapshot.js';
import { CreatePaymentAndOutboxFoundation1796300000000 } from '../src/database/migrations/1796300000000-CreatePaymentAndOutboxFoundation.js';
import { PAYMENT_ENTITIES } from '../src/modules/payments/payment-foundation.entity.js';
import { OutboxEvent } from '../src/modules/outbox/outbox-event.entity.js';
import { AddCheckoutScopedTargets1796250000000 } from '../src/database/migrations/1796250000000-AddCheckoutScopedTargets.js';
import { CreateCheckoutQuoteEvidence1796260000000 } from '../src/database/migrations/1796260000000-CreateCheckoutQuoteEvidence.js';
import { CreateCheckoutClaimsAndParentOrders1796270000000 } from '../src/database/migrations/1796270000000-CreateCheckoutClaimsAndParentOrders.js';
import { CreateSellerOrdersAndOrderItems1796280000000 } from '../src/database/migrations/1796280000000-CreateSellerOrdersAndOrderItems.js';
import { CreateInventoryReservations1796290000000 } from '../src/database/migrations/1796290000000-CreateInventoryReservations.js';
import { execFileSync } from 'node:child_process';
import { DataSource } from 'typeorm';
import { CHECKOUT_EVIDENCE_ENTITIES } from '../src/modules/checkout/quote-evidence.entity.js';
import { CheckoutClaim, OrderOperationClaim } from '../src/modules/checkout/checkout-claim.entity.js';
import { INVENTORY_RESERVATION_ENTITIES } from '../src/modules/inventory/reservations/inventory-reservation.entity.js';
import { ParentOrder } from '../src/modules/orders/parent-order.entity.js';
import { SellerOrder } from '../src/modules/orders/seller-order.entity.js';
import { OrderItem } from '../src/modules/orders/order-item.entity.js';
import type { DataSourceOptions } from 'typeorm';
import { describeDockerCliError, resolveDockerCli } from './docker-cli.mjs';
import { AuthSession } from '../src/modules/auth/sessions/auth-session.entity.js';
import { Permission } from '../src/modules/roles/permission.entity.js';
import { Role } from '../src/modules/roles/role.entity.js';
import { SellerProfile } from '../src/modules/sellers/seller-profile.entity.js';
import { User } from '../src/modules/users/user.entity.js';
import { AttributeDefinition } from '../src/products/categories/attribute-definition.entity.js';
import { AttributeOption } from '../src/products/categories/attribute-option.entity.js';
import { AttributeOptionTranslation } from '../src/products/categories/attribute-option-translation.entity.js';
import { AttributeTranslation } from '../src/products/categories/attribute-translation.entity.js';
import { CategoryAttribute } from '../src/products/categories/category-attribute.entity.js';
import { Category } from '../src/products/categories/category.entity.js';
import { CategoryTranslation } from '../src/products/categories/category-translation.entity.js';
import { ProductAttributeValue } from '../src/products/product-attribute-value.entity.js';
import { ProductImage } from '../src/products/product-image.entity.js';
import { Product } from '../src/products/product.entity.js';
import { ProductVariant } from '../src/products/product-variant.entity.js';
import { CreateCarts1796230000000 } from '../src/database/migrations/1796230000000-CreateCarts.js';
import { CreateWarehousesAndInventory1796240000000 } from '../src/database/migrations/1796240000000-CreateWarehousesAndInventory.js';
import { AddRolesAndPermissions1795894739297 } from '../src/database/migrations/1795894739297-AddRolesAndPermissions.js';
import { CreateProductsAndVariants1796070000000 } from '../src/database/migrations/1796070000000-CreateProductsAndVariants.js';
import { CreateAttributesAndTranslations1796050000000 } from '../src/database/migrations/1796050000000-CreateAttributesAndTranslations.js';
import { CreateCategoryAttributes1796060000000 } from '../src/database/migrations/1796060000000-CreateCategoryAttributes.js';
import { CreateProductAttributeValues1796080000000 } from '../src/database/migrations/1796080000000-CreateProductAttributeValues.js';
import { AddProductReviewMetadata1796110000000 } from '../src/database/migrations/1796110000000-AddProductReviewMetadata.js';
import { ArchiveProductAttributeValues1796120000000 } from '../src/database/migrations/1796120000000-ArchiveProductAttributeValues.js';
import { CreateCategoriesAndTranslations1796030000000 } from '../src/database/migrations/1796030000000-CreateCategoriesAndTranslations.js';
import { CreateSellerProfiles1796012769000 } from '../src/database/migrations/1796012769000-CreateSellerProfiles.js';
import { AddPasswordSetupToken1795789822572 } from '../src/database/migrations/1795789822572-AddPasswordSetupToken.js';
import { CreateUsers1795789822571 } from '../src/database/migrations/1795789822571-CreateUsers.js';

function requiredEnvironmentValue(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Refusing Cart PostgreSQL tests: required runtime setting ${name} is missing`);
  }
  return value;
}

const runId = requiredEnvironmentValue('CART_TEST_RUN_ID');
if (!/^[0-9a-f]{32}$/.test(runId)) {
  throw new Error('Refusing Cart PostgreSQL tests: runtime identifier is outside the allowlist');
}

const runtimePort = Number(requiredEnvironmentValue('CART_TEST_POSTGRES_PORT'));
if (!Number.isInteger(runtimePort) || runtimePort < 49152 || runtimePort > 65535) {
  throw new Error('Refusing Cart PostgreSQL tests: runtime port is outside the ephemeral-port allowlist');
}

const runtimePassword = requiredEnvironmentValue('CART_TEST_POSTGRES_PASSWORD');
if (!/^[A-Za-z0-9_-]{40,}$/.test(runtimePassword)) {
  throw new Error('Refusing Cart PostgreSQL tests: runtime password does not meet the generated format');
}

const expectedProject = `esavdo-cart-integration-${runId}`;
const expectedContainer = `esavdo-cart-pg-test-${runId}`;
const expectedVolume = `esavdo_cart_pg_test_data_${runId}`;
if (
  requiredEnvironmentValue('CART_TEST_CONTAINER_NAME') !== expectedContainer ||
  requiredEnvironmentValue('CART_TEST_VOLUME_NAME') !== expectedVolume
) {
  throw new Error('Refusing Cart PostgreSQL tests: runtime resource names are outside the generated allowlist');
}

export const CART_TEST_DATABASE_TARGET = Object.freeze({
  type: 'postgres' as const,
  host: '127.0.0.1',
  port: runtimePort,
  username: 'cart_test',
  password: runtimePassword,
  database: 'esavdo_cart_test',
});

const CART_TEST_DOCKER = Object.freeze({
  cli: resolveDockerCli(),
  context: 'desktop-linux',
  container: expectedContainer,
  containerIdPattern: /^[0-9a-f]{64}$/i,
  image: 'postgres:17',
  project: expectedProject,
  service: 'cart-postgres',
  network: `${expectedProject}_default`,
  hostBinding: `5432/tcp=127.0.0.1:${runtimePort};`,
  volume: expectedVolume,
  volumeBinding: `${expectedVolume}=/var/lib/postgresql/data;`,
  protectedContainers: [
    'esavdo-postgres',
    'esavdo-redis',
    'esavdo-seaweedfs',
    'esavdo-session-revocation-pg-test',
  ],
});

type PostgresOptions = Extract<DataSourceOptions, { type: 'postgres' }>;
type Target = Pick<PostgresOptions, 'type' | 'host' | 'port' | 'database'>;

export function assertCartTestDatabaseTarget(target: Target): void {
  if (
    target.type !== CART_TEST_DATABASE_TARGET.type ||
    target.host !== CART_TEST_DATABASE_TARGET.host ||
    target.port !== CART_TEST_DATABASE_TARGET.port ||
    target.database !== CART_TEST_DATABASE_TARGET.database
  ) {
    throw new Error('Refusing Cart PostgreSQL tests: database target is outside the dedicated test allowlist');
  }
}

export function assertSafeCartTestDataSourceOptions(options: PostgresOptions): void {
  assertCartTestDatabaseTarget(options);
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
  const allowedExtra = new Set(['application_name', 'connectionTimeoutMillis']);
  const extraKeys = Object.keys(candidate.extra ?? {});
  if (
    candidate.url !== undefined ||
    candidate.connectionString !== undefined ||
    candidate.socketPath !== undefined ||
    candidate.replication !== undefined ||
    candidate.service !== undefined ||
    candidate.ssl !== undefined ||
    candidate.options !== undefined ||
    candidate.username !== CART_TEST_DATABASE_TARGET.username ||
    candidate.password !== CART_TEST_DATABASE_TARGET.password ||
    extraKeys.some((key) => !allowedExtra.has(key)) ||
    candidate.extra?.application_name !== 'esavdo-cart-postgres-integration-test'
  ) {
    throw new Error('Refusing Cart PostgreSQL tests: alternate or unsafe connection options are forbidden');
  }
}

function docker(args: string[]): string {
  try {
    return execFileSync(CART_TEST_DOCKER.cli, args, {
      encoding: 'utf8',
      timeout: 10_000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch (error) {
    throw new Error(`Refusing Cart PostgreSQL tests: ${describeDockerCliError(error, CART_TEST_DOCKER.cli)}`);
  }
}

export function assertCartTestContainer(): void {
  if (docker(['context', 'show']) !== CART_TEST_DOCKER.context) {
    throw new Error('Refusing Cart PostgreSQL tests: Docker context is not the dedicated local context');
  }
  const name = docker(['inspect', '--format', '{{.Name}}', CART_TEST_DOCKER.container]);
  const id = docker(['inspect', '--format', '{{.Id}}', CART_TEST_DOCKER.container]);
  const image = docker(['inspect', '--format', '{{.Config.Image}}', CART_TEST_DOCKER.container]);
  const state = docker(['inspect', '--format', '{{.State.Status}}', CART_TEST_DOCKER.container]);
  const health = docker(['inspect', '--format', '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}', CART_TEST_DOCKER.container]);
  const project = docker(['inspect', '--format', '{{index .Config.Labels "com.docker.compose.project"}}', CART_TEST_DOCKER.container]);
  const service = docker(['inspect', '--format', '{{index .Config.Labels "com.docker.compose.service"}}', CART_TEST_DOCKER.container]);
  const port = docker(['port', CART_TEST_DOCKER.container, '5432/tcp'])
    .split(/\r?\n/)
    .map((line) => `${line.endsWith(`:${runtimePort}`) ? '5432/tcp=' : ''}${line};`)
    .join('');
  const volumeBinding = docker(['inspect', '--format', '{{range .Mounts}}{{.Name}}={{.Destination}};{{end}}', CART_TEST_DOCKER.container]);
  const networks = docker(['inspect', '--format', '{{range $name, $network := .NetworkSettings.Networks}}{{$name}};{{end}}', CART_TEST_DOCKER.container]);
  const volumeName = docker(['volume', 'inspect', '--format', '{{.Name}}', CART_TEST_DOCKER.volume]);
  const volumeProject = docker(['volume', 'inspect', '--format', '{{index .Labels "com.docker.compose.project"}}', CART_TEST_DOCKER.volume]);
  const volumeLabel = docker(['volume', 'inspect', '--format', '{{index .Labels "com.docker.compose.volume"}}', CART_TEST_DOCKER.volume]);

  const mismatches = [
    CART_TEST_DOCKER.protectedContainers.includes(name.replace(/^\//, '')) && 'protected-container-name',
    name !== `/${CART_TEST_DOCKER.container}` && 'container-name',
    !CART_TEST_DOCKER.containerIdPattern.test(id) && 'container-id',
    image !== CART_TEST_DOCKER.image && 'image',
    state !== 'running' && 'state',
    health !== 'healthy' && 'health',
    project !== CART_TEST_DOCKER.project && 'compose-project',
    service !== CART_TEST_DOCKER.service && 'compose-service',
    port !== CART_TEST_DOCKER.hostBinding && 'host-port-binding',
    volumeBinding !== CART_TEST_DOCKER.volumeBinding && 'volume-binding',
    networks !== `${CART_TEST_DOCKER.network};` && 'network',
    volumeName !== CART_TEST_DOCKER.volume && 'volume-name',
    volumeProject !== CART_TEST_DOCKER.project && 'volume-project',
    volumeLabel !== 'cart_pg_test_data' && 'volume-label',
  ].filter((mismatch): mismatch is string => Boolean(mismatch));
  if (mismatches.length) {
    throw new Error(
      `Refusing Cart PostgreSQL tests: container target mismatched allowlist checks (${mismatches.join(', ')})`,
    );
  }
}

function createCartTestDataSource(): DataSource {
  const migrations = [
    CreateUsers1795789822571,
    AddPasswordSetupToken1795789822572,
    AddRolesAndPermissions1795894739297,
    CreateSellerProfiles1796012769000,
    CreateCategoriesAndTranslations1796030000000,
    CreateAttributesAndTranslations1796050000000,
    CreateCategoryAttributes1796060000000,
    CreateProductsAndVariants1796070000000,
    CreateProductAttributeValues1796080000000,
    AddProductReviewMetadata1796110000000,
    ArchiveProductAttributeValues1796120000000,
    CreateCarts1796230000000,
    CreateWarehousesAndInventory1796240000000,
    AddCheckoutScopedTargets1796250000000,
    CreateCheckoutQuoteEvidence1796260000000,
    CreateCheckoutClaimsAndParentOrders1796270000000,
    CreateSellerOrdersAndOrderItems1796280000000,
    CreateInventoryReservations1796290000000,
    CreatePaymentAndOutboxFoundation1796300000000,
    AddCheckoutQuotePolicySnapshot1796310000000,
  ];
  let previousTimestamp = 0;
  const seenTimestamps = new Set<number>();
  for (const migration of migrations) {
    if (typeof migration !== 'function' || typeof migration.prototype?.up !== 'function') {
      throw new Error('Refusing Cart PostgreSQL tests: migration entry is not a migration class constructor');
    }
    const timestampText = migration.name.match(/(\d{13})$/)?.[1];
    const timestamp = Number(timestampText);
    if (!timestampText || !Number.isSafeInteger(timestamp) || seenTimestamps.has(timestamp) || timestamp <= previousTimestamp) {
      throw new Error(`Refusing Cart PostgreSQL tests: invalid, duplicate, or unordered migration ${migration.name}`);
    }
    seenTimestamps.add(timestamp);
    previousTimestamp = timestamp;
  }

  const options: PostgresOptions = {
    ...CART_TEST_DATABASE_TARGET,
    // Include product entity metadata so PostgreSQL integration tests can run ProductsService transactions.
    entities: [
      ...CHECKOUT_EVIDENCE_ENTITIES,
      CheckoutClaim, OrderOperationClaim, ParentOrder,
      SellerOrder, OrderItem, ...INVENTORY_RESERVATION_ENTITIES, ...PAYMENT_ENTITIES, OutboxEvent,
      User, Role, Permission, SellerProfile, AuthSession,
      Category, CategoryTranslation, CategoryAttribute, AttributeDefinition, AttributeTranslation,
      AttributeOption, AttributeOptionTranslation, Product, ProductVariant, ProductAttributeValue, ProductImage,
    ],
    migrations,
    migrationsRun: false,
    synchronize: false,
    dropSchema: false,
    logging: false,
    extra: {
      application_name: 'esavdo-cart-postgres-integration-test',
      connectionTimeoutMillis: 5_000,
    },
  };
  assertSafeCartTestDataSourceOptions(options);
  return new DataSource(options);
}

async function assertConnectedCartTestDatabase(dataSource: DataSource): Promise<void> {
  const rows = await dataSource.query(`
    SELECT current_database() AS database_name,
      inet_server_port() AS server_port,
      current_setting('server_version') AS server_version,
      current_user AS database_user
  `) as Array<{ database_name: string; server_port: number; server_version: string; database_user: string }>;
  const row = rows[0];
  if (
    row?.database_name !== CART_TEST_DATABASE_TARGET.database ||
    Number(row.server_port) !== 5432 ||
    !row.server_version.startsWith('17.') ||
    row.database_user !== CART_TEST_DATABASE_TARGET.username
  ) {
    throw new Error('Refusing Cart PostgreSQL tests: connected server identity did not match the test allowlist');
  }
}

export async function initializeCartTestDatabase(): Promise<DataSource> {
  assertCartTestContainer();
  const dataSource = createCartTestDataSource();
  await dataSource.initialize();
  try {
    assertCartTestContainer();
    await assertConnectedCartTestDatabase(dataSource);
    await dataSource.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
    await dataSource.runMigrations({ transaction: 'all' });
    return dataSource;
  } catch (error) {
    await dataSource.destroy();
    throw error;
  }
}
