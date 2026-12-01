---
name: nestjs-data
description: TypeORM and PostgreSQL persistence guidance for eSavdo. This project does not use Drizzle, Prisma or MongoDB.
---

# Persistence in a NestJS app

eSavdo uses TypeORM with PostgreSQL and `synchronize: false`. Use this skill only for the TypeORM/PostgreSQL stack; Drizzle, Prisma and MongoDB are not project choices. Schema changes require a new reversible migration and explicit user authorization before a database is changed.

## TypeORM

`TypeOrmModule.forRoot({ type, database, autoLoadEntities: true, synchronize: false })` at the root, `TypeOrmModule.forFeature([Note])` in the feature module, `@InjectRepository(Note) private readonly notes: Repository<Note>`. `synchronize: true` is for throwaway development databases only: it can drop columns and data. Use migrations otherwise.

## Rules

- Use `Repository` or a small repository/service boundary; never return ORM entities directly in public DTO responses.
- Use owner-scoped `where` conditions in queries. Do not load a record and check ownership only afterward.
- Do not read, then `save()` a whole entity for a concurrent update. Use `update({ id, ownerId }, changes)` or a query builder and check `affected`.
- Map PostgreSQL unique violations (`23505`) and foreign-key/check violations to a clear Nest exception; do not rely on pre-check alone.
- Use keyset/cursor pagination for large tables instead of `OFFSET`.
- Use `dataSource.transaction(async (manager) => ...)` for atomic read-modify-write work. Keep HTTP, queue and provider calls outside the transaction.
- Store money in UZS according to the approved decimal/integers model; do not use JavaScript floating-point arithmetic for money.
- Store timestamps in UTC (`timestamptz`) and convert at API boundaries.
- Use migrations for every schema change. `synchronize: false` is mandatory; never apply a migration without explicit user authorization.
- For large or locking-sensitive migrations, add reversible `up/down`, verify existing data, and consider an expand/contract release.

Use `postgresql-performance` for index selection, `EXPLAIN`, pooling, locking and benchmark evidence.
