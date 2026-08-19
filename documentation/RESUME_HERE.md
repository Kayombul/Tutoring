# Resume here

**Updated 2026-08-19, ~06:05.** Read this first. It is the shortest path from where the project
actually is to a working launch, written so it can be followed while tired or in a hurry.

**The API is deployed and live.** The static pages are live. What is left is small.

---

## Live right now — verified, do not redo

| Thing | State |
|---|---|
| `peertute.app` | Live, IPv4 + IPv6, proxied through Cloudflare |
| `/privacy`, `/delete-account`, `/reset-password` | Live, clean URLs (no `.html`) |
| **API** | **Online** at `https://api.peertute.app` (certificate valid) |
| Postgres | Online, region `ams` (Amsterdam — EU), **28 migrations applied** |
| Admin account | Bootstrapped as `kayombul@gmail.com` |
| Launch-window flags | Both confirmed in the boot log: tutors auto-approve, billing off |
| Catalog | Seeded: 1 university, 1 school, 1 program, 14 meetup locations, 5 badges, 2 credential types |
| **Password reset** | **Works end to end** — verified in a real browser against production |
| Cloudflare Pages `peertute` | Deployed from `web/` |

Verified from the public internet: `/api/health` returns 200, and a login attempt returns a
real `401` — which is what proves the database is actually wired up, not just that the process
is running.

The Railway CLI is installed and logged in as `kayombul@gmail.com`, and `D:\PeerTute` is linked
to the project, so `railway` commands there need no flags.

**Your admin password is in `.env.production`** (gitignored). Change it after first login, then
delete the file.

---

## What is left, in order

### 1. ~~Seed the catalog~~ — DONE

### 2. ~~Point the domain at the API~~ — DONE

`api.peertute.app` is live with a valid certificate. `CORS_ORIGINS` is set to
`https://peertute.app,https://www.peertute.app`, without which the reset page loaded fine and
its submit button silently did nothing — the API rejects every browser origin not on that list.

### 3. Cloudflare R2 — before any real user uploads anything

Storage is `local`, so **uploaded files vanish on every redeploy**: profile photos, message
attachments, and tutor verification documents. A tutor could upload their national ID and have
it disappear before it is reviewed.

Create bucket `peertute-uploads`, keep it **private**, create an R2 API token with Object Read
& Write, then set:

```bash
railway variables --service api --set 'STORAGE_DRIVER=s3' --set 'STORAGE_S3_REGION=auto' --set 'STORAGE_S3_BUCKET=peertute-uploads' --set 'STORAGE_S3_FORCE_PATH_STYLE=true'
```

and `STORAGE_S3_ENDPOINT`, `STORAGE_S3_ACCESS_KEY_ID`, `STORAGE_S3_SECRET_ACCESS_KEY` the same
way. The app throws on boot if a required key is missing, so a mistake fails the healthcheck
instead of silently breaking uploads.

### 4. Build the app against production

```bash
flutter build appbundle --release --dart-define=API_BASE_URL=https://api.peertute.app/api
```

**Without that flag the release build points at localhost and reaches nothing.**

### 5. Then verify on a real phone

- Sign up from **mobile data**, not campus wifi
- Become a tutor, confirm you appear in search
- Password reset arrives and the link opens a working page

---

## Smaller, genuinely optional

- **`www.peertute.app`** has no DNS record — that custom domain never completed. Cosmetic.
- **Email Routing** for `support@peertute.app`. Both `privacy.html` and `delete-account.html`
  tell users to write there, and a Play reviewer may test it. Do this awake: it adds MX records
  and Resend uses MX on the same zone.
- ~~Revoke the Cloudflare token~~ — the file is gone. Confirm the token itself is revoked in
  the Cloudflare dashboard (My Profile → API Tokens) if that was not done at the same time.

---

## Two traps worth remembering

**A green healthcheck proves nothing.** `/api/health` returns 200 before the database is
reachable — it is liveness, not readiness. To actually prove the database:

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST https://api.peertute.app/api/auth/login -H "Content-Type: application/json" -d '{"email":"nobody@peertute.test","password":"WrongPass123"}'
```

`401` is the pass condition. `500` means the database is not wired up.

**Storage is ephemeral until step 3.** See above — this is the one item that can quietly harm a
real user rather than merely inconvenience you.

---

## What went wrong last night, so it is not re-investigated

The first two deploys failed having logged only `scheduling build on Metal builder` and nothing
else, which looked like a Railway infrastructure or billing problem. **It was not.** The third
attempt produced full logs and the real cause was one line:

```
npx prisma generate → PrismaConfigEnvError: Cannot resolve environment variable: DATABASE_URL
```

`prisma.config.ts` resolves `env('DATABASE_URL')` whenever the config loads, and `generate`
loads it. Locally that always resolves because the same config reads the repo-root `.env` —
which is why it could only ever surface in a real image build. Fixed in the `Dockerfile` by
giving `generate` a placeholder URL; it never opens a connection.

**Do not add a payment method on account of that early guess.**
