# PeerTute — API (NestJS)

The single REST backend shared by the Flutter user app and the React admin app. It owns
**all** business logic and is the only thing that touches Postgres. Prisma is used
**queries-only** — the schema is owned by the raw SQL migrations in `../db/migrations`.

## Prerequisites

- Node 18+ (developed on 22)
- A running Postgres with the schema applied — see [`../db/README.md`](../db/README.md).
  For local dev: `powershell -File ../db/scripts/pg-dev.ps1 start`, then apply migrations.
- `DATABASE_URL` in the **repo-root `.env`** (shared with the `db/` tooling).

## Setup

```bash
npm install
npm run db:pull   # introspect the live DB into prisma/schema.prisma (queries-only)
npm run db:gen    # generate the typed client into src/generated/prisma
npm run build
node dist/main.js  # or: npm run start:dev
```

Health check: `GET http://localhost:3000/api/health` → `{ "status": "ok", "db": "up" }`.

## Tests

E2E specs are **HTTP integration tests against a running server** — Prisma 7's client loads
a WASM query compiler via dynamic `import()`, which Jest's default CommonJS VM can't do, so
we don't boot Nest in-process. Start the server, then run the suite:

```bash
node dist/main.js            # in one terminal (DB must be up + migrated)
npm run test:e2e             # in another (override target with API_BASE_URL)
```

Covers the full auth flow: signup, login, `/me`, refresh rotation, logout/revocation, and
validation (weak password, duplicate email). A hermetic unit-test setup for Prisma-backed
services will likely use Vitest (native ESM/dynamic-import) — a later decision.

## Auth endpoints

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| POST | `/api/auth/signup` | — | Create account (email, password, name, phone); returns tokens |
| POST | `/api/auth/login` | — | Exchange credentials for tokens |
| POST | `/api/auth/refresh` | refresh token | Rotate: new access + refresh, old refresh revoked |
| POST | `/api/auth/logout` | refresh token | Revoke the presented refresh token |
| GET | `/api/auth/me` | access token | Current account |

Access tokens are 15-min JWTs; refresh tokens are opaque, stored **hashed** (`user_refresh_token`),
rotated on refresh and revoked on logout. Passwords are argon2id.

## Other endpoints (all require an access token)

**Academics (reference data)** — `GET /api/universities`, `/api/universities/:id/schools`,
`/api/schools/:id/programs`, `/api/programs/:id/courses`, `/api/universities/:id/meetup-locations`.

**Profiles** — `GET/PUT /api/me/student-profile` (setting `programId` derives + validates the
school/university); `POST /api/me/tutor-registration`, `GET/PUT /api/me/tutor-profile`,
`PUT /api/me/tutor-profile/specializations`.

**Tutor search** — `GET /api/tutors?courseId=&universityId=&minRate=&maxRate=&q=&availableOnly=&page=&pageSize=`
returns eligible tutors (approved + subscribed, not banned/lapsed) ranked by rating, each with an
`occupied` flag (true while a session is in progress). `GET /api/tutors/:id` returns the public
profile (courses, rating, recent reviews). Note: tutors only appear in search once **verification
is approved** — that approval is the admin app's job (not yet built), so exercising search against
real data currently requires approving a tutor directly in the DB.

**Bookings / session state machine** — `POST /api/bookings` (student), `GET /api/bookings` (history,
filter `role`/`status`), `GET /api/bookings/:id`. Transitions (participant-guarded, server-enforced):
`:id/accept`, `:id/decline` (tutor), `:id/cancel` (before start), `:id/timer/start`, `:id/timer/stop`,
`:id/payment-ack`, `PUT :id/location`. Lifecycle: `requested → confirmed → in_progress → completed → closed`
with `declined/expired/cancelled/stalled/staff_flagged` off-ramps. A session goes `in_progress` only when
**both** timers start and `completed` only when **both** stop (agreeing durations; else `disputed`).
Timeouts are driven by a cron sweep (`SessionMaintenanceService`): request expiry (12h), disputed-timer
auto-resolve to the lower duration after 24h, and payment-ack timeout. `POST /api/maintenance/session-sweep`
triggers it manually (dev/test only — blocked in production).

**Reviews** — `POST /api/bookings/:id/reviews` (rating 1–5 + optional comment) is **two-directional**:
a participant reviews the other party, allowed only on a `closed` session, one review per author per
session. `GET /api/bookings/:id/reviews` lists a session's reviews (participant-only); `GET /api/me/reviews`
lists reviews you've received. Reviews feed the tutor aggregate rating and write to the `xp_event` ledger
(`review_left` cosmetic; `review_received_high` eligible for 4–5★) — the Phase-2 engagement UI is computed
from that ledger.

**Reports + weighted strikes** — `POST /api/reports` (`reportType` misconduct/no_show/other, `reason`,
optional `sessionId`); `GET /api/me/reports`. Weighting (FR-6.3) is server-enforced: a report between
accounts with **shared session history** auto-issues a weighted strike (misconduct/other = 1.0, no_show =
0.5) that counts toward a ban; a report between **strangers** is recorded but carries no weight until staff
review. Three weighted strikes auto-ban the target (blocked at login and hidden from search), pending staff
review. The reporter never sees the enforcement outcome.

**Messaging** — session-scoped chat (FR-5.1 / FR-2.5 negotiation). `POST /api/bookings/:id/messages`
(participants only) and `GET /api/bookings/:id/messages` (chronological, with `after=<id>` for polling
new messages, `before=<id>` for scroll-up, and `limit`). REST-only today; a realtime WebSocket push
gateway is the planned upgrade — clients can poll `after` in the meantime.

**Subscriptions (mobile money)** — tutor screen (FR-7.6): `GET /api/me/subscription`, `PUT
/api/me/subscription/payment-method` (provider + number; only a **masked** ref is stored),
`POST /api/me/subscription/pay` (202 — requests a collection; **never** marks paid on the request),
`PUT /api/me/subscription/auto-renew`, `GET /api/me/subscription/payments`. The aggregator confirms
asynchronously at `POST /api/webhooks/momo` (shared-secret header, not JWT) → subscription becomes
`active`. A daily sweep (and the non-prod `POST /api/maintenance/subscription-sweep`) drives renewals
(due → `grace` + collection) and grace-lapse (`grace` → `expired`, leaving search). The provider is an
abstraction (`MockMomoGateway` in dev) — swap in Flutterwave/MoneyUnify without touching the logic.

> **Price is a business decision, left unset.** `SUBSCRIPTION_PRICE_ZMW` is blank on purpose; the API
> returns **503** on any collection until it's set. To exercise the flow locally, start the server with a
> placeholder, e.g. `SUBSCRIPTION_PRICE_ZMW=150 node dist/main.js` (PowerShell:
> `$env:SUBSCRIPTION_PRICE_ZMW='150'; node dist/main.js`). The subscription e2e suite requires this.

**Admin API (`/api/admin`)** — the internal staff backend for the (separate) admin web app.
Staff authenticate separately from users (`POST /api/admin/auth/login`, own JWT secret). A
**bootstrap admin** is created on first startup from `STAFF_BOOTSTRAP_EMAIL`/`STAFF_BOOTSTRAP_PASSWORD`
when the staff table is empty. Endpoints (role-scoped — destructive actions are admin-only):
dashboard + audit log, staff management, users (list/get/**ban**/**unban**), moderation
(reports queue / resolve / issue weighted strike, flagged sessions / force-resolve), verification
review (list / **approve** / **reject**), and subscription management (extend-trial / comp / cancel).
Every state-changing action is written to `admin_action` (audit trail). Tutors submit for
verification via `POST /api/me/tutor-verification` (result-slip + live-photo refs) → staff approve →
the tutor becomes discoverable in search.

### Timezone

The API pins its DB connection to **UTC** (`PrismaService`). Run the Postgres cluster in UTC too if you
can — the Prisma 7 pg adapter mis-parses `timestamptz` from a non-UTC session, skewing timestamp reads.

## Prisma notes (v7 — driver adapters)

Prisma 7 differs from older majors:

- The connection URL lives in **`prisma.config.ts`**, not `schema.prisma` (the schema
  `datasource` block only names the provider).
- The client is generated by the new **`prisma-client`** generator into
  `src/generated/prisma` (gitignored). Import from there:
  `import { PrismaClient } from './generated/prisma/client'`.
- Runtime connects through the **`@prisma/adapter-pg`** driver adapter over node-postgres
  (see `src/prisma/prisma.service.ts`) — there is no bundled query-engine binary.
- We never run `prisma migrate`. After changing the SQL migrations and re-applying them,
  run `npm run db:pull && npm run db:gen` to resync the client.

## Layout

```
src/
├── main.ts               # bootstrap: global /api prefix, ValidationPipe
├── app.module.ts         # ConfigModule (root .env) + feature modules
├── prisma/               # PrismaModule + PrismaService (global)
├── health/               # GET /api/health (liveness + DB ping)
└── generated/prisma/     # generated Prisma client (gitignored)
```
