# Resume here

**Updated 2026-08-19, ~06:35.** Read this first. It is the shortest path from where the project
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
| **File storage** | **Cloudflare R2**, private bucket `peertute-uploads`. Write/read/delete round-trip verified against the live bucket |
| Cloudflare Pages `peertute` | Deployed from `web/` |

### Deploying the web pages — read this first

The project's **production branch is `claude/public-web-pages`**, the branch that happened to be
checked out when the project was created. Pages treats a deploy from any other branch as a
*preview*, so it gets its own URL and `peertute.app` does not change — with no error. A privacy
policy fix sat live-looking but unpublished this way for half an hour.

Until the production branch is changed to `main` (dashboard → Workers & Pages → peertute →
Settings → Builds & deployments), deploy with the branch pinned:

```bash
npx wrangler pages deploy web --project-name=peertute --branch=claude/public-web-pages
```

Then verify against the real domain, not the pages.dev URL wrangler prints:

```bash
curl -s https://peertute.app/privacy | grep -c "not blocked"
```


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

### 3. ~~Cloudflare R2~~ — DONE

`STORAGE_DRIVER=s3` against a private bucket. Verified by writing an object, reading it back
and deleting it — booting only proves the keys parsed, not that they work.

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

**Storage keys fail loudly, by design.** The app throws on boot if a required `STORAGE_S3_*`
value is missing, so a bad key fails the healthcheck and Railway keeps the previous release.
There is no state where the API runs but silently cannot store files.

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
