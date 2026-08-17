# PeerTute — Google Play Launch Checklist

**Created 2026-08-15.** Target: first public release on Google Play (Play Store account already
paid for).

**How to read this.** Items are grouped by *who can do them*, because that is what actually
determines the schedule. Track A items need the project owner's own identity, bank details, or
accounts, and have external lead times that no amount of coding compresses — **start those
first, in parallel**. Tracks B–E can be handed to an agent session once Track A produces the
credentials they depend on.

Mark items `[x]` as they land. Where an item blocks others, that is stated explicitly — do not
reorder past a blocker without deciding what breaks.

**State as of 2026-08-15:** `URGENT_BUGS.md` items 1–13 are fixed on `main` (item 4's
authenticity half still open). Item 14 (subscription tiers) is not started. Nothing is deployed:
there is no hosting config in the repo, and the app still points at emulator loopback. The code
is substantially closer to done than the operations are.

---

## Gate 0 — Decide the billing model before building item 14

**This is the only item that can invalidate work already planned. Resolve it first.**

Google Play requires Play Billing for digital content. Purchases of *physical/real-world
services* are exempt. PeerTute sits on both sides of that line:

- **Tutoring sessions themselves** — real-world service, paid off-platform, no commission taken.
  Not Google's concern.
- **Tutor Standard / Tutor Pro subscriptions** — arguably marketplace access to a real-world
  services business (the classifieds / lead-generation framing). Defensible, not certain.
- **Student+ (K10/month)** — unlocks *in-app functionality*: chat attachments, larger uploads,
  later voice notes. This is the hardest to defend as anything but digital content.

If Play Billing is required, subscriptions route through Google (subject to Play's service fee)
rather than pawaPay, and item 14's billing design changes substantially.

- [ ] Read Play's Payments policy against PeerTute's specific tiers, for **Zambia**, not the US.
- [ ] Note on timing: the 2026 Epic-settlement alternative-billing flexibility rolled out to
      US/UK/EU from 2026-06-30, with the rest of the world following **through 2027**. Do not
      assume Zambia is covered yet — verify.
- [ ] If uncertain, ask Play policy support **in writing before submitting**. A rejection after
      launch is far more expensive than a pre-submission question.
- [ ] Record the decision in `URGENT_BUGS.md` item 14 before any billing code is written.

_This is a policy question, not a legal opinion — if the answer is ambiguous and real revenue
depends on it, it is worth an hour of a Zambian commercial lawyer's time._

---

## Track A — Owner-only, external lead times (start all of these now, in parallel)

These cannot be delegated to an agent. Several have multi-day or multi-week waits, and three
other tracks are blocked behind them.

> **See `LAUNCH_TRACK_A_RUNBOOK.md`** for the step-by-step version: exact commands, what each
> item unblocks, what an agent can pick up the moment it completes, and the data-safety
> inventory read off the schema.
>
> Two items below are already settled and need no action: **target API level** (Flutter defaults
> to SDK 36, meeting Play's 2026-08-31 requirement for new apps) and **gitignoring the signing
> secrets** (`key.properties`, `*.jks`, `*.keystore` are all covered).

- [ ] **PACRA business-name registration** — in progress as of 2026-08-06. Blocks pawaPay
      credentials, which blocks all real payment collection.
- [ ] **Buy a domain** PeerTute controls. Blocks *two* separate things:
      - Resend sending-domain verification (SPF/DKIM) → without it, password reset and email
        verification deliver to nobody.
      - The publicly hosted privacy policy and account-deletion URLs Play requires.

      DNS propagation adds a day or so on top of purchase — start early.
- [ ] **Generate the Android upload keystore** and record its passwords in a password manager.
      - Currently absent: `app/android/key.properties` and `upload-keystore.jks` do not exist,
        and `app/android/app/build.gradle.kts` **silently falls back to debug signing** when they
        are missing. Play rejects debug-signed uploads.
      - **Back it up somewhere you cannot lose.** Losing an upload key is a slow, painful
        recovery process with Google.
      - Enrol in Play App Signing (recommended — it makes key loss survivable).
- [ ] **Create the Firebase project** and download `google-services.json` into
      `app/android/app/`. Without it, push notifications are dead in production, which silently
      breaks the item 9 session alerts — the timer stop/pause notifications the whole session
      lifecycle depends on.
      - Apply the Google Services Gradle plugin at the same time; it has been deliberately left
        unapplied until this file exists.
- [ ] **Provision hosting**: a Postgres instance and somewhere to run the API (Railway/Render/Fly
      were the aspirational stack). Needs a payment method on file.
- [ ] **Provision object storage** (Cloudflare R2 or S3) for verification documents and
      attachments, and issue an API token. Local-disk storage is dev-only and will not survive a
      redeploy.
- [ ] **Play Console**: complete developer account identity verification if not already done.
      This has its own review wait, independent of app review.

---

## Track B — Deploy the backend (agent-executable once Track A credentials exist)

**Nothing is deployed today.** There is no `Dockerfile`, `railway.json`, `render.yaml`, or
`fly.toml` in the repo, and `app/lib/core/config.dart` defaults to `localhost` — reachable from a
device only through an `adb reverse` tunnel to the dev machine. A published app built as-is talks
to nothing.

- [x] **Write the deployment config** — done 2026-08-17. `Dockerfile`, `railway.json` and
      `.dockerignore` at the repo root; step-by-step in `DEPLOY_RAILWAY.md`, including every
      env var with the ones that must NOT be set. Not yet built (no Docker locally), so the
      first real `docker build` happens on Railway.
- [ ] Set every production env var. Working from `.env.example`, the ones that **must not** ship
      at their dev defaults:
      - `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_GOOGLE_PENDING_SECRET`,
        `JWT_STAFF_ACCESS_SECRET` — all currently `dev-*-change-me`.
      - `MOMO_WEBHOOK_SECRET` — same.
      - `STAFF_BOOTSTRAP_EMAIL` / `STAFF_BOOTSTRAP_PASSWORD` — currently `admin@peertute.local` /
        `ChangeMe123!`. Change immediately after first login.
      - `ALLOW_TEST_GOOGLE_TOKENS` — **must be unset in production.** It is opt-in/fail-closed by
        design; leaving it `true` would accept sentinel auth tokens.
      - `NODE_ENV=production` — also switches CORS off its permissive dev mode.
      - `PASSWORD_RESET_URL` — currently `http://localhost:8080/...`; must point at the real host.
- [ ] Run the migrations against the hosted DB (`cd db; npm run migrate`). This has never been
      done against anything but local Postgres.
- [ ] Decide what real academic-catalog data the launch needs beyond the demo seed (Copperbelt
      University courses/programs). Students cannot search for tutors by course if the catalog is
      still demo data.
- [ ] Switch `STORAGE_DRIVER` to the S3/R2 driver and fill `STORAGE_S3_*`.
- [ ] Verify HTTPS end to end, then build the app with
      `--dart-define=API_BASE_URL=https://<host>/api`. **A release build without this flag ships
      pointing at localhost** — easy to miss, and it fails silently for every user.
- [ ] Deploy the admin console somewhere staff-reachable, and confirm it is not publicly indexed.

---

## Track C — Remaining code

- [ ] **`URGENT_BUGS.md` item 4, authenticity half** — email (and/or phone) confirmation at
      signup. Blocked on the Resend domain for delivery. The still-open question of whether phone
      verification is in scope needs answering; SMS would be a second provider integration.
- [ ] **`URGENT_BUGS.md` item 14 — subscription tiers.** Largest remaining item. **Blocked on
      Gate 0** — do not design the billing layer before the Play Billing question is answered.
      - Two questions recorded there and still unanswered: are existing K69 tutors grandfathered
        onto Standard when Pro launches, and does Student+ get a trial like the tutor 30-day one?
        Both change the data model — cheaper to answer now than mid-build.
      - Ordering constraint: Student+ sells attachments, so it depends on item 7 (now fixed —
        re-verify on a real device before selling it).
- [ ] **Re-test item 1** (screen overflow) on a current build. The analysis suggests the reported
      overflow predates `75d133b`, but that was never confirmed against a real device.
- [ ] **Confirm the subscription grace window suits mobile money.** `SUBSCRIPTION_GRACE_DAYS=5`
      was sized for card-style silent auto-renew. Mobile money has no such thing — every charge
      needs the tutor to approve a USSD PIN prompt, which they will routinely miss (phone off, no
      signal, mid-lecture). Confirm 5 days is enough, and that tutors get a reminder *before* the
      charge attempt rather than only a lapse notice after it.
- [ ] Full e2e suite green against a production-like environment, not just local.

---

## Track D — Play Console compliance artifacts

Each of these blocks the actual submission. Most need the domain from Track A.

- [ ] **Privacy policy, publicly hosted at a stable URL.** Required. The T&C/guidelines text
      exists in `api/src/guidelines/guidelines.content.ts` but is not published anywhere public,
      and a privacy policy is a *different document* from community guidelines — it must describe
      what personal data is collected and why.
- [ ] **Data safety form.** Declare honestly: account data, email, phone, uploaded verification
      documents (national ID and result slips — sensitive), chat contents and attachments, and
      push tokens. Under-declaring is a common rejection cause.
- [ ] **Account-deletion URL.** Play requires a *web* URL where users can request deletion, even
      though in-app deletion already exists (Feature 13).
- [ ] **Content rating questionnaire.**
- [ ] **Target API level** — confirm the Flutter default satisfies Play's current minimum for new
      apps. This ratchets upward every year.
- [ ] Store listing: title, short and full description, feature graphic, screenshots per required
      form factor, app icon.
- [ ] **Verification-document handling deserves a second look before launch.** The app collects
      national ID images and live selfies. Confirm the storage bucket is private, that the staff
      streaming endpoint is the only read path, and that the Data safety declaration matches what
      the code actually does.

---

## Track E — Pre-submission verification (on a real device, not the emulator)

- [ ] Install a **release-signed** build on a physical Android phone.
- [ ] Sign up as a brand-new student → verify the email arrives from the real domain, not
      `onboarding@resend.dev` (which reaches only the Resend account owner).
- [ ] Forgot-password end to end, from a real inbox.
- [ ] Become a tutor → upload verification docs → approve from the admin console.
- [ ] Full session lifecycle on **two physical devices**: mutual timer start; one party stops;
      confirm the other is paused and alerted with the 3-second vibration and sound; then let the
      30-minute auto-end fire (temporarily shorten `SESSION_STOP_CONFIRM_MINUTES` to test, then
      set it back to 30).
- [ ] Submit a report → confirm it reaches the admin console with full session detail, and that
      the reported party sees nothing.
- [ ] Issue a strike → confirm the struck user's notice arrives with the remaining-strike count.
- [ ] Both T&C gates appear exactly once and genuinely cannot be bypassed.
- [ ] Attachments: send and open a PDF, DOCX, PPT and image; confirm download works.
- [ ] Confirm `FLAG_SECURE` blocks screenshots (item 6).
- [ ] Push notifications arrive with the app backgrounded and fully closed.
- [ ] Test on a **slow/intermittent connection** — this is a Zambian campus pilot, not office
      wifi. Chat polls rather than using websockets; confirm that degrades sanely.

---

## Track F — Watch after launch

- [ ] **Resend's free tier is capped at 100 emails/day** (3,000/month). If signup email
      verification is mandatory, a registration spike — orientation, or a lecturer pointing a
      class of 200 at the app — exhausts that in an afternoon, and the rest of the cohort
      silently cannot complete signup. Either queue-and-retry across the day, or upgrade to Pro
      ($20/mo, removes the daily cap) for the launch window. **Decide before registration day,
      not during it.**
- [ ] **Resend retains data for 30 days only.** Ban notices and strike emails get disputed;
      persist PeerTute's own record of what was sent, to whom, and when. Do not treat the
      provider dashboard as the audit trail.
- [ ] Watch the first real mobile-money collections closely — the PIN-prompt approval flow is the
      single most likely place for silent revenue loss.
- [ ] Chat is still polling, not websockets. Watch API load as concurrent users grow.

---

## Dependency summary

The critical path is **Track A**, and within it the domain and the PACRA registration, because
everything touching money or email waits on them:

```
PACRA ─────────────→ pawaPay credentials ──→ real subscriptions
Domain ──┬─────────→ Resend verified ───────→ password reset + signup verification (item 4)
         └─────────→ privacy policy URL ────→ Play submission
Keystore ────────────────────────────────→ any Play upload at all
Firebase ────────────────────────────────→ push → item 9 session alerts
Gate 0 ──────────────────────────────────→ item 14 billing design
```

Coding faster moves none of those. Start them today.
