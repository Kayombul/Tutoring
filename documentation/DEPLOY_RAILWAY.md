# Deploying PeerTute to Railway

**Created 2026-08-17.** Covers `LAUNCH_CHECKLIST.md` Track B. Assumes the Track A items are
done — Railway account with a payment method, and ideally the domain.

Repo files this relies on: `Dockerfile`, `railway.json`, `.dockerignore` (all at the repo root).

---

## What gets deployed where

| Piece | Where | Cost |
|---|---|---|
| API (`api/`) | Railway service, from the root `Dockerfile` | ~$5/mo |
| Postgres | Railway managed database | ~$5/mo |
| Admin console (`admin/`) | Cloudflare Pages (static build) | free |
| Attachments + verification docs | Cloudflare R2 | ~$0 at pilot scale |
| Flutter app | Play Store, built locally | — |

**Pick an EU region** when creating the service. Railway defaults to US; EU is materially
closer to Zambia and the region cannot be changed later without recreating the service.

---

## 1. Create the services

1. New project → **Deploy from GitHub repo** → `Kayombul/PeerTute`, branch `main`.
2. Railway reads `railway.json` and builds with the root `Dockerfile`. **Leave the service root
   as the repo root** — the image needs both `api/` and `db/`, so pointing it at `api/` breaks
   the migration step.
3. Add **New → Database → PostgreSQL** in the same project.

## 2. Set the environment variables

In the API service's Variables tab. `DATABASE_URL` should reference the database service rather
than being pasted, so it survives a credential rotation:

```
DATABASE_URL=${{Postgres.DATABASE_URL}}
NODE_ENV=production
```

**Secrets — generate fresh values, do not copy the dev ones.** Every `dev-*-change-me` in
`.env.example` is public in the repo:

```
JWT_ACCESS_SECRET=          # openssl rand -base64 48
JWT_REFRESH_SECRET=
JWT_GOOGLE_PENDING_SECRET=
JWT_STAFF_ACCESS_SECRET=
MOMO_WEBHOOK_SECRET=
```

Generating all five at once, ready to paste into Railway's variables editor:

```bash
for k in JWT_ACCESS_SECRET JWT_REFRESH_SECRET JWT_GOOGLE_PENDING_SECRET JWT_STAFF_ACCESS_SECRET MOMO_WEBHOOK_SECRET; do echo "$k=$(openssl rand -base64 48 | tr -d '
')"; done
```

Run it in a terminal, copy the output straight into Railway, and close the terminal. Do not
save the output to a file in the repo.

**Staff bootstrap** — an admin is created from these on first boot if no staff exist. Use a real
address and a strong password, and change the password after first login:

```
STAFF_BOOTSTRAP_EMAIL=
STAFF_BOOTSTRAP_PASSWORD=
```

**Must NOT be set in production:**

```
ALLOW_TEST_GOOGLE_TOKENS    # leave unset. It is opt-in and fail-closed; setting it true
                            # would make the API accept the e2e suite's sentinel auth tokens.
```

**Launch-window switches** (see `URGENT_BUGS.md` item 15 — both revert in December):

```
BILLING_ENABLED=false
AUTO_APPROVE_TUTORS=true
```

**Business config:**

```
SUBSCRIPTION_PRICE_ZMW=69
SUBSCRIPTION_PRICE_STUDENT_PLUS_ZMW=10
SUBSCRIPTION_PRICE_TUTOR_PRO_ZMW=99
SUBSCRIPTION_CURRENCY=ZMW
SUBSCRIPTION_GRACE_DAYS=5
BOOKING_REQUEST_TIMEOUT_HOURS=12
TIMER_STALL_HOURS=24
PAYMENT_ACK_WINDOW_HOURS=48
SESSION_STOP_CONFIRM_MINUTES=30
UPLOAD_MAX_BYTES=8388608
```

**Storage — R2** (the local-disk driver does not survive a redeploy):

```
STORAGE_DRIVER=s3
STORAGE_S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
STORAGE_S3_REGION=auto
STORAGE_S3_BUCKET=peertute-uploads
STORAGE_S3_ACCESS_KEY_ID=
STORAGE_S3_SECRET_ACCESS_KEY=
STORAGE_S3_FORCE_PATH_STYLE=true
```

**Keep the bucket private.** It holds national IDs, student IDs and live selfies. The API
streams them to staff through an authenticated endpoint; it never needs public object URLs.

**Email + CORS** (once the domain is verified in Resend):

```
RESEND_API_KEY=                 # the key already in the local .env
RESEND_FROM_EMAIL=PeerTute <noreply@peertute.app>
PASSWORD_RESET_URL=https://peertute.app/reset-password
CORS_ORIGINS=https://<admin-console-domain>
```

`CORS_ORIGINS` matters only for the admin console: in production the API allows no browser
origin unless it is listed. The Flutter app is unaffected — native HTTP is not subject to CORS.

## 3. First deploy

Railway runs `preDeployCommand` before the release goes live:

```
node /app/db/scripts/migrate.js
```

That applies all 28 migrations against the empty database. **If it fails, the release is
rejected and the old version keeps serving** — which is the behaviour you want.

Then seed the catalog once, from the Railway shell:

```bash
node /app/db/scripts/seed.js
```

This creates the university, school, program, the five courses, meetup locations, credential
types and badges. It creates **no users**. (The seed was broken until 2026-08-16 — it omitted
`program.university_id`, which only fails against an empty catalog. Fixed, but if you see that
error you are on an old commit.)

## 4. Point the app at it

The API base URL is compile-time in the Flutter app. A release build without this flag ships
pointing at localhost and reaches nothing:

```bash
flutter build appbundle --release --dart-define=API_BASE_URL=https://<railway-domain>/api
```

## 5. Verify before announcing

- `GET https://<domain>/api/health` returns 200.
- Sign up a real account from a phone on mobile data, not campus wifi.
- Confirm the boot log shows both launch-window warnings — if it does not, the flags did not
  take effect and tutors are sitting unverified.
- Become a tutor, confirm you appear in search immediately.
- Password reset arrives in a real inbox (needs the Resend domain verified).

---

## The e2e suite refuses to touch this

`api/test/guard-local-only.ts` aborts the suite unless `DATABASE_URL` and `API_BASE_URL` both
point at loopback, and refuses outright when `NODE_ENV=production`. The suite creates and
deletes accounts and sweeps test data on teardown, so pointed at the deployed database it would
delete real users — and nothing else in the stack would stop it.

`PEERTUTE_ALLOW_NONLOCAL_TESTS=true` is the only way past it. Set that against a throwaway CI
database and nothing else, ever.

## What has been verified without Docker

Docker is still not installed on the dev machine, so the first real `docker build` happens on
Railway. The runtime stage was reproduced by hand on 2026-08-18 — production-only install, the
compiled `dist/`, and config from the environment rather than a `.env` file — and the two
failure modes that would have cost a day on deploy day are ruled out:

- **Every file the Dockerfile COPYs exists** in the build context, lockfiles included, and
  `.dockerignore` excludes nothing the image needs.
- **`npm ci --omit=dev` produces a tree the server boots from.** The API started and served
  `/api/health`, and a login attempt reached the database and returned a real 401 — so nothing
  needed at runtime is stranded in `devDependencies`.
- **argon2 ships a musl build** (`prebuilds/linux-x64/argon2.musl.node`), so the alpine
  native-module mismatch this section used to warn about cannot occur.
- **`migrate.js` runs cwd-independently with env-only config**, which is exactly how Railway
  invokes it as `preDeployCommand` from `/app`.

Note that `/api/health` answers before the database is reachable — it is a liveness check, not a
readiness check. After the first deploy, confirm the database separately (step 5) rather than
reading a green healthcheck as proof the service is wired up.

What remains genuinely untested is the **build** stage: `npm ci` and `prisma generate` running
under node:24-alpine. A failure there never replaces the current release.
