# Notification PostgreSQL DBA Evidence

**Audit date:** 2026-12-20
**Status:** Evidence report only — no DBA/Platform approval is granted.
**Scope:** Repository evidence and published technical behavior relevant to Notification outbox schema, migrations, and workers.

## 1. Scope and evidence standard

Repository and database review was read-only; this report is the only file created. No production database was contacted, no SQL was executed against a database, and no migration, schema, source, or test file was changed. `VERIFIED` means supported by repository artifacts or the cited PostgreSQL/TypeORM technical documentation. It does not mean the production service has the stated version, setting, permission, or behavior. `UNVERIFIED` means deployment evidence is absent or contradictory. `REQUIRES_DBA_APPROVAL` marks target-specific feasibility and operational decisions for DBA/Platform.

## 2. Findings summary

| Topic | Status | Finding |
|---|---|---|
| Production PostgreSQL version and runtime configuration | `UNVERIFIED` | Application and migration DataSources use environment variables and do not query or pin a server version. `PROJECT_CONTEXT.md:9` says PostgreSQL 17, but the implementation plan still says the supported target is TBD. PostgreSQL 17 is pinned by local integration-test containers only. |
| TypeORM 1.1.3 and `pg` package compatibility | `VERIFIED` | `package-lock.json` resolves TypeORM 1.1.3 and `pg` 8.23.1. TypeORM 1.1.3 declares peer range `pg: ^8.5.1`, which includes 8.23.1. This verifies the locked package-range relationship, not the production runtime or target-server compatibility. |
| PostgreSQL features (`SKIP LOCKED`, JSONB, partial indexes, deferred FK) | `VERIFIED` / `UNVERIFIED` | PostgreSQL 17 documentation confirms these features and their semantics. Their availability and exact behavior on the actual production target remain `UNVERIFIED` pending target evidence. |
| Migration transaction behavior | `VERIFIED` | The migration DataSource sets `migrationsTransactionMode: 'all'`, and the current TypeORM 1.1.3 migration executor describes `all` as one transaction for the migration run. `CREATE INDEX CONCURRENTLY` cannot run inside a transaction block, so it conflicts with this mode. |
| Notification outbox indexes, constraints, and worker locks | `REQUIRES_DBA_APPROVAL` | The contract has a concrete proposal, but no Notification schema exists. DBA/Platform must review exact DDL, FK actions, query plans, locks, target version, permissions, and rollout impact before schema implementation or migration approval. |

## 3. Production version and configuration evidence

### Repository evidence

- [`src/app.module.ts:27-43`](src/app.module.ts) configures TypeORM with `type: 'postgres'`, host/port/username/password/database from `DB_*`, TLS options from `DB_SSL` / `DB_SSL_CA`, `autoLoadEntities: true`, and `synchronize: false`. The port defaults to 5432. The application configuration does not pin or inspect `server_version`.
- [`src/database/production-migration.config.ts:24-44`](src/database/production-migration.config.ts) uses `MIGRATION_DB_*` values (with documented fallbacks for some connection fields), loads compiled `dist/database/migrations/*.js`, sets `migrationsTransactionMode: 'all'`, and keeps `synchronize: false`. It also does not identify the connected server version.
- [`src/database/postgres-ssl.config.ts:10-39`](src/database/postgres-ssl.config.ts) shows TLS is selected from environment values. If the SSL mode is unset, the function returns `false`; this proves code behavior only, not the actual production environment value. [`docs/production-migrations.md:34-48`](docs/production-migrations.md) says production should explicitly set and verify TLS as required by the endpoint.
- [`PROJECT_CONTEXT.md:9`](PROJECT_CONTEXT.md) states “Database: PostgreSQL 17”. This is a repository-level declaration, not runtime evidence.
- [`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:292`](CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md) says to pin the supported PostgreSQL version and that the version is currently TBD. The same plan at `:364` requires pinning the target before treating CI as authoritative.
- [`test/postgres/cart.compose.yml:3`](test/postgres/cart.compose.yml) uses `postgres:17`. [`test/cart-test-data-source.ts:254-268`](test/cart-test-data-source.ts) checks the connected isolated test database reports a version beginning with `17.`. These establish a test target only. The Notification contract also explicitly distinguishes this from production evidence at [`NOTIFICATION_TECHNICAL_CONTRACT.md:23-26`](NOTIFICATION_TECHNICAL_CONTRACT.md).
- [`docs/production-migrations.md:21-53`](docs/production-migrations.md) describes a one-off release migration job, separate migration role, TLS environment behavior, and the `all` transaction setting. It is an operational runbook, not proof of the deployed values or current database state.

### Conclusion

**Production PostgreSQL version: `UNVERIFIED`.** The repository contains a PostgreSQL 17 test image and a context statement naming PostgreSQL 17, but no production inventory, deployment manifest, managed-service specification, or approved runtime `server_version` evidence. This conflicts with the plan’s explicit TBD. Do not infer production version 17 from test configuration or project context. DBA/Platform must reconcile the documentation and provide sanitized evidence for the supported and deployed target.

Production settings that remain unverified include server/managed-service version, endpoint and topology, TLS values and trust roots, database encoding/collation/time zone, isolation level, connection and worker budgets, timeouts, extension inventory, privileges, and migration history. No secrets or connection strings should be supplied as evidence.

## 4. TypeORM and `pg` compatibility

**Package relationship: `VERIFIED`.** [`package.json:36,40,44`](package.json) declares `@nestjs/typeorm`, `pg: ^8.23.1`, and `typeorm: ^1.1.3`. [`package-lock.json:5596-5609`](package-lock.json) locks `pg` to 8.23.1. [`package-lock.json:6618-6621,6646-6657`](package-lock.json) locks TypeORM to 1.1.3 and records its `pg: ^8.5.1` peer dependency. The locked driver version satisfies that declared range. The app and migration DataSources both specify the `postgres` type; TypeORM’s PostgreSQL driver documentation identifies `pg` as the driver package ([TypeORM PostgreSQL driver](https://dev.typeorm.io/docs/drivers/postgres/)).

This does **not** prove that the production artifact has exactly these lockfile-resolved modules, that the deployed Node.js runtime matches the lockfile’s engine requirements, or that every proposed SQL feature works against the deployed PostgreSQL service. DBA/Platform should verify the release artifact’s package-lock provenance, target server, and approved integration-test matrix. The locked `pg` version is not a PostgreSQL server version.

## 5. PostgreSQL feature evidence

The behavior below is documented for PostgreSQL 17. Linking PostgreSQL 17 documentation is a technical capability reference, not a claim that production runs PostgreSQL 17.

| Feature | Technical capability status | Production-target status | DBA/Platform disposition |
|---|---|---|---|
| `FOR UPDATE SKIP LOCKED` | PostgreSQL permits row-locking clauses with `SKIP LOCKED`; locked rows are skipped. PostgreSQL warns this presents an inconsistent view and is suitable for queue-like multi-consumer work rather than general reads. `SKIP LOCKED` does not remove ordinary table-level lock acquisition. See [PostgreSQL 17 `SELECT`](https://www.postgresql.org/docs/17/sql-select.html). **`VERIFIED`** for documented PostgreSQL 17 capability. | **`UNVERIFIED`** until production version/service is known. | **`REQUIRES_DBA_APPROVAL`** for target adoption and operational limits. Suitable to evaluate for short outbox/delivery claims, not proof of correctness by itself. |
| `JSONB` | PostgreSQL has a native `jsonb` type and JSON indexes. It normalizes representation: insignificant whitespace and object-key order are not preserved, and duplicate object keys are reduced to the last value. See [PostgreSQL 17 JSON types](https://www.postgresql.org/docs/17/datatype-json.html). **`VERIFIED`** for documented PostgreSQL 17 capability. | **`UNVERIFIED`** on the production target. | **`REQUIRES_DBA_APPROVAL`** for target behavior; payload/PII use also requires Security/Privacy approval. The contract’s same-key payload comparison must use its stated JSONB semantics and versioned payload schema, not raw-text equality. |
| Partial indexes and partial unique indexes | PostgreSQL supports indexes with a predicate, including uniqueness over only rows satisfying the predicate. Planner use depends on it recognizing the query predicate. See [PostgreSQL 17 partial indexes](https://www.postgresql.org/docs/17/indexes-partial.html). Existing code already creates partial unique indexes in [`1796070000000-CreateProductsAndVariants.ts:52`](src/database/migrations/1796070000000-CreateProductsAndVariants.ts) and [`1796090000000-CreateProductRevisions.ts:27`](src/database/migrations/1796090000000-CreateProductRevisions.ts). **`VERIFIED`** for documented capability and existing source pattern. | **`UNVERIFIED`** for production performance and predicate/query plans. | **`REQUIRES_DBA_APPROVAL`** for exact indexes and plans. Keep predicates aligned with worker eligibility filters; verify representative data and prepared-query behavior. |
| Deferred foreign keys | PostgreSQL supports `DEFERRABLE` / `INITIALLY DEFERRED` for `REFERENCES` constraints and checks deferred constraints at transaction end. `RESTRICT` is not deferrable. Deferrable constraints cannot be `ON CONFLICT` arbiters. See [PostgreSQL 17 `CREATE TABLE`](https://www.postgresql.org/docs/17/sql-createtable.html) and [`INSERT`](https://www.postgresql.org/docs/17/sql-insert.html). **`VERIFIED`** for documented capability. | **`UNVERIFIED`** on the production target. | **`REQUIRES_DBA_APPROVAL`** for target/schema applicability. The Notification contract does not require a deferred cycle. Prefer parent-first insert order and immediate FKs unless a concrete cycle is proven. If a deferrable unique/FK is used, review interactions with conflict-based idempotent inserts. |
| Transactional DDL / migration transactions | Ordinary `CREATE INDEX` can run inside a transaction block. `CREATE INDEX CONCURRENTLY` cannot. A standard index build can block writes during its build. See [PostgreSQL 17 `CREATE INDEX`](https://www.postgresql.org/docs/17/sql-createindex.html). TypeORM’s migration setup documents `all` as one transaction around the run ([TypeORM migration setup](https://typeorm.io/docs/migrations/setup/)); the local TypeORM 1.1.3 package’s migration executor also documents and implements the `all` mode. **`VERIFIED`** for documented PostgreSQL and TypeORM behavior. | **`UNVERIFIED`** for target-specific operational impact. | **`REQUIRES_DBA_APPROVAL`** for whether each production migration’s locks/duration are acceptable. |

### Existing extension dependency

Existing migrations use `uuid_generate_v4()` (for example, [`1796240000000-CreateWarehousesAndInventory.ts:21,42,57`](src/database/migrations/1796240000000-CreateWarehousesAndInventory.ts)). The production migration runbook states that `uuid-ossp` must already exist and the migration does not create it ([`docs/production-migrations.md:55-60`](docs/production-migrations.md)). The isolated Cart test runner creates the extension in its disposable test database at [`test/cart-test-data-source.ts:279`](test/cart-test-data-source.ts). Whether production has this extension is **`UNVERIFIED`**; obtain DBA evidence before relying on the same UUID default for new Notification tables.

## 6. Migration runner and operational constraints

### Verified repository behavior

1. Production migration commands are explicit `migration:show` and `migration:run` scripts using the compiled DataSource ([`package.json:12-13`](package.json)); documentation says to run them as a one-off release job and not during application startup ([`docs/production-migrations.md:21-25`](docs/production-migrations.md)).
2. The migration source glob is `dist/database/migrations/*.js`, and `synchronize` is false ([`src/database/production-migration.config.ts:40-44`](src/database/production-migration.config.ts)).
3. `migrationsTransactionMode: 'all'` is configured in production migration options and in the existing configuration spec (`src/database/production-migration.config.ts:42`; `src/database/production-migration.config.spec.ts:68`). Current TypeORM 1.1.3 documentation/type and executor describe transaction choices `all`, `each`, and `none`, with `all` wrapping the migration batch in one transaction.
4. A migration with `transaction = false` cannot opt out while the global mode is `all`; the TypeORM migration interface permits per-migration transaction override only in `each` or `none`. See the installed TypeORM 1.1.3 `MigrationInterface` declaration and the official [TypeORM transaction-mode documentation](https://typeorm.io/docs/migrations/faking/).
5. PostgreSQL disallows `CREATE INDEX CONCURRENTLY` within a transaction block. Therefore a migration containing it cannot run under the current `all` mode as configured. A normal `CREATE INDEX` is transactional but can block writes; choosing between these methods is an operational review, not an automatic schema choice.
6. The current Notification contract proposes new queue tables and partial readiness/lease indexes, and states that exact FK deletion actions are unresolved ([`NOTIFICATION_TECHNICAL_CONTRACT.md:48-50,73-79,96-101,128-131,176-178`](NOTIFICATION_TECHNICAL_CONTRACT.md)). These are not existing tables or approved DDL.

### Resulting migration boundary

The current runner is transaction-friendly for atomic additive table/constraint/index creation, subject to lock duration. It does not support a `CREATE INDEX CONCURRENTLY` statement in the same run. Do not silently switch transaction mode, split a migration, or accept blocking DDL to work around this. If production scale makes concurrent index construction necessary, DBA/Platform must first approve a separate migration execution design and operational runbook. No migration is authorized by this report.

## 7. Notification outbox database and locking requirements

The design below summarizes `NOTIFICATION_TECHNICAL_CONTRACT.md`; all of it remains a **proposal**, not an approved schema. Contract references are included so DBA review can focus on concrete requirements.

### 7.1 Constraints and relationships to review

- **Outbox identity/deduplication:** PK `(id)`, non-partial `UNIQUE (producer, event_key)`, state `CHECK`, and nonnegative attempt-count `CHECK` (contract §4.1, lines 73-79). Same key/same versioned payload is intended as an idempotent no-op; same key/different content is an integrity conflict.
- **Message ownership:** FK from message to outbox; unique `(outbox_event_id, recipient_subject_id, template_key)`; a composite unique target `(id, outbox_event_id, recipient_subject_id)` for delivery ownership (contract §4.2, lines 96-101). Recipient/account-deletion FK action remains unresolved.
- **Delivery ownership/deduplication:** composite FK tying `(message_id, outbox_event_id, recipient_subject_id)` to the exact message; unique `(outbox_event_id, channel, recipient_subject_id)` (contract §4.3, lines 126-131). Confirm all tuple orders, nullability, and delete actions; do not rely on loose independent FKs for ownership consistency.
- **Attempts:** FK to delivery and unique `(delivery_id, attempt_no)` (contract §4.4, around lines 140-149). Retention and deletion policy remain open.
- **Foreign-key-side indexes:** PostgreSQL creates indexes for referenced primary/unique keys, but not generally for the referencing columns. Add child-side FK indexes where delete/update checks, joins, or worker operations need them; validate with actual plans rather than indexing every column by default.
- **Partial queue indexes:** outbox ready rows `(available_at, id)` for `pending`/`retry_wait`, and expired leases `(lease_until, id)` for `processing`; delivery equivalents for `queued`/`retry_wait` and expired `leased` rows (contract §4.1 line 77 and §4.3 line 130). These are partial, non-unique work indexes. Use predicates matching the claim query; validate query plans and DDL effects. The contract does not require a partial unique deduplication key.
- **`ON CONFLICT` behavior:** keep the event deduplication unique key non-deferrable if it is to be inferred as an `ON CONFLICT` arbiter. PostgreSQL documents that deferrable constraints cannot serve as arbiters. For partial unique indexes, the conflict target must be inferable from the index columns and predicate. The proposed producer key is an ordinary non-partial unique key, which avoids predicate ambiguity.
- **FK lock effects:** inserting/updating child references can acquire key-share protection on parent keys; unique checks can wait for concurrent transactions; FK cascades/restrict checks and triggers may add locks. Treat them as part of the lock design, keep each worker transaction short, and avoid locking unrelated business aggregates from a notification worker.

### 7.2 Worker locking proposal

The contract proposes short claim transactions using `SELECT ... FOR UPDATE SKIP LOCKED`, ordered deterministically by `(available_at, id)`, then updating status and a fresh lease token before commit (§7.1; claim examples around lines 232-250). Provider calls happen after that commit. Result persistence uses a new transaction and includes the lease token in the update predicate so stale workers cannot overwrite a newer claim (§7.2). This is a reasonable queue-worker pattern to test, but it is not a guarantee against all blocking: table-level DDL locks, FK/unique checks, long-running transactions, and resource saturation can still delay workers.

Review and test the following before approval:

1. Claim query and matching partial index for both pending and expired-lease paths. A combined `OR` predicate may plan differently than separate claim queries; inspect plans on a representative target.
2. Fencing semantics: every state transition/heartbeat is conditional on `id`, expected state, and current lease token; stale updates affect zero rows.
3. Worker lock order: outbox claim/update, then message/delivery creation in deterministic key/ID order; delivery claim/update, then attempt row. External network calls must be outside DB transactions. Where a business transaction writes an outbox row, it must insert it last per the repository’s global lock protocol and use that same transaction’s `EntityManager`.
4. FK/unique contention and duplicate races with independent worker connections. A `SKIP LOCKED` test must establish disjoint claims, not infer safety from one worker.
5. Connection-pool and worker concurrency budget. The repository config does not show a Notification worker pool size or production PostgreSQL connection limit; Platform/SRE must provide those values.
6. Error handling for migrations and workers: approved statement/lock timeouts, DDL release window, queue backlog behavior, dead-letter retention/replay authority, and monitoring. These decisions are not supplied by the database feature documentation.

## 8. DBA/Platform questions and closure evidence

No answer is assumed. Each item requires recorded evidence or an explicit role decision.

| # | Question for DBA/Platform | Evidence required to close |
|---|---|---|
| 1 | What PostgreSQL service and exact supported/deployed major/minor versions apply to production, staging, and integration CI? Does the “PostgreSQL 17” context statement describe production or only the intended/test baseline? | Approved environment/version matrix, sanitized server inventory or managed-service configuration, plus reconciliation of `PROJECT_CONTEXT.md:9` with `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:292,364`. No credentials or production connection string. |
| 2 | Does the actual target support the proposed `SKIP LOCKED`, JSONB, partial-index, composite-FK, and deferred-FK behavior required by the pinned TypeORM/`pg` artifact? | DBA-reviewed feature compatibility statement tied to exact target version/service, followed by isolated PostgreSQL integration tests against that approved target version. |
| 3 | What read-only operational values govern queue/migration design: transaction isolation, connection limit, role pool budgets, statement/lock timeouts, long-transaction policy, storage/IO limits, and required availability window? | Sanitized configuration export or DBA-approved fact sheet. Values must not include secrets. SRE/Platform confirms worker and application connection budget. |
| 4 | Is `uuid-ossp` installed in each target, or is a separately approved UUID-generation approach required? | Approved extension inventory / migration prerequisite evidence. This repository’s existing migrations call `uuid_generate_v4()` and the production runbook says the extension is a prerequisite. |
| 5 | Which database roles own Notification objects, run migrations, and run the application/workers? What exact DDL and DML privileges are allowed? | Role/ownership matrix and privilege review, including extension privileges and permission to create tables, indexes, constraints, triggers/functions if later proposed. |
| 6 | Can the proposed ordinary indexes be created within `migrationsTransactionMode: 'all'` within the accepted DDL lock window? Is any queue table expected to be sufficiently large at migration time to require concurrent index creation? | Reviewed DDL, expected table sizes, lock/statement timeout plan, representative non-production execution/lock observations, and explicit approval. If concurrent creation is needed, separately approve migration mode/runbook; do not assume current `all` mode can execute it. |
| 7 | Are the proposed outbox/message/delivery/attempt FKs, uniqueness constraints, delete actions, and checks acceptable, including FK-side indexing and child/parent lock behavior? | DBA-reviewed final constraint map and migration SQL; evidence that referenced composite unique targets exist and ownership cannot be cross-wired; approved delete/retention decisions from the correct domain approvers where required. DBA technical review does not choose Privacy/Legal retention policy. |
| 8 | Do the exact queue claim queries use the proposed partial indexes under the target planner and real prepared-query form? | `EXPLAIN (ANALYZE, BUFFERS)` or safer representative non-production query-plan evidence for each worker path, with skewed/realistic queue states and documented expected scan/latency behavior. Do not run against production as part of this request. |
| 9 | What concurrency, pool, failover, and lock-wait behavior is expected during worker replica scaling and failover? | Approved worker/database capacity envelope and real PostgreSQL concurrency test results for disjoint claims, stale leases, duplicate keys, rollback, and worker crash recovery, against a non-production target matching the approved version. |
| 10 | What migration evidence is required before/after an approved rollout? | Runbook naming `migration:show`, backup/restore rehearsal evidence, migration-role use, lock monitoring/timeout, post-DDL verification, and recovery/forward-fix procedure. The current repo runbook already requires a one-off migration job and backup/restore planning. |

## 9. Approval boundary and current conclusion

- **Verified:** locked package relationship; repository DataSource and migration settings; TypeORM `all` transaction mode; the test-only PostgreSQL 17 target; PostgreSQL 17’s documented capabilities and limitations.
- **Unverified:** deployed production version and values, actual extension/role inventory, effective TLS/configuration, target query plans, runtime artifact, and production lock/availability characteristics.
- **Requires DBA/Platform approval:** supported target, extension/role prerequisites, final indexes and constraints, FK actions where policy owners have determined them, queue claim plan, migration lock/transaction plan, worker connection/capacity budget, and release evidence.

The `NOTIFICATION_TECHNICAL_CONTRACT.md` remains Proposed and does not authorize schema work or production activation. This report grants no migration, implementation, or deployment approval. Legal, Privacy, Security, Product, and Provider decisions remain with their respective owners; DBA/Platform technical feasibility review cannot replace those approvals.

## 10. Technical references

- [PostgreSQL 17 `SELECT` and row-locking clauses](https://www.postgresql.org/docs/17/sql-select.html)
- [PostgreSQL 17 JSON types](https://www.postgresql.org/docs/17/datatype-json.html)
- [PostgreSQL 17 partial indexes](https://www.postgresql.org/docs/17/indexes-partial.html)
- [PostgreSQL 17 `CREATE TABLE` and deferrable constraints](https://www.postgresql.org/docs/17/sql-createtable.html)
- [PostgreSQL 17 `INSERT` and `ON CONFLICT`](https://www.postgresql.org/docs/17/sql-insert.html)
- [PostgreSQL 17 `CREATE INDEX`](https://www.postgresql.org/docs/17/sql-createindex.html)
- [TypeORM migration setup and transaction mode](https://typeorm.io/docs/migrations/setup/)
- [TypeORM migration transaction overrides](https://typeorm.io/docs/migrations/faking/)
- [TypeORM PostgreSQL driver](https://dev.typeorm.io/docs/drivers/postgres/)
