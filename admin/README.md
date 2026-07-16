# PeerTute Staff Console

The internal **admin web app** — a separate React + Vite SPA that talks to the same PeerTute
API as the user app (staff-only endpoints under `/api/admin`). It is **not** bundled into the
Flutter user app.

Design direction — *"Signal"*: a trust-and-safety operations console. A dark queue rail with
live pending counts, one teal accent, a functional status/severity system (teal = ok, amber =
pending/grace, red = flagged/banned/expired), and all machine data (ids, amounts, refs,
timestamps) set in monospace. Fully responsive — the rail collapses to a drawer on mobile so
staff can action urgent items on a phone (FR-9.9).

## Run it

The API must be running first (see `../api`), with the database up and migrated.

```bash
npm install
npm run dev        # http://localhost:5174  (proxies /api → http://localhost:3000)
```

Sign in with a staff account. In development the API **bootstraps a first admin** on startup
if the `staff_user` table is empty, using `STAFF_BOOTSTRAP_EMAIL` / `STAFF_BOOTSTRAP_PASSWORD`
from the repo-root `.env` (defaults: `admin@peertute.local` / `ChangeMe123!`). Change these
before any non-local use, and create further staff from the admin API (`POST /api/admin/staff`).

```bash
npm run build      # type-check + production bundle to dist/
```

## Screens

| Route | Purpose | FR |
|-------|---------|----|
| `/` | Dashboard — queue depths + marketplace vitals | 9.1 |
| `/moderation` | Reports queue (resolve / issue weighted strike) + flagged sessions (force-resolve) | 9.3 |
| `/verifications` | Approve / reject tutor verification (gates search discoverability) | 9.4 |
| `/users` | Search accounts, view strikes/status, ban / reinstate | 9.2 |
| `/subscriptions` | Plans + mobile-money status; comp / extend / cancel | 9.5 |
| `/audit` | Every state-changing staff action | 9.7 |

Roles are scoped (FR-9.8): moderators can work the queues and verifications; **admin-only**
actions (ban/unban, subscription comp/extend/cancel) are hidden from moderators in the UI and
enforced on the server.

## Notes

- Auth: staff JWT (separate secret from user auth) with transparent refresh on 401 (`src/api.ts`).
- No component library or web fonts — a single hand-written design system in `src/styles.css`
  (system sans + system monospace), so there are no external runtime dependencies.
