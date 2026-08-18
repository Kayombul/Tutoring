# Resume here

**Written 2026-08-19, ~00:15.** Read this first. It is the shortest path from where the project
actually is to a working launch, written so it can be followed while tired or in a hurry.

The three static pages went live tonight and the Railway groundwork is done. The API is not
deployed yet — the build failed for a reason that is almost certainly not in this repo.

---

## Already done — do not redo any of this

| Thing | State |
|---|---|
| `peertute.app` | Live, IPv4 + IPv6, proxied through Cloudflare |
| `/privacy`, `/delete-account`, `/reset-password` | Live, verified, clean URLs (no `.html`) |
| Cloudflare Pages project `peertute` | Deployed from `web/`, redeploy with `npx wrangler pages deploy web --project-name=peertute` |
| Railway project `peertute` | Created |
| Postgres | Online, region `ams` (Amsterdam — EU, correct for Zambia), empty |
| API service `api` | Created, 35 variables set, no successful deploy yet |
| Secrets | Generated fresh and set directly in Railway. Not in this repo, not in chat, not on disk |
| Admin password | In `.env.production` (gitignored). Change it after first login, then delete the file |

The Railway CLI is installed and logged in as `kayombul@gmail.com`. The project is linked to
`D:\PeerTute`, so `railway` commands there need no flags.

---

## The one open question

The deploy failed twice. Both times Railway logged exactly one line:

```
scheduling build on Metal builder "builder-ttsyum"
```

Nothing after it. **The Docker build never started**, so the Dockerfile, the migrations and the
app code were never involved. The upload was 4.8 MB and `railway.json`, `Dockerfile` and
`.dockerignore` all validated.

**Most likely cause: the Railway account has no payment method**, so no builder can be
allocated. The Postgres database was allowed because it comes from a template; a container
build needs real resources.

**Check first:** railway.com → workspace → **Usage / Billing**. If there is a trial banner or a
limited-plan notice, add a card. Everything already configured survives — nothing needs redoing.

Then:

```bash
railway up --service api
```

If it still fails with only that one line, it is Railway's side, not yours. Open a support
ticket rather than changing anything in this repo.

---

## Then, in order

### 1. Seed the catalog — once

```bash
railway run --service api node /app/db/scripts/seed.js
```

Creates the university, school, program, courses, meetup locations, credential types and
badges. Creates **no users**.

### 2. Verify — do not trust the healthcheck

`/api/health` returns 200 **before the database is reachable**. It is a liveness check, not a
readiness check. Verify the database separately:

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST https://<railway-domain>/api/auth/login -H "Content-Type: application/json" -d '{"email":"nobody@peertute.test","password":"WrongPass123"}'
```

`401` means the database was reached and the credentials were rejected — that is the pass
condition. A `500` means the database is not wired up.

### 3. Point the domain at it

Railway → service → Settings → Networking → Custom Domain → `api.peertute.app`, then add the
CNAME it gives you in Cloudflare DNS.

The reset page already posts to `https://api.peertute.app/api`, so this is what makes password
reset work end to end for real users.

### 4. Cloudflare R2 — before any real user uploads anything

Storage is currently `local`, which means **uploaded files vanish on every redeploy**: profile
photos, message attachments, and tutor verification documents. A tutor could upload their
national ID and have it disappear before it is reviewed.

Create bucket `peertute-uploads`, keep it **private**, create an R2 API token with Object Read
& Write, then:

```bash
railway variables --service api --set 'STORAGE_DRIVER=s3' --set 'STORAGE_S3_REGION=auto' --set 'STORAGE_S3_BUCKET=peertute-uploads' --set 'STORAGE_S3_FORCE_PATH_STYLE=true'
```

and set `STORAGE_S3_ENDPOINT`, `STORAGE_S3_ACCESS_KEY_ID`, `STORAGE_S3_SECRET_ACCESS_KEY` the
same way. The app throws on boot if any required key is missing, so a mistake fails the
healthcheck rather than silently breaking uploads.

### 5. Build the app against production

```bash
flutter build appbundle --release --dart-define=API_BASE_URL=https://api.peertute.app/api
```

**Without that flag the release build points at localhost and reaches nothing.** This is the
easiest way to ship a dead app.

---

## Smaller, genuinely optional tonight

- **`www.peertute.app`** has no DNS record — the custom domain never completed. Cosmetic.
- **Email Routing** for `support@peertute.app`. Both `privacy.html` and `delete-account.html`
  tell users to write there, and a Play reviewer may test it. Do this awake: it adds MX records
  and Resend uses MX on the same zone.
- **Revoke the Cloudflare token** in `D:\cf-token.txt` and delete the file. Wrangler uses its
  own browser login, so the token has no remaining purpose.

## If tomorrow is short

The honest minimum for a working app is **the build succeeding, the seed, and R2**. The domain,
`www` and Email Routing can each wait a day without breaking anything — except that password
reset links stay dead until step 3.

Play submission itself is **not blocked**: `https://peertute.app/privacy` and
`https://peertute.app/delete-account` are live now.
