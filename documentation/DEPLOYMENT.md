# PeerTute — Closed Pilot Deployment Guide

Scope: get a small number of real students/tutors at one campus using the app on a real
hosted backend, with subscriptions kept free/comped (no real mobile-money integration yet —
`MockMomoGateway` stays in place; see `PROJECT_STATUS_2026-07-18.md`'s "Open business
decisions"). This is deliberately a smaller milestone than "public launch with real
payments" — treat them as two separate efforts.

Chosen stack for this pass: **Railway** (API + Postgres), **Cloudflare R2** (object storage),
**Firebase** (push notifications + App Distribution for testers). Steps below are grouped by
what's already done in code vs. what needs your own account/browser access.

## Already done (code side, this session)

- `main.ts`: production CORS now reads `CORS_ORIGINS` (comma-separated exact origins) instead
  of having no CORS handling at all in production — needed the moment the admin console is
  hosted on a different origin than the API.
- `admin/src/api.ts`: reads `VITE_API_BASE_URL` at build time (empty by default — no change
  needed if the admin console ends up same-origin-proxied to the API).
- `app/lib/core/config.dart`: reads `--dart-define=API_BASE_URL=...` at build time (empty by
  default — dev/emulator/web behavior is unchanged).
- `app/android/`: real release signing wired up (`key.properties` + `upload-keystore.jks`,
  both gitignored, never commit either). Verified a real signed release APK builds
  (`flutter build apk --release`) and its certificate matches the new key, not the debug one.
- Storage already supports S3-compatible backends (`STORAGE_DRIVER=s3`, see
  `api/src/storage/storage.module.ts`) — no code change needed for R2, just env vars.

## Your steps

### 1. Railway — API + Postgres

1. Create a Railway project, add a **Postgres** plugin/service to it.
2. Add a second service in the same project for the API, pointed at this repo with **root
   directory `api/`**. Build command `npm run build`, start command `npm run start:prod`
   (already in `api/package.json`).
3. Set these environment variables on the API service. **Never commit real secret values to
   this file or anywhere else in the repo** — generate them fresh (e.g.
   `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` per
   secret) and paste directly into Railway's dashboard, or your password manager. A set was
   generated and given to you directly in chat when this guide was written — if you still
   have that message, those are ready to paste in now:

   ```
   DATABASE_URL=<Railway's Postgres connection string — it provides this automatically as a
                 reference variable, e.g. ${{Postgres.DATABASE_URL}}>
   PORT=3000
   NODE_ENV=production
   CORS_ORIGINS=<the admin console's real URL once you know it, comma-separated if more than one>

   JWT_ACCESS_SECRET=<generate — random 32+ bytes>
   JWT_REFRESH_SECRET=<generate — random 32+ bytes>
   JWT_GOOGLE_PENDING_SECRET=<generate — random 32+ bytes>
   JWT_STAFF_ACCESS_SECRET=<generate — random 32+ bytes>
   MOMO_WEBHOOK_SECRET=<generate — random 32+ bytes>

   GOOGLE_CLIENT_IDS=                  # leave blank — Google Sign-In stays hidden (Feature 3)
   ALLOW_TEST_GOOGLE_TOKENS=           # leave UNSET (not "true") — that flag is dev/CI only

   BOOKING_REQUEST_TIMEOUT_HOURS=12
   TIMER_STALL_HOURS=24
   PAYMENT_ACK_WINDOW_HOURS=48
   SUBSCRIPTION_PRICE_ZMW=69
   SUBSCRIPTION_CURRENCY=ZMW
   SUBSCRIPTION_GRACE_DAYS=5

   STAFF_BOOTSTRAP_EMAIL=<your real email>
   STAFF_BOOTSTRAP_PASSWORD=<generate a strong password>   # change again after your first login

   STORAGE_DRIVER=s3
   STORAGE_S3_ENDPOINT=<from Cloudflare R2, step 2>
   STORAGE_S3_REGION=auto
   STORAGE_S3_BUCKET=<from Cloudflare R2, step 2>
   STORAGE_S3_ACCESS_KEY_ID=<from Cloudflare R2, step 2>
   STORAGE_S3_SECRET_ACCESS_KEY=<from Cloudflare R2, step 2>
   STORAGE_S3_FORCE_PATH_STYLE=false
   UPLOAD_MAX_BYTES=8388608

   FIREBASE_SERVICE_ACCOUNT_JSON=<from Firebase, step 3 — leave unset initially, push just
                                   stays a no-op until you add this>
   ```

4. Run migrations against the new database once: from your machine,
   `DATABASE_URL=<Railway's Postgres URL> npm run migrate` (from `db/`), then
   `npm run migrate:status` to confirm all 21 are applied.
5. Decide what real academic-catalog data the pilot campus needs beyond the demo seed
   (`db/scripts/seed.js` currently seeds Copperbelt University with a small demo set of
   schools/programs/courses, not a full real catalog) — this is data entry, not code, and
   worth doing before real students see an empty/wrong course list.

### 2. Cloudflare R2 — object storage

1. Create a Cloudflare account (free tier is enough at this scale), create an R2 bucket.
2. Create an R2 API token (Account → R2 → Manage API Tokens) scoped to that bucket — gives
   you the access key ID + secret access key for `STORAGE_S3_ACCESS_KEY_ID`/
   `STORAGE_S3_SECRET_ACCESS_KEY` above.
3. The endpoint is `https://<account-id>.r2.cloudflarestorage.com` — use that for
   `STORAGE_S3_ENDPOINT`.

### 3. Firebase — push notifications + tester distribution

One project covers both needs.

1. Create a Firebase project (console.firebase.google.com).
2. Add an Android app with package name **`com.peertute.peertute`** (must match exactly —
   see `app/android/app/build.gradle.kts`'s `applicationId`). Download the generated
   `google-services.json` and place it at `app/android/app/google-services.json`.
3. Project Settings → Service Accounts → "Generate new private key" — this JSON is what goes
   into the API's `FIREBASE_SERVICE_ACCOUNT_JSON` env var (paste the whole JSON as one line;
   see `documentation/specs/2026-08-01-notifications-design.md` for why this is the only
   Firebase-side config the API needs).
4. **Apply the Google Services Gradle plugin now that the file exists** — this wasn't done
   during the notifications build specifically because applying it without
   `google-services.json` present breaks the Android build for everyone. With the real file
   in place, add to `app/android/settings.gradle.kts`'s plugins block:
   `id("com.google.gms.google-services") version "4.4.2" apply false`, and to
   `app/android/app/build.gradle.kts`'s plugins block: `id("com.google.gms.google-services")`.
5. App Distribution (left panel in Firebase console) → add testers by email → you'll upload
   the signed release APK here (step 4 below) and they get an install-link email.

### 4. Build and distribute the release APK

```bash
cd app
flutter build apk --release --dart-define=API_BASE_URL=https://your-api.up.railway.app/api
```

Upload `build/app/outputs/flutter-apk/app-release.apk` to Firebase App Distribution (console,
or `firebase appdistribution:distribute` via the Firebase CLI once you've run `firebase
login` — that's an interactive browser login, run it yourself rather than through me).

### 5. Admin console

Pick one:
- **Same-origin proxy** (no `VITE_API_BASE_URL` needed, no `CORS_ORIGINS` needed either): host
  it as a second Railway service with a rewrite/proxy for `/api/*` to the API service.
- **Separate origin** (Vercel/Netlify/Cloudflare Pages, or a plain Railway static service):
  build with `VITE_API_BASE_URL=https://your-api.up.railway.app npm run build` in `admin/`,
  and set the API's `CORS_ORIGINS` to that console's real URL.

Bootstrap staff login is `STAFF_BOOTSTRAP_EMAIL` / `STAFF_BOOTSTRAP_PASSWORD` from step 1 —
change the password immediately after first login (`admin/src/pages` has no self-service
password-change yet, so that may mean re-setting `STAFF_BOOTSTRAP_PASSWORD` and restarting
the API, or creating a new staff account and deactivating the bootstrap one — check
`AdminUsersService`/staff endpoints for what's actually available before assuming either
path).

## Post-deploy checklist

- [ ] All 21 migrations applied, `migrate:status` clean.
- [ ] `GET /api/health` returns 200 from the real Railway URL.
- [ ] Signed release APK installs and can sign up / log in against the real API.
- [ ] Admin console reachable and staff login works.
- [ ] Upload a verification document / avatar and confirm it persists (proves R2 wiring,
      not just that the API booted).
- [ ] Comp a test tutor's subscription via the admin console rather than trying to pay for
      real (`AdminSubscriptionsService`'s comp endpoint) — confirms the free/comped pilot
      path works end-to-end.
- [ ] Rotate `STAFF_BOOTSTRAP_PASSWORD` after first real login.
