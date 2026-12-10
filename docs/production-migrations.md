# Production database migrations

Production schema changes are a deliberate release step. Application startup
does not run migrations, and TypeORM schema synchronization stays disabled.

## Build and migration commands

Build the release artifact in CI with development dependencies available, then
publish the resulting `dist` directory and production dependencies. The
migration commands use the compiled DataSource and only load
`dist/database/migrations/*.js`:

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd run migration:show
npm.cmd run migration:run
npm.cmd run start:prod
```

Run `migration:show` and `migration:run` as a one-off release job, never as part
of application startup. The migration job should use a separate database role
that owns the schema objects. The backend runtime must use its restricted
application role. The migration DataSource requires `MIGRATION_DB_USERNAME`
and `MIGRATION_DB_PASSWORD`; it does not fall back to application credentials.

Connection settings can be supplied as `MIGRATION_DB_HOST`,
`MIGRATION_DB_PORT`, and `MIGRATION_DB_DATABASE`. If omitted, those three
settings fall back to `DB_HOST`, `DB_PORT`, and `DB_DATABASE`. The runtime
credentials `DB_USERNAME` and `DB_PASSWORD` are not used by the migration
DataSource. Supply secrets through the deployment secret manager, not source
control or command-line arguments.

Application and migration connections use the same verified TLS policy by
default. Set `DB_SSL=true` for a TLS-required production endpoint and, when a
private CA is used, provide its PEM certificate as `DB_SSL_CA` through the
secret manager. Application TLS always verifies the server certificate.

The migration connection inherits `DB_SSL` and `DB_SSL_CA` unless
`MIGRATION_DB_SSL` or `MIGRATION_DB_SSL_CA` is explicitly set. These migration
variables allow a different policy or trust root when the migration endpoint
differs. A migration-specific `false` overrides `DB_SSL=true`; a migration CA
overrides the application CA. SSL mode values must be `true` or `false`; a CA
is rejected when the effective SSL mode is disabled. Local development can
omit `DB_SSL` and both CA variables, leaving TLS disabled. Escaped `\n`
sequences in CA environment values are converted to PEM newlines. Never disable
certificate verification to work around an untrusted or mismatched server
certificate; install the correct CA and use the database's verified hostname.

The migration DataSource pins `synchronize: false` and
`migrationsTransactionMode: 'all'`. Do not change these settings to make a
migration appear successful without reviewing its transaction and locking
requirements.

## Prerequisites for `1796240000000-CreateWarehousesAndInventory`

Before scheduling the release, have the database owner verify:

1. `uuid-ossp` is installed in the target database; this migration uses
   `uuid_generate_v4()` and does not create the extension.
2. The `admin` role exists, because the migration adds warehouse/inventory
   permissions to that role.
3. The TypeORM migrations table records all prerequisite migrations, including
   the users, roles/permissions, seller profiles, products, and product variant
   migrations. Do not infer production state from local or integration DBs.
4. The migration role can perform the required DDL and permission inserts, and
   the application role is not the owner of `inventory_movements` or able to
   alter its triggers. The append-only triggers alone do not protect against
   an object owner or superuser disabling them.
5. The target has an approved maintenance/lock plan. Adding
   `inventory_source` and its validated check constraint alters the existing
   `product_variants` table; assess long-running transactions, table size,
   lock wait and statement timeout policy before execution.

The following read-only checks illustrate the first two prerequisites; run
them only against the approved target after access has been authorized:

```sql
SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'uuid-ossp') AS has_uuid_ossp;
SELECT EXISTS (SELECT 1 FROM public.roles WHERE key = 'admin') AS has_admin_role;
```

Use `migration:show` to review pending migrations before applying them. After
the run, verify the recorded migration name, inventory tables, constraints,
indexes, permissions, and both append-only triggers before deploying code that
depends on them.

## Backup and recovery

Before the migration, take a consistent backup using the organization-approved
backup process and verify it by restoring to an isolated database. For a manual
custom-format PostgreSQL backup, the command shape is:

```powershell
pg_dump --format=custom --file=<protected-backup-file> --dbname=<approved-db-connection>
pg_restore --list <protected-backup-file>
```

`pg_restore --list` checks that the archive can be read; it does not replace a
restore rehearsal. Protect the backup as production data and follow the
organization's retention and access rules.

The migration's `down()` intentionally refuses to drop the inventory schema
after warehouses, inventory rows, movements, or cut-over variants exist. Do not
use `migration:revert` as the normal application rollback plan. Once inventory
data is live, roll back application code only if the previous version is known
to tolerate the additive schema and its data. Otherwise retain the schema and
deploy a forward fix. Never delete movement history to force a schema rollback.
