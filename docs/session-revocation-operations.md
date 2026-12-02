# Session Revocation production operations

This document describes rollout and database-role requirements. It does not
assume the deployed database, role names, migration runner, backup provider, or
deployment topology. Substitute real role identifiers only after the database
owner verifies them. None of the SQL below has been run against production.

## Runtime and migration roles

The application runtime role must not be a superuser, own the session/audit
objects, or be a member of the migration/DDL role. Migrations run with a
separate owner role. The runtime role needs `INSERT` on the append-only audit
table and no `SELECT`, `UPDATE`, `DELETE`, `TRUNCATE`, `TRIGGER`, or ownership
rights there. The session routes do not read audit rows.

The following is a template for the Session Revocation paths. Set the psql
identifier variable to a verified runtime role before running it. It does not
replace permissions required by other application modules.

```sql
-- psql identifier variable; replace with a role confirmed by the DBA.
\set runtime_role actual_runtime_role

REVOKE ALL PRIVILEGES ON TABLE public.auth_session_events FROM PUBLIC;
REVOKE ALL PRIVILEGES ON TABLE public.auth_session_events FROM :"runtime_role";
GRANT INSERT ON TABLE public.auth_session_events TO :"runtime_role";

GRANT SELECT ON TABLE public.users TO :"runtime_role";
-- The current service uses SELECT ... FOR UPDATE on users to serialize
-- session changes. The column grant is for that row lock, not user updates.
GRANT UPDATE (updated_at) ON TABLE public.users TO :"runtime_role";

GRANT SELECT, INSERT ON TABLE public.auth_sessions TO :"runtime_role";
GRANT UPDATE (revoked_at, last_seen_at)
  ON TABLE public.auth_sessions TO :"runtime_role";
```

The runtime role must not own these tables or inherit stronger privileges from
another role. `REVOKE` does not remove an owner's implicit rights and does not
neutralize privileges inherited through role membership. Check ownership,
superuser flags, role memberships, `PUBLIC` grants, and effective privileges
before and after applying a grant plan. Keep the session event table owner and
trigger DDL under the migration role. The append-only trigger blocks ordinary
DML; role separation is what prevents the application role from disabling it.

If ownership must be transferred, verify both role identities and the existing
object owners first. The following is a separate, approval-required template;
it is intentionally not run by this repository:

```sql
\set migration_role actual_migration_role
ALTER TABLE public.auth_sessions OWNER TO :"migration_role";
ALTER TABLE public.auth_session_events OWNER TO :"migration_role";
ALTER FUNCTION public.prevent_auth_session_event_mutation()
  OWNER TO :"migration_role";
```

For example, after substituting the verified runtime role, check effective
privileges with:

```sql
SELECT
  has_table_privilege(:'runtime_role', 'public.auth_session_events', 'INSERT') AS can_insert,
  has_table_privilege(:'runtime_role', 'public.auth_session_events', 'SELECT') AS can_select,
  has_table_privilege(:'runtime_role', 'public.auth_session_events', 'UPDATE') AS can_update,
  has_table_privilege(:'runtime_role', 'public.auth_session_events', 'DELETE') AS can_delete,
  has_table_privilege(:'runtime_role', 'public.auth_session_events', 'TRUNCATE') AS can_truncate,
  has_table_privilege(:'runtime_role', 'public.auth_session_events', 'TRIGGER') AS can_trigger;
```

Expected audit results are `can_insert = true` and every other result `false`.
Also verify the role does not own the table, is not a superuser, and cannot
`SET ROLE` to its owner. Do not use the migration role for application traffic.

## Production migration and backend rollout

The session migration's production status is unknown and must be checked by the
deployment owner. Do not infer it from the local test database.

1. Take a consistent, approved backup of the production database and verify
   that the backup can be restored to an isolated environment. Preserve the
   existing `auth_session_events` history if the schema is already present.
2. Confirm the migration runner, migration-role identity, current migration
   table state, and `uuid-ossp` availability with the database owner. Use the
   deployment's approved TypeORM migration runner; do not enable
   `synchronize` or automatic migration execution.
3. Apply the additive migrations with the separate migration role, in order:
   `CreateAuthSessionsAndEvents1796200000000`, then
   `ConstrainAuthSessionEventReasons1796210000000`. Do not edit or rerun older
   migration files.
4. Before starting the new backend version, verify the two tables, their
   indexes/FK/check constraints, both audit triggers, and the recorded
   migration names. Confirm that a normal runtime identity cannot update,
   delete, truncate, or alter the audit table, while it can insert events and
   update only the required session columns.
5. Start the backend version that writes `sid`-linked sessions only after the
   schema and grants are verified. The previous backend version can remain
   available during the additive migration step.

If backend rollback is needed after session events exist, roll back the
application version while retaining the additive schema and audit data. The
session migration's `down()` drops the event table and permanently removes its
history. Do not run it in production after audit data has been written unless
the history has first been archived, independently verified, and the data
owner has approved that loss. A normal cleanup process must never delete audit
rows.

## Audit reason values

Only these reasons are valid for session events:

- `user_logout`
- `user_requested`
- `user_logout_all`

Login events use a null reason. Reasons are server-selected constants, not
request input. Do not append free-form text, credentials, tokens, IP addresses,
or User-Agent data. The reason constraint migration is `NOT VALID` so it does
not rewrite or delete pre-existing audit history; PostgreSQL still enforces the
constraint for new rows.

## Guard/revoke concurrency semantics

The JWT guard verifies the session against PostgreSQL for each request. A
request that passes this check may already be in flight when another request
revokes that session; revocation does not cancel work that has already passed
the guard. For high-risk business mutations, recheck the caller's session
inside the same transaction that performs the mutation, using the same
serialization/lock order as session revocation. This repository does not add
that recheck to unrelated business mutations.

Session revoke transactions lock the user first, then lock relevant session
rows, and evaluate expiry with the wall clock after those locks are acquired.
This serializes login/revoke-all and competing revocations for a user, while
preserving exact affected-row counts. Keep the lock order consistent in any
future session operation.
