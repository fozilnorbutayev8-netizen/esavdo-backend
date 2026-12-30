# Cart–Catalog PostgreSQL Concurrency Report

## Recorded Cart–Catalog result

This section records the result reported for the completed Cart–Catalog concurrency run. It does not claim that the suite was re-executed successfully during the current Inventory test task.

- Cart PostgreSQL integration suite: **29/29 passed**.
- Cart unit suite: **27/27 passed**.
- Build, lint, and `git diff --check`: **passed**.
- Four Cart–Catalog scenarios were exercised in both lock orders, for eight deterministic concurrency tests:
  - Cart POST against Variant price update.
  - Cart PATCH against Variant archive.
  - Cart POST against Product suspension.
  - Cart POST against Category deactivation.
- The tests observed PostgreSQL backend PIDs, `wait_event_type = 'Lock'`, and `pg_blocking_pids()` to confirm the lock waits before releasing their barriers.
- The prior run reported that the protected Docker containers were unchanged and its uniquely named temporary PostgreSQL container, volume, and network were removed.

## Runner isolation evidence

The reviewed `test:cart:pg` runner creates a per-run Compose project, PostgreSQL container, named volume, and network using a random 128-bit run ID. The Compose file contains one `postgres:17` service and binds the generated host port to `127.0.0.1`. The test DataSource uses the dedicated `esavdo_cart_test` database and rejects alternate connection settings.

Before cleanup, the runner checks the generated project’s exact container, volume, and network set and validates their identity, labels, image, mount, and network. A failed identity check makes cleanup fail closed. The protected container names are listed in the test datasource allowlist checks.

## Inventory concurrency follow-up

The first runner attempt in the Inventory task could not reach the Docker Engine API at `npipe:////./pipe/dockerDesktopLinuxEngine`; it produced no test result. After Docker Desktop was restarted, read-only checks showed Docker Desktop running, the `desktop-linux` Engine available, and the four protected containers in their expected listed states.

The runner was then re-audited and executed using its isolated resources. The combined Cart, Catalog, and Inventory PostgreSQL suite passed **31/31 tests** on two consecutive successful runs. The latest run ID was `9be5c878a1a2be0470302ac8ad68a803`; it included explicit balance-versus-ledger assertions. Runner output showed its generated container, volume, and network removed. A final read-only Docker check found no container, volume, or network with the latest run ID.

The protected containers remained unchanged after the run: `esavdo-postgres` (`2848e7155143`) and `esavdo-redis` (`7674efc6de09`) remained healthy and running; `esavdo-seaweedfs` (`f7a0e0681114`) remained healthy and running; `esavdo-session-revocation-pg-test` (`7eb082a0d451`) remained stopped.

## Remaining coverage gaps

- No application Product/Variant hard-delete endpoint exists, so hard-delete coverage is limited to the database constraint tests described below.
- The Cart–Catalog and hard-delete test results do not establish Inventory reservation concurrency or any Checkout behavior.

## Cart–Catalog hard-delete race follow-up

### Application and database delete paths

- `src/products/products.controller.ts` exposes Variant archive, not a Product or Variant hard-delete endpoint. `ProductsService.archiveVariant()` changes the archive state; it does not delete a row. No Product/Variant delete path was found in the inspected Product controller/service code.
- `src/database/migrations/1796070000000-CreateProductsAndVariants.ts` defines Product foreign keys to SellerProfile and Category with `ON DELETE RESTRICT`, a ProductVariant-to-Product `ON DELETE RESTRICT` foreign key, and a `BEFORE UPDATE OR DELETE` trigger that raises `P0001` for ProductVariant hard deletion.
- `src/database/migrations/1796230000000-CreateCarts.ts` defines `cart_items.variant_id` with `ON DELETE RESTRICT` and a supporting index. Product hard deletion in the tested fixture is rejected by the ProductVariant foreign key (`23503`); Variant hard deletion is rejected first by the existing trigger (`P0001`).
- Since no application hard-delete endpoint exists, the delete statement in the new cases is direct SQL and is explicitly labeled a **DB constraint** test. This does not claim an HTTP delete contract.

### Deterministic race coverage and outcomes

The PostgreSQL suite now has eight POST/PATCH cases: Product and ProductVariant hard-delete statements are tested with Cart POST and Cart PATCH, under both observed queue orders. Two further cases check Cart GET while a Product or ProductVariant hard-delete statement is queued. Barriers and `pg_stat_activity`/`pg_blocking_pids()` observations confirm the relevant PostgreSQL lock waits before release; the Cart-first cases additionally probe and confirm that the Cart backend holds the target catalog row lock.

| Scenario | Verified ordering and outcome |
| --- | --- |
| Cart POST/PATCH first | The Cart request reaches its test-only write barrier while holding the Product or Variant row lock. The direct SQL delete waits, then is rejected (`23503` for Product, `P0001` for ProductVariant). Cart returns its expected success status (POST `201`, PATCH `200`); the target row remains and final Cart state is readable. |
| Direct delete queued first | A test transaction holds the target row; DELETE is observed as its first waiter, then the Cart write is observed waiting behind that DELETE. After the blocker releases, DELETE is rejected by the existing constraint/trigger and Cart succeeds. This establishes queue ordering, not a claim that the delete already owns the row lock while it is waiting. |
| Cart GET during queued delete | GET returns `200` while the direct delete statement waits on the test blocker. The delete is then rejected and a later GET still returns the Cart item. GET itself uses no transaction or row lock in the inspected implementation, so a reverse GET-first lock-order case does not apply. |

All race helpers compare PostgreSQL deadlock counters before and after each case; no deadlock increase was observed. The suite also asserts HTTP results, target-row survival, persisted Cart item quantity and a final GET response.

### Verification and cleanup

- `npm.cmd run test:cart:pg`: **41/41 passed**, including the 10 new hard-delete cases.
- `npm.cmd test -- src/modules/cart/cart.service.spec.ts src/products/products.service.spec.ts`: **40/40 passed**.
- A broader run that also included `src/products/product-revisions.service.spec.ts` had **16 failures in that existing suite** (its mocked Product lookup returned no row, causing `NotFoundException`; one revision approval mock also returned no revision). This follow-up did not change or attempt to repair those mocks because they are outside the hard-delete test scope.
- `npm.cmd run build`: **passed**.
- `npm.cmd run lint`: **exit 0**, with five warnings in the existing PostgreSQL runner files (`test/run-cart-pg-integration.spec.ts` and `.mjs`); no warning points to the hard-delete test additions.
- `git diff --check`: **passed**; Git printed its existing line-ending notice for `src/app.module.ts`.
- The test runner reported cleanup of its uniquely named temporary PostgreSQL container, volume, and network (run ID `3c3235bf92d9fca29ee0411d74c9cf1f`). A separate post-run Docker CLI check could not be performed in the current PowerShell session because `docker` was not on PATH and the previously recorded executable path was unavailable. The runner’s own pre-cleanup ownership checks and cleanup output are the available cleanup evidence for this run.

### Remaining limits

- There is no application Product/Variant hard-delete route to exercise over HTTP; these tests validate the current PostgreSQL trigger/FK behavior only.
- Cart GET has no row-locking transaction, so it is tested for nonblocking behavior while a delete is queued, not as a competing lock-order participant.
- The observed results apply to this isolated test database and the tested paths. They do not establish behavior for production data, a future hard-delete endpoint, Checkout, or Reservation.
