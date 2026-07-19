# PeerTute — Project Status (as of 2026-07-19)

Handoff document for continuity across sessions. Read this first if picking the project back
up cold.

## What PeerTute is

Single-campus (Phase-1 MVP) two-sided peer-tutoring marketplace for a Zambian university.
Repo at `C:\Users\Administrator\Desktop\PeerTute`, siblings `db/ api/ admin/ app/
documentation/ uml/`. Requirements source of truth: `documentation/PeerTute_Requirements.md`
(FR-*). **Golden rule: the DB schema is the contract.** Raw SQL migrations in `db/migrations/`
own the schema; Prisma 7 is queries-only, migrations disabled — never hand-edit
`api/prisma/schema.prisma`, always regenerate it (`db:pull` + `db:gen`) after a migration.

## Stack

- **`api/`** — NestJS 11 + PostgreSQL 16 + Prisma 7 (queries-only, driver-adapter). Routes
  under `/api`.
- **`admin/`** — React + Vite SPA, staff-only console ("Signal" design — dark rail, teal
  accent, monospace machine data).
- **`app/`** — Flutter (Student + Tutor via account flags; provider + go_router + http +
  shared_preferences + intl).

## Repo / git state

**Git-initialized** (was not, until 2026-07-17 — the repo owner connected it to GitHub via
their own client mid-session, which is how it happened; nothing was lost). Remote:
`https://github.com/Kayombul/PeerTute.git`. Working branch: **`main`** (every feature this
session branched off main, was reviewed, and merged back — no long-lived feature branches).
As of this writing, `main` is fully merged through the JWT `isTutor` staleness fix and
**pushed to `origin/main`** (`f14eebe`). The repo owner's own working-tree files fluctuate session to session and are not
something to clean up unless asked — as of this writing that's `PeerTute missing
features.md` (modified, their running feature-request notes) and two untracked strategy docs
at repo root (`PeerTute – Business Features & Product strategy considerations.txt`, `PeerTute
– Future Business & Monetization strategy.txt`) — check `git status` fresh each session
rather than trusting this list, it changes.

## How to run everything

- **Postgres**: portable EDB binaries at `.dev/pgsql/`, data `.dev/pgdata/`, port 5433,
  db/role `peertute`/`peertute`. `powershell -File db/scripts/pg-dev.ps1 {start|status}`.
  Migrate: `cd db; npm run migrate`.
- **API**: `cd api; npm run build; node dist/main.js` (port 3000). For paid-subscription
  flows inject `$env:SUBSCRIPTION_PRICE_ZMW='150'` before launch (do NOT commit a real
  price — it's an open business decision, see below). Dev CORS on when
  `NODE_ENV!=='production'`.
- **Admin**: `cd admin; npm run dev` (port 5174, proxies `/api`→3000). Bootstrap staff:
  `admin@peertute.local` / `ChangeMe123!`.
- **Flutter**: SDK 3.44.6/Dart 3.12.2 at `C:\Users\Administrator\flutter` — **not on PATH**,
  prepend `C:\Users\Administrator\flutter\bin` to `$env:PATH` in every command. Run:
  `flutter run -d web-server --release --web-port=<p>` (release, not debug — debug web-server
  stalls to a black screen in this headless browser pane). Android emulator hits
  `10.0.2.2:3000`. Android package name is **`com.peertute.peertute`** (a prior design doc
  guessed `com.peertute.app` — wrong, don't reuse that guess).
- **Shell**: Windows PowerShell + Git Bash. `& npm` mangles to `pm` — call `npm` bare.
  Network is flaky — use `--maxsockets=1 --fetch-retries=N` on installs.

### Flutter-web pixel-verification recipe (works reliably)

Open a **fresh** Browser-pane tab → resize to mobile → navigate → wait ~5s → **reload once**
(navigate again to the same URL) → wait again. CanvasKit only stabilizes after that reload;
skipping it produces a letterboxed/mis-scaled canvas. After it stabilizes, click coordinates
map 1:1 to screenshot pixels (no DPR division needed).

## What's built (chronological, this session)

### Backend + admin + app foundation — done before this session
Full MVP: auth (argon2id + JWT/refresh), academics reference data, profiles (student +
tutor), tutor search + detail, booking + server-authoritative dual-timer session state
machine, reviews, reports + weighted strikes, messaging (polling), subscriptions
(mobile-money via a swappable `MomoGateway`), admin console (dashboard/moderation/
verifications/users/subscriptions/audit, full `admin_action` audit trail), Flutter app
(foundation, Student flow, Tutor flow) — all pixel-verified live. 53 e2e tests at that point.
Full detail in memory file `project_peertute.md` if picked up fresh, but the summary above
covers what matters for continuing work.

### Feature 1 — Real file upload + object storage for verification docs (2026-07-16)
Replaced `app-upload://` placeholder refs with real multipart upload. `StorageProvider`
abstraction (`api/src/storage/`: `LocalDiskStorage` dev / `S3Storage` prod, mirrors the
`MomoGateway` pattern). `POST /api/me/verification-documents` upload endpoint,
staff-authenticated `GET /api/admin/verification-documents/:id/content` streaming endpoint,
admin `DocThumb` image/PDF viewer, Flutter `file_picker` (result slip: image/PDF) +
`image_picker` (live photo: camera). No DB migration — `file_ref` just holds a storage key
now instead of a placeholder string. New env: `STORAGE_DRIVER`/`STORAGE_LOCAL_DIR`/
`UPLOAD_MAX_BYTES`/`STORAGE_S3_*`. Built via 8-task subagent-driven plan + final review (3
hardening fixes: multer size cap tied to config, ref-ownership check, `nosniff` header).
Merged to main.

### Feature 2 — Light/dark theme, Flutter app + admin console (2026-07-17/18)
System-follows-by-default with a manual System/Light/Dark override, persisted. Flutter:
`AppColors` went from `static const` fields to static getters over a shared `_Palette`
(Option B — avoided rewriting all ~17 screens to `Theme.of(context)`), switched by a new
`ThemeController`, wired into `MaterialApp` via `theme`/`darkTheme`/`themeMode` plus a
`KeyedSubtree` keyed on resolved brightness (forces a full-app repaint on every change,
since many screens read `AppColors.x` directly outside Flutter's Theme system — this is a
known, accepted trade-off: an OS-triggered theme flip mid-form will reset transient
screen state, not just the deliberate in-app toggle). Admin: parallel `[data-theme="dark"]`
CSS block + a FOUC-free inline bootstrap script + `theme.ts` for persistence/OS-follow.
**Two real bugs found during manual pixel-verification** (not catchable by code review —
pure rendering issues): Flutter headings were silently losing color in dark mode
(`TextTheme.copyWith()` replaces rather than merges — fixed by repeating `color: p.ink`
explicitly on 4 slots); admin's primary button had ~1.9:1 white-on-mint contrast in dark
mode (fixed via a new `--on-brand` token). Built via 8-task subagent-driven plan. Merged to
main — this merge is also the point where the repo owner's own git-client actions (rename
`feat/dark-mode`→`main`, first GitHub push) got folded in; nothing was lost, documented in
detail in memory.

### Feature 3 — Google Sign-In, Flutter app only (2026-07-18)
Scope: Flutter app only (not admin, by explicit decision). New `user_identity` table links
external identities to `app_user`; `password_hash` became nullable (Google-only accounts
have none); `phone` stayed required (collected via a one-field follow-up screen for
brand-new Google signups, since Google doesn't supply it). Pluggable `GoogleVerifier`
(`api/src/auth/google/`) — one real `google-auth-library`-backed implementation, with an
explicit **opt-in** `ALLOW_TEST_GOOGLE_TOKENS=true` flag gating a sentinel-token decode path
(fail-closed by design — flipped from an initial `NODE_ENV!=='production'` fail-open check
after the final review caught it) so the e2e suite (HTTP calls against a real running
server, per this project's Prisma-7/Jest constraint) can exercise the full flow without real
Google credentials. Two endpoints: `POST /auth/google` (existing-identity login /
auto-link-by-**verified**-email / `{needsPhone, pendingToken}` for brand-new identities) and
`POST /auth/google/complete` (phone + pending token → creates the account). Both funnel into
the same `issueAuthResult()` every other auth path uses. Flutter: `google_sign_in ^7.1.1`
(resolved to 7.2.0, v7 instance-based API, no adaptation needed), a `GoogleSignInButton` on
login/signup, a `CompleteGoogleSignupScreen` for the phone step.

**Two real security bugs found by the final whole-branch review, both fixed before merge:**
(1) `completeGoogleAuth()`'s race-guard could link an **unverified**-email Google identity to
an account created *between* the two calls — the pending JWT didn't carry the
`emailVerified` fact, so the guard elsewhere never applied to this specific race. Fixed by
threading `emailVerified` through the pending token and re-checking it before linking, with
a new e2e test that reproduces the exact race and would fail without the fix. (2) The
sentinel-bypass gate described above, flipped fail-closed per explicit user decision.
Merged to `main` at `6099d41`.

**Not yet verifiable in any session**: real end-to-end Google OAuth (an actual Google
account authenticating) — needs Google Cloud Console OAuth Client IDs (Android: package
`com.peertute.peertute` + SHA-1 fingerprint; Web: an origin-registered client ID) that only
the project owner can create. Full instructions are in
`documentation/specs/2026-07-18-google-sign-in-design.md` under "External setup." Once
created: set `GOOGLE_CLIENT_IDS` in `.env` (comma-separated, both client IDs) and
`AppConfig.googleWebClientId` in `app/lib/core/config.dart` with the real Web client ID.

### Feature 4 — Tutor Analytics Dashboard (2026-07-19)
Scope: profile views (new instrumentation) + booking response time (derived from existing
timestamps) + completed sessions & rating (reused, already existed) — search-appearances
tracking deliberately deferred (write-volume concern on the search endpoint, needs its own
design pass). New generic `tutor_analytics_event` table (`event_type` enum so future event
types don't need a new migration) instead of a dedicated counter column. Backend: new
`AnalyticsModule` (`api/src/analytics/`) exposing `GET /api/me/tutor-analytics?range=
7d|30d|90d|all`; `TutorsService.getTutorDetail()` instrumented to record a `profile_view`
event, excluding self-views. No new `booking_session` columns needed — `confirmed_at`
(already existed, set once on accept) covers the "responded" half, and `declined` is a
terminal state so `updated_at` is safe to reuse there too. Flutter: `TutorAnalyticsScreen`
(range `SegmentedButton` + 4 stat tiles, zero-data states show "No data yet"/"No ratings
yet" rather than misleading numbers) reached via a new "Analytics" tile in the tutor
Profile menu, next to Verification/Subscription.

Built via 6-task subagent-driven plan + final Opus review. **Two real bugs found outside
per-task review, same pattern as every prior feature this session:** (1) the plan's own
`range=7d` e2e test seeded response-time data backdated only 1 day — inside every range
option, so the "range excludes data" assertion could never pass; fixed by backdating to 10
days (plan doc corrected to match). (2) The final review caught a swallowed-error path with
zero observability (`recordProfileView()`'s `.catch(() => undefined)` would silently drop
all profile-view analytics on a systemic failure, e.g. schema drift, with no log line) —
fixed by adding `Logger.warn` in the catch, response behavior unchanged. Merged to `main` at
`8602b0f`.

**Found during this feature's testing/manual verification, NOT caused by it — a pre-existing
auth-system characteristic:** `AuthUser.isTutor` was baked into the JWT at signup/login time
and never refreshed, so a user who just became a tutor got 403s from every tutor-only
endpoint (including this new analytics one) until they logged out and back in. e2e tests and
manual pixel-verification both had to work around it with an explicit re-login step. **Fixed
same day — see Feature 5 below.**

### Feature 5 — JWT `isTutor` staleness fix (2026-07-19) — just merged
Fixed the bug flagged at the end of Feature 4: a user who just registered as a tutor got
403s from every tutor-gated endpoint until they logged out and back in, because their JWT
access token's `isTutor` claim (baked in at signup/login) was never refreshed by
`POST /api/me/tutor-registration`. Root cause traced precisely: Flutter's
`AuthService.refreshUser()` was already called right after registration and already
re-fetched `/auth/me` to update the app's local user-state cache — but never touched the
actual access token, which is what the backend guard checks. Two separate, disconnected
refresh mechanisms. **Zero backend changes** — `POST /api/auth/refresh` already re-read
`is_student`/`is_tutor` fresh from the DB on every call, it just was never invoked at the
right moment. Fix: exposed `ApiClient`'s existing private token-refresh logic as a public
`refreshSession()` one-line delegation, called from `AuthService.refreshUser()` alongside
its existing `/auth/me` fetch — so every future caller of `refreshUser()`, not just the
tutor-registration flow, gets a resynced (and rotated) access token automatically.

Built via 2-task subagent-driven plan + final Opus review (verdict: ready to merge, no
Critical/Important findings — one Minor doc-comment polish applied noting `refreshUser()`
now also rotates the refresh token pair, so a future caller isn't surprised). Backend
regression test (`api/test/auth.e2e-spec.ts`) locks in the DB-freshness assumption this fix
depends on. No automated Flutter test — this codebase has no HTTP-mocking harness for
`ApiClient`/`AuthService`; verified manually instead by repeating the exact repro (sign up →
Become a tutor → tap Analytics *without* logging out) and confirming it now loads instead of
403ing. Merged to `main` at `f14eebe`.

## Open business decisions (do not guess — ask)

1. **Subscription price** (`SUBSCRIPTION_PRICE_ZMW`, still blank) — a new strategy doc from
   the project owner (`PeerTute – Business Features & Product strategy considerations.txt`,
   repo root) proposes K69/month Starter + K149/month Pro with a 3-month free trial. This is
   the first concrete number offered all session but has **not been confirmed as a locked
   decision** — ask before wiring it in.
2. **If the 3-month trial is confirmed**: the code currently hardcodes a **30-day** trial
   (`api/src/bookings/bookings.service.ts:133`, `end.setDate(end.getDate() + 30)`) — this is
   a real code change, not a config toggle.
3. **Booking-request timeout** — still the original 12h placeholder, unconfirmed.
4. **Google Cloud OAuth credentials** — not created yet; blocks real end-to-end verification
   of the Google Sign-In feature (see Feature 3 above).

## Pending feature work (from the new strategy doc, not started)

Roughly ordered by implementation cost, cross-referenced against what already exists.
~~Tutor analytics dashboard~~ shipped as Feature 4 above (search-appearances tracking still
deferred — see that section).

- **Flexible tiered tutor pricing** (moderate) — today a tutor has one `default_rate`;
  booking negotiation (`agreed_rate`/`agreed_period`, freeform) is a partial escape hatch,
  but there's no structured 30-min/1hr/group/online/physical/home-visit pricing model.
- **Student budget requests** (moderate-large) — a reverse-marketplace flow (student posts a
  budget, tutors respond) that doesn't exist today; needs a new entity + tutor-facing browse
  surface.
- **Group tutoring sessions** (large — the big one) — the entire booking/session state
  machine (the dual-timer trust mechanism, the whole point of the trust architecture) assumes
  exactly one student + one tutor. Adding groups is a real redesign of that core model, not
  an extension. High strategic value per the doc's own reasoning; should get its own
  brainstorm/spec cycle, not be folded into an existing task.
- **Missing search filters**: location and online/in-person mode (no such field exists
  anywhere yet), experience level (no field at all).
- Longer list of explicitly-future items (AI matching, video/screen-share/whiteboard, session
  recording, referrals, campus ambassador program, etc.) in the strategy doc §14 — reasonable
  backlog, nothing urgent.

## Other pending items (pre-existing, not from the new strategy doc)

- `session_completed_paid` XP hook at session close (only review-XP hooks ship today).
- `session_share` UI (FR-2.11/3.10).
- FR-7.2 60-day no-booking search deprioritization.
- Realtime WebSocket chat (polling today).
- Richer admin analytics (FR-9.6) — the tutor analytics dashboard (Feature 4) was scoped
  Flutter-only by explicit decision, so this is still unaddressed on the admin side.
- **Search-appearances tracking** — deferred from Feature 4: would need an event fired per
  search result row, a write-volume concern on the search endpoint (`tutors.service.ts`
  can return many rows per request) that needs its own design pass on batching/sampling.
  The `tutor_analytics_event` schema (Feature 4) already supports adding this as a new
  `event_type` enum value with no further migration.
- Drift to revisit if touched: `tutor_profile.subscription_state` duplicates
  `subscription.status` (synced in code, not a real bug); stale `uml/*.mermaid` diagram.
- Deferred by explicit choice during the Google Sign-In review: a genuine concurrent
  double-submit of the same pending token causes a raw 500 instead of a graceful re-login
  (cosmetic only — DB integrity is already protected by UNIQUE constraints; needs a
  `PrismaClientKnownRequestError`/P2002 handling pattern not used anywhere else in this
  codebase yet).
- "Set password" for Google-only accounts (let a Google-first user add a password later) —
  explicitly deferred during the Google Sign-In spec review; schema already supports it
  cleanly (just sets the now-nullable `password_hash`), no migration needed whenever it's
  prioritized.

## Working conventions established this session (for whoever continues)

- **Brainstorm → spec (`documentation/specs/`) → plan (`documentation/plans/`) → subagent-
  driven implementation → per-task review → final whole-branch review → merge** for every
  non-trivial feature. Specs and plans are committed to git as they're written.
- Subagent-driven development: fresh implementer subagent per task (model tier matched to
  task complexity — cheap/mechanical tasks get Haiku, integration work gets Sonnet, the
  final whole-branch review always gets Opus), a dedicated reviewer subagent per task
  reading a generated diff package (never the raw `git diff` pasted into context), a
  progress ledger at `.superpowers/sdd*/progress.md` (gitignored scratch — survives context
  compaction, does not survive `git clean -fdx`) recording exactly what's done so a
  resumed session never re-does completed work.
  - **4 of this session's 5 SDD ledgers found real bugs during manual/final review that
    per-task code review missed** (the 5th, Feature 5, was a small enough fix that both
    per-task reviews and the final review came back clean with no findings beyond one Minor
    polish item) — every substantial feature so far has shipped at least one fix discovered
    only by actually running the thing or by the final holistic pass. Don't skip manual
    verification even when all per-task reviews are clean.
- Small, well-scoped implementer deviations (e.g. adding a missing env var to make a test
  pass) get caught and fixed by the controller directly rather than spawning another
  subagent round-trip when the fix is small and well-understood.
- User decisions are asked for explicitly via structured questions at real fork points
  (schema design, security trade-offs, scope) — never guessed, especially anything pricing
  or security-gating related.
