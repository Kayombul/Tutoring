# PeerTute — Database

The raw SQL migrations in `migrations/` are the **single source of truth** for the
schema (the schema is the contract). No ORM owns the schema: the API uses Prisma
in **queries-only** mode, introspected from whatever these migrations produce.

## Layout

```
db/
├── migrations/          # 0001_init … 0004_payments — immutable, applied in order
├── scripts/
│   ├── pg-dev.ps1       # start/stop a local portable Postgres (dev, no admin)
│   ├── migrate.js       # thin runner: applies pending migrations, tracks schema_migrations
│   └── seed.js          # idempotent minimal dev seed
├── seed/                # (reserved for larger seed data sets)
└── package.json         # standalone tooling deps (pg, dotenv)
```

## Local dev setup

Connection details live in the repo-root `.env` (`DATABASE_URL`). Dev defaults to a
portable Postgres 16 on `127.0.0.1:5433`, database `peertute`.

```powershell
# 1. One-time: create + start the local cluster, role, and database
powershell -File db/scripts/pg-dev.ps1 init

# 2. Install tooling deps and apply migrations
cd db
npm install
npm run migrate          # apply pending migrations
npm run migrate:status   # show applied/pending without changing anything
npm run seed             # minimal reference data (idempotent)
```

Later sessions just need `pg-dev.ps1 start` before `npm run migrate`.

## Rules

- **Migrations are immutable.** The runner stores a checksum per file; editing an
  already-applied migration is rejected. Change the schema by adding a new
  `NNNN_description.sql` file, never by editing an applied one.
- Each migration brackets itself in `BEGIN; … COMMIT;`. The runner strips the outer
  transaction and re-wraps the file **plus** its ledger row in one transaction, so a
  failed migration leaves no partial state.
- After changing the schema, re-run Prisma introspection in `api/` (`npx prisma db pull`)
  so the client matches — Prisma never writes the schema here.
