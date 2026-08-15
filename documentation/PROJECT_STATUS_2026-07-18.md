# PeerTute — Project Status (as of 2026-08-01)

Handoff document for continuity across sessions. Read this first if picking the project back
up cold.

## What PeerTute is

Single-campus (Phase-1 MVP) two-sided peer-tutoring marketplace for **Copperbelt University**
(confirmed 2026-07-29 — an earlier assumption of University of Zambia was wrong and the seed
data was corrected). Repo now at `D:\PeerTute` (moved from the old
`C:\Users\Administrator\Desktop\PeerTute` path referenced throughout older sections below),
siblings `db/ api/ admin/ app/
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
`https://github.com/Kayombul/PeerTute.git`. Working branch: **`main`**.

**As of 2026-08-01: `main` is merged through Feature 14 locally, pushed through Feature 13** —
Feature 14 (notifications) landed as a stack of commits directly on `main` this session and
has not been pushed to `origin/main` yet; confirm with the project owner before pushing.
Note that Features 11–14 were all built directly on `main` rather than via the
spec→plan→worktree cycle described under "Working conventions" below (Feature 14 did use the
spec→plan half of that cycle, just not an isolated worktree) — treat that section as
describing the *preferred* process for large features rather than what literally happened
most recently.
Untracked local-tooling dirs `.claude/` and `.serena/` are deliberately **not** committed
(machine-specific absolute paths, no portable value); `admin/package-lock.json` has an
unrelated stray diff that's been intentionally left alone across several commits.

*(Historical, superseded — kept for context:)* `main` was previously merged through the
experience-level search filter feature at `1a385b8`, unpushed at that time (last pushed
through `c766e54`).
Both this and the prior location/mode filters feature were built in an isolated git worktree
(`.claude/worktrees/`, created via the native worktree tool rather than raw `git worktree`) and
merged back locally — worth knowing if a future session finds worktree tooling unfamiliar; it
normally leaves no trace once cleaned up, though this session's cleanup hit a Windows file lock
that left an orphaned (gitignored-equivalent, untracked) directory on disk at
`.claude/worktrees/experience-level-search-filter/` — harmless, safe to delete manually or
ignore. The repo owner's own working-tree files fluctuate session to session and are not
something to clean up unless asked — as of this writing that's `PeerTute missing
features.md` (modified, their running feature-request notes) and two untracked strategy docs
at repo root (`PeerTute – Business Features & Product strategy considerations.txt`, `PeerTute
– Future Business & Monetization strategy.txt`) — check `git status` fresh each session rather
than trusting this list, it changes.

## How to run everything

- **Postgres**: portable EDB binaries at `.dev/pgsql/`, data `.dev/pgdata/`, port 5433,
  db/role `peertute`/`peertute`. `powershell -File db/scripts/pg-dev.ps1 {start|status}`.
  Migrate: `cd db; npm run migrate`.
- **API**: `cd api; npm run build; node dist/main.js` (port 3000). `SUBSCRIPTION_PRICE_ZMW`
  is now confirmed at `69` and set directly in the (gitignored) local `.env` — see below, no
  longer something to inject per-run. Dev CORS on when `NODE_ENV!=='production'`.
- **Admin**: `cd admin; npm run dev` (port 5174, proxies `/api`→3000). Bootstrap staff:
  `admin@peertute.local` / `ChangeMe123!`.
- **Flutter**: SDK 3.44.6/Dart 3.12.2 at `C:\Users\Administrator\flutter` — **not on PATH**,
  prepend `C:\Users\Administrator\flutter\bin` to `$env:PATH` in every command. Run:
  `flutter run -d web-server --release --web-port=<p>` (release, not debug — debug web-server
  stalls to a black screen in this headless browser pane). Devices (emulator *and* physical)
  now reach the API at `localhost:3000` via `adb -s <device> reverse tcp:3000 tcp:3000` — the
  old `10.0.2.2` default was emulator-only and silently timed out on real hardware.
  Android package name is **`com.peertute.peertute`** (a prior design doc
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

### Feature 5 — JWT `isTutor` staleness fix (2026-07-19)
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

### Feature 6 — Session-based tutor pricing (2026-07-19/20)
Two sequential pieces of work on one branch, never merged in between. **Part A** (the
original build): added `hourly_rate`/`online_rate` columns to `tutor_profile`, a "Hourly
rate" + "Online rate" form to tutor registration, and display in search/detail — went
through its own full spec/plan/subagent-driven-build/review cycle and was approved ready to
merge. **Before merging, the project owner reviewed the built UI and asked for a redesign**:
drop the hourly-rate concept from data entry entirely — tutors think in session prices, not
hourly math. **Part B** (the revision, same branch): dropped `hourly_rate` via a **new**
forward migration (`0011`, not editing the already-applied `0010` — migrations stay
immutable even mid-branch, pre-merge), removed `hourlyRate` end-to-end from backend and
Flutter, and reframed the remaining fields as **"In-person session price" / "Typical session
length" / "Online session price (optional)"**. An hourly figure is now only ever *derived
client-side* for display (`price ÷ hours`) — never entered, never stored. Student-facing:
search cards show `K200 • 2h session`; tutor detail shows a collapsed 2-stat row (Pricing |
Status) plus `≈ K100/hour` (and the same for online price) below it — this exact format was
the project owner's own literal spec, verified pixel-for-pixel in both light and dark mode.

Final `tutor_profile` state: `default_rate`, `default_hours`, `online_rate` — `hourly_rate`
never touched `main` (added and dropped entirely within the unmerged branch, zero
backward-compat exposure). The price-range search filter (`minRate`/`maxRate`) matches
against any of the surviving rate columns, using an AND-per-column/OR-across-columns SQL
structure that avoids a real correctness bug (mixing one column's min-bound satisfaction
with a different column's max-bound satisfaction) — this was independently hand-traced by
two separate reviewers (once at 3 columns in Part A, once at 2 columns in Part B) and
locked in by a purpose-built e2e regression test both times.

Built via 6-task + 6-task subagent-driven plans (12 tasks total), final Opus review on each
part plus a final Opus review of the whole branch's net diff before merge — verdict each
time: ready to merge, no Critical/Important findings. One fix-and-re-review round in Part A
Task 1: a Windows CRLF/LF checksum-mismatch workaround (rewriting the DB ledger to match
drifted file bytes — backwards for a tamper-evident system) was caught and corrected to the
historically-right fix (restore the file, not the ledger); a `.gitattributes` rule
(`db/migrations/*.sql text eol=lf`) was added at the same time, closing a class of bug that
had recurred three times across this session's features — confirmed fixed for good when
Part B's own migration task hit zero CRLF friction. Two implementer subagents were
interrupted mid-task by infrastructure issues (a session-limit error, a network error, an
API connectivity error) across the two parts; all resumed cleanly with no work lost,
confirmed via git state each time before continuing — the durable SDD progress ledger and
git itself (not agent memory) were the source of truth for what was actually done. Merged to
`main` at `c990f74`; full 15-commit history preserved (not squashed) per the final review's
explicit recommendation, since the add-then-drop migration pair is an honest record of a
real mid-flight product decision, not churn to hide.

### Feature 7 — Location and mode search filters (2026-07-20)
Added the two missing search filters flagged in this doc's own backlog: meetup location and
session mode (online/in-person). **Location**: new `tutor_profile.preferred_meetup_location_id`
(migration `0012`), an optional nullable FK into the existing curated per-university
`meetup_location` list (previously only used at booking time, never stored on the tutor —
this is also FR-3.7, in the requirements doc since the start but never built until now).
**Mode**: no new schema field at all — derived from the pre-existing `default_rate`/
`online_rate` columns (`default_rate != null` → in-person, `online_rate != null` → online), so
a tutor who's set both matches both filters. Search gained `meetupLocationId=`/`mode=` query
params; `GET /api/tutors` and `GET /api/tutors/:id` both now return `preferredMeetupLocation:
{id,name}|null`.

**The one design-sensitive decision, caught before implementation started**: the location is
*always* stored and *always* filterable regardless of `defaultRate` — but only *rendered* (search
card, tutor detail screen) when `defaultRate != null`. Raised during brainstorming: an
online-only tutor whose card/profile still showed an in-person meetup spot would read as
confusing to a student, even though the underlying data is correct. Storage/filtering and
display were deliberately decoupled — one boolean gate (`defaultRate != null &&
preferredMeetupLocation != null`) applied at exactly two render sites, nowhere else. Verified
live in both directions (an online-only tutor's card/detail correctly hides the location; the
same tutor with an in-person price added correctly shows it) in both light and dark mode.

Built via a 7-task subagent-driven plan (Flutter has no HTTP-mocking harness for
`ApiClient`/`PeerApi`, so the three Flutter tasks were verified with `flutter analyze` +
manual pixel-verification rather than automated tests) + final Opus review of the whole
branch. One fix-and-re-review round mid-plan: a task's own e2e test inserted a throwaway
`university`/`meetup_location` row via raw SQL with no cleanup, which would have silently
polluted `GET /api/universities` for every other e2e suite that assumes the seeded university
sorts first — caught by the task reviewer, fixed by deleting the row in a `finally` block
(the FK's `onDelete: Cascade` handles the child `meetup_location` row automatically). Final
whole-branch review: ready to merge, two Minor findings, neither blocking — (1) changing a
tutor's `universityId` via update doesn't re-validate an already-set preferred location against
the new campus (no Flutter screen exposes changing university post-registration today, so
addressed with a documenting code comment rather than a fix); (2) a curated location that gets
deactivated after a tutor sets it still displays/filters (negligible — the app's own dropdown
only ever offers active locations, so this can't normally be reached). Built in an isolated
git worktree, merged to `main` at `b90c62a`, pushed to `origin/main`.

### Feature 8 — Experience-level search filter (2026-07-20/21) — just merged
Added the other missing search filter flagged in this doc's backlog (experience level —
location/mode were Feature 7): five tiers by a tutor's all-time completed-session count —
New (0), Experienced (1–10), Veteran (11–20), Expert (21–50), Master Tutor (51+). No new
schema field: derived live from `COUNT(*) FROM booking_session WHERE tutor_id=? AND
status='completed'`, the same signal the tutor analytics dashboard (Feature 4) counts, but
all-time here rather than range-scoped — a career total, not recent activity. Search gained
`experienceLevel=` (query param and returned field share one name, unlike Feature 7's
`meetupLocationId`/`preferredMeetupLocation` split — this feature didn't need that
distinction). `GET /api/tutors` and `GET /api/tutors/:id` both return `completedSessionCount`/
`experienceLevel`. Flutter: a five-color badge (`ExperienceBadge` in
`app/lib/shared/widgets.dart`, following the existing `StatusPill` pattern) shown on both the
search card and detail screen — **deliberately with no display gate**, unlike Feature 7's
location badge: a session count is meaningful regardless of a tutor's other fields, so it
always renders. The tier boundaries and badge colors (green/blue/purple/amber/red) came from
the project owner's own explicit feedback during brainstorming, refining an initial 3-tier
sketch (1–19/20+) into the current 5-tier one specifically to avoid collapsing a 1-session
tutor and a 19-session tutor into the same bucket, and to give the platform room to grow into
over years of usage.

Built via a 4-task subagent-driven plan (schema-free, so no DB task this time) + final Opus
review of the whole branch — every task passed its per-task review clean on the first try, no
fix-and-re-review round needed. e2e tests cover all eight tier-boundary values (0/1/10/11/20/
21/50/51) with both inclusion and mutual-exclusion assertions per tier. Final whole-branch
review: ready to merge, two Minor findings, neither blocking — (1) the plan's own text claimed
the tier boundaries were "defined once," but in the actual code the SQL filter's range map and
the count→tier label helper are inverse functions over the same five cutoffs, not literally
one shared definition, so they must be kept in sync by hand — a plan-authorship overstatement,
not an implementation bug; addressed with a cross-linking code comment at both sites rather
than a functional change; (2) the new completed-session-count subquery join scans/groups
`booking_session` on every paginated search — noted as consistent with the existing
review-aggregate subquery in the same query (an accepted pre-existing pattern in this
codebase), not a regression. Manual pixel-verification (by the controller, not per-task, same
consolidated approach as Feature 7): all five badge colors/labels/counts confirmed correct on
both the search card and detail screen, the experience dropdown confirmed to actually narrow
results, both light and dark mode confirmed legible. Built in an isolated git worktree, merged
to `main` at `1a385b8` — **not yet pushed** as of this writing (see Repo / git state above).

### Feature 9 — Group Tutoring Sessions V1 (2026-07-21) — just merged
The big one from the backlog: group sessions as a first-class offering alongside one-on-one
booking, per the project owner's 2026-07-20 addendum scope. New `group_session` table (tutor,
course, title, optional description, mode online/in-person, meetup location if in-person,
scheduled start, duration, price per student, max seats) and `group_session_participant`
(composite PK, `joined_at`). Status is derived, never stored — `computeGroupSessionStatus()`
in `group-sessions.service.ts` (exported so the admin read below shares the exact same
definition): `now >= start+duration` → completed, `now >= start` → in_progress, else full
(seats maxed) or upcoming — "full" is only a qualifier of upcoming, a session that's full but
already started shows in_progress. Joining is one atomic transaction (`SELECT ... FOR UPDATE`
row lock + seat count + conditional insert) so two students racing for the last seat can't
both succeed; a same-user double-tap is caught via the unique constraint's P2002 and rethrown
as 409 rather than 500. Reviews/ratings are **pooled into the same `review` table** used by
one-on-one sessions rather than a parallel table — the column went nullable, gained a sibling
nullable `group_session_id`, and a CHECK constraint enforces exactly one of the two is set per
row; the existing tutor-average-rating query needed zero changes as a result (confirmed by two
independent reviewers). Group chat is a genuinely new `group_message` table, not a widened
`message` — the existing one-on-one participant check is a hard two-party comparison that
doesn't generalize to N participants, and nothing pools across message threads the way ratings
do, so there was no "shared pool" pressure pushing toward widening there. Group reviews grant
**no XP** (deliberate V1 scope call, verified absent by every reviewer). New backend module
`api/src/group-sessions/` (create/browse/detail/join/mine/messages/reviews). Flutter: a
Tutors/Group-sessions toggle on the Find tab, a group session detail screen (roster, join,
chat, post-completion rating), and a tutor-side create form + Home-tab section (course picker
restricted to the tutor's own taught courses). Admin: a new read-only `GroupSessions.tsx` page
(no moderation actions in V1, per explicit scope) reusing the existing Signal design system's
shared table/pagination components.

Built via a 12-task subagent-driven plan (the largest feature this session: 3 new tables + one
widened, a 7-endpoint-group backend module, 4 Flutter tasks, 1 admin task) + final Opus review
of the whole branch. Every per-task review passed clean except one fix round on the atomic-join
task (a same-user double-tap surfaced as a raw 500 instead of 409 — caught by that task's
reviewer, fixed, re-reviewed clean). The final whole-branch review caught one real cross-task
gap the per-task reviews couldn't see: `joinGroupSession` never checked the session's computed
status, so a student could join an already-completed session (if a seat was technically still
open) and then submit a review through the completed-only-gated review endpoint — a
rating-integrity hole, not covered by any of the plan's explicit V1 exclusions. Fixed by
gating the join transaction on `computeGroupSessionStatus(...) === 'upcoming'` inside the same
row lock (closing, not reintroducing, the TOCTOU risk the lock already guards against); a new
e2e test (completed session + open seat → 409) was added and the fix was re-reviewed approved.
Full backend e2e regression: 110/114 passing both before and after the fix, the 4 failures
being the pre-existing `subscriptions.e2e-spec.ts` gap (`SUBSCRIPTION_PRICE_ZMW` unset,
unrelated to this feature — see Open business decisions below). `flutter analyze` clean on
every Flutter task. Manual verification: the admin Group Sessions page was confirmed live
against real seeded data (create → join → message via direct API calls, since this session's
browser-automation tooling couldn't reliably capture screenshots even on that known-working
DOM-rendered page); the full backend lifecycle was independently confirmed correct via direct
API calls matching exactly what the Flutter UI consumes. **Flutter UI pixel/interactive
verification could not be completed this session** (screenshot capture timed out consistently
in the CanvasKit-rendered app, a tooling limitation rather than an app defect) — a human should
do a quick visual pass on the Find-tab toggle, create form, join flow, chat, and roster (both
light/dark mode) before/soon after shipping. Built in an isolated git worktree, merged to
`main` — **not yet pushed** as of this writing (see Repo / git state above).

### Feature 10 — Student Budget Requests + Home Dashboard (2026-07-21) — just merged
The last item in the strategy doc's backlog, and the last of the two previously-separate asks
this session recognized as one build (per the doc's own note that "student posts a help
request, tutors see it and express interest" is the same reverse-marketplace entity the
dashboard's tutor side describes). A student posts a budget request (course, description,
budget, optional deadline — deadline is display-only, never auto-hides a request, same
"market/display-only" pattern as group-session pricing); tutors who teach that course at the
same university browse and express interest; each interested tutor gets a **private per-tutor
chat** with the student (a new `request_message` table scoped by `request_interest_id`, not
`request_id` — the whole point being that two competing tutors on the same request never see
each other's thread); the student manually closes the request whenever they've picked someone
(no auto-expiry). No counter-offer UI, no automatic booking conversion — negotiation happens
entirely in the chat, and the student books normally through the existing search/booking flow
once they've settled on a tutor. New `api/src/tutoring-requests/` module
(create/mine/close/matching/express-interest/messaging). Replaces the "Pick a course" empty
state on the student's Find tab (`search_screen.dart`'s `_resultsArea()`) with a 5-card
dashboard — My requests, Upcoming group sessions, Recommended tutors, Trending courses,
Success stories — behind one new lightweight `GET /api/me/dashboard` endpoint that reuses
`TutorsService.search()`/`GroupSessionsService.search()` internally (no duplicated queries) for
the two university-scoped cards, plus two new lightweight queries for trending courses
(completed-session count, 30-day window) and testimonials (genuine 5-star reviews with
comments, no admin curation). Tutor Home tab gains a new "Matching requests" section reusing
the existing idempotent `expressInterest` endpoint to both create new interest and resume an
existing thread (same call either way — no separate client-side branch needed).

Built via a 9-task subagent-driven plan + final Opus review of the whole branch. Two real bugs
surfaced and fixed mid-plan (both re-reviewed clean): (1) a `listMine` async-mapping bug (bare
`.map()` over an async helper without `Promise.all`, would have returned unresolved Promises);
(2) `expressInterest` originally checked a request's closed state *before* checking for an
existing interest, so a tutor resuming an already-existing thread on a since-closed request
incorrectly got 409 — fixed by checking for an existing interest first (resuming legitimate
access is always allowed, regardless of the request's current state; only a genuinely *new*
interest attempt is blocked once closed). The final whole-branch review caught one real
cross-task privacy leak the per-task reviews couldn't see: the tutor-facing `matching()`
endpoint reused the student-facing response mapper, which embeds the full interested-tutors
roster (names, ids, thread keys) — meaning a tutor browsing matching requests could see every
*other* competing tutor's identity and chat-thread key on the same request, invisible to the
Flutter UI but present on the wire. Fixed by stripping that field from the tutor-facing
response; a new e2e test (two competing tutors, same request) proves the leak is closed. Full
backend e2e regression: 125/129 passing both before and after every fix round, the 4 failures
being the pre-existing `subscriptions.e2e-spec.ts` gap (unrelated to this feature — see Open
business decisions below). `flutter analyze` clean on every Flutter task. Manual verification:
**screenshot-based browser testing worked this session** (the tooling outage that blocked
pixel-verification during Feature 9 was not present here) — a real student account was signed
up, the dashboard verified rendering (empty-state cards correctly absent with no seeded data),
a real budget request created through the cascading course picker (confirmed open to any
course, unlike tutor-side group-session creation), the request-detail screen verified, a real
tutor account approved and verified expressing interest and sending a live chat message that
rendered correctly. Cross-tab two-role verification was constrained by shared
localStorage-per-origin (both browser tabs share one login session — expected browser
behavior, not an app bug); the full two-way message lifecycle was independently confirmed via
direct API testing across two distinct accounts. Built in an isolated git worktree, merged to
`main` — **not yet pushed** as of this writing (see Repo / git state above).

### Feature 11 — Input Experience Redesign (2026-07-29/30) — merged + pushed
Replaced every large static dropdown across the app with searchable free-text autocomplete,
per the project owner's explicit direction: the app launches at **Copperbelt University**
(not UNZA — the seeded university name was corrected), and dropdowns don't scale once the
catalog is real. **Programme of study** and **course** are now free-text inputs with
fuzzy-matched suggestions; dropdowns survive only where the option set is genuinely small and
fixed — **Year of Study (1st–5th)**, experience level, and the course selector when a tutor
creates a group session (verified untouched during QA). Year-of-study was added to both tutor
registration and the new-tutoring-request form (`tutor_profile.year_of_study`,
`tutoring_request.year_of_study`, both nullable `SMALLINT CHECK BETWEEN 1 AND 5`).

The design-sensitive decision (asked, not guessed): what happens when a user types something
that matches nothing. Chosen model is **intelligent autocomplete with controlled creation** —
Postgres `pg_trgm` trigram similarity matches existing entries (0.6 threshold to resolve, 0.2
to suggest); a genuine non-match creates a `pending` catalog row tied to that user rather than
polluting the shared catalog, and only becomes suggestable to everyone once **2 distinct users**
have submitted the same text or an admin approves it. New `catalog_status` enum on
`program`/`course`, `program_endorsement`/`course_endorsement` join tables, and a `rejected_at`
soft-reject that never deletes and is excluded from future fuzzy reuse. **Meetup spots
deliberately stayed a fixed dropdown** — a safety surface, not a data-quality one. New admin
`PendingCatalog.tsx` page (approve/reject, endorsement counts) plus `GET /admin/catalog/pending`
and approve/reject endpoints.

Three real backend bugs found and fixed during the build, all in the fuzzy-matching layer: (1)
truncating a free-typed title to make a course `code` caused unique-constraint collisions
whenever two submissions shared a 20-char prefix — fixed with an opaque generated code; (2) that
opaque code then polluted similarity scoring when concatenated with the title, so a second user
typing identical text got a *new* pending row instead of endorsing the existing one — fixed by
matching `GREATEST(similarity(code, q), similarity(title, q))` instead of the concatenation; (3)
two rounds of test-data collisions taught a durable lesson — **when testing a fuzzy-match system,
test strings must share no substrings at all**, or the shared prefix dominates the trigram score
and "different" cases falsely match.

One real Flutter bug found only by manual QA, invisible to code review: `RawAutocomplete` only
re-displays options when the field's *text* changes, so a debounced async `suggest()` result
arriving during a typing pause was silently discarded — meaning suggestions only ever appeared
by accident. Fixed by rewriting `AutocompleteField` (`app/lib/shared/widgets.dart`) to drive its
own `OverlayPortal` dropdown with manual arrow-key/Enter/Escape navigation, decoupled from
`RawAutocomplete`'s internal change-gating. Verified on-device across all three surfaces (search
filter, new request, tutor registration) in both light and dark mode. Merged and pushed
(`6e35cbb`, `2b4b739`).

### Feature 12 — Subscription grace-lapse timezone fix (2026-07-30) — merged + pushed
A latent production bug surfaced by a full e2e run that happened to execute just after local
midnight: `processRenewals()`/`processGraceLapses()` computed "today" in Node
(`new Date()` + `setUTCHours(0,0,0,0)`) while the DB session resolved dates on its own clock, so
in a narrow daily window the two disagreed by a day and the strict `grace_until < today`
comparison silently skipped subscriptions that should have expired — meaning the daily cron could
fail to expire tutors depending on when it fired. Fixed by fetching `CURRENT_DATE` from Postgres
once per run and threading it through both methods, so both sides of every comparison share one
authoritative clock; the two e2e fixtures were corrected to compute "yesterday" against UTC
explicitly rather than the session's ambient timezone. Untouched since the initial commit — not a
regression from recent work. Full suite went 142/143 → **143/143**. Merged and pushed (`5ee8dae`).

### Feature 13 — Profile settings, avatars, account deletion, chat attachments (2026-07-30/31)
Closed the last two genuine gaps from the project owner's own `PeerTute missing features.md`
(audited this session — of its five items, light/dark and Google Sign-In were already done,
school/program/year/course was satisfied differently by Feature 11's redesign):

- **Profile editing** — the Profile tab was previously read-only. New `EditProfileScreen` +
  `PUT /auth/me` (name/phone, same validation as signup; email intentionally read-only).
- **Profile pictures** — `app_user.avatar_key`, `POST/GET/DELETE /auth/me/avatar` reusing the
  existing `StorageProvider` abstraction (4 MiB cap, image mimes only, old image cleaned up on
  replace). **Users can now see each other's photos**: a separate `GET /users/:id/avatar`
  (any signed-in user) wired into tutor search cards, tutor detail, session list/detail, and both
  message-list tabs. Deliberately avatars-only — no other account field was made cross-visible.
- **Account deletion** — **soft-delete/anonymize, chosen explicitly over hard delete** because a
  cascade would silently gut the *other* party's booking history, reviews, and disputes.
  `DELETE /auth/me` blanks name/email/phone/avatar, clears `password_hash`, sets `deleted_at`,
  revokes all refresh tokens, and refuses (409) while the user has an active/pending session.
  Every auth path (login, refresh, both Google paths) and every discovery surface (tutor search,
  group-session search, tutor detail, booking creation) now excludes deleted accounts.
- **Chat file attachments** (session, group-session, and request threads) — one optional file per
  message via a shared `MessageAttachmentsService`, 15 MiB cap, images/PDF/doc/docx/txt, with
  inline image/text preview in the app. **Scope note for honesty: this was not requested** — it
  was built during a stretch broken up by machine sleeps and was flagged to the project owner
  afterward, who chose to keep it rather than back it out.

One real Flutter crash found by manual QA (red-screen, `sliver_multi_box_adaptor` assertion):
conditionally inserting a "Remove photo" row into the middle of a `ListView` shifted every later
field's sliver index the instant an upload succeeded. Fixed by keeping the child count constant
and swapping the slot's content instead. Verified on-device: avatar upload/display end-to-end,
tutor photos visible from a different account on both search and detail, delete-account Cancel
path leaving the account intact, and attachment upload/list/fetch confirmed via direct API calls
across both session and group threads. Migrations `0017`–`0019`. `nest build` clean,
`flutter analyze` clean, **143/143 e2e passing**.

**Verification not completed this session** (worth a human pass): the *destructive* half of
account deletion (actually confirming Delete on a throwaway account and observing sign-out +
login refusal) — the backend path is covered by the endpoint's own logic and the Cancel path was
verified, but the full irreversible flow was never exercised end-to-end in the UI. Same for
attachment picking through the Flutter file picker (the API layer was verified directly instead).

### Feature 14 — Notifications, in-app + push (2026-08-01)
Closed the last genuine gap from `PeerTute missing features.md`: an in-app notification tab
plus real push via FCM, spec+plan committed under `documentation/specs/` and
`documentation/plans/` (2026-08-01).

- **New `notification`/`device_token` tables** (migration `0020`) and a new
  `NotificationsModule` (`api/src/notifications/`). `NotificationsService.notify()`/
  `.notifyMany()` is the single entry point sixteen trigger points across bookings,
  messages, group sessions, tutoring requests, reviews, subscriptions, and verification now
  call — additive only, no existing endpoint's response shape changed.
- **Push goes through a swappable `PushProvider`** (mirrors the existing
  `StorageProvider`/`MomoGateway` pattern): `NoopPushProvider` by default, `FcmPushProvider`
  once `FIREBASE_SERVICE_ACCOUNT_JSON` is set. **The feature ships and works end-to-end —
  DB, in-app tab, all sixteen triggers — without any Firebase project.** Real push delivery
  is the one piece still gated on the project owner creating a Firebase project and
  supplying `google-services.json` (Android) + that env var (API) — the same category of
  external Cloud Console setup that stalled Google Sign-In (Feature 3).
  - Deliberately did **not** apply the Google Services Gradle plugin or add
    `google-services.json` to the Flutter app — applying that plugin without the real file
    present breaks the Android build for everyone, not just push. `firebase_core`/
    `firebase_messaging`/`flutter_local_notifications` are added at the Dart level only;
    `Firebase.initializeApp()` is wrapped so its failure (no project configured) leaves push
    silently inert rather than crashing.
- **Privacy rule enforced and e2e-tested**: the tutoring-request `request_interest`
  notification goes only to the requesting student and never names or counts other
  interested tutors — this codebase already shipped one real bug in exactly this area
  (`4a5b461`), so this got its own explicit test assertion, not just code-review attention.
- Bell + unread badge live in `AppShell`'s `AppBar` (not a 5th tab). New 30s foreground poll
  for the badge — push can't update an in-foreground badge, and push isn't live yet anyway.
  Tapping a notification (in-app or, once configured, a real push) routes through one shared
  `notificationDestination()` function.

Two real bugs found only by running the app on the `peertute_qa` emulator, not by
`flutter analyze` or per-task review:
- `NotificationsScreen._load()` used `setState(() => _future = api.call())` — Dart allows a
  non-void arrow body where `void Function()` is expected (the return value is discarded at
  compile time), but Flutter's `setState()` throws at runtime if that discarded value is a
  `Future`. Fixed with a block body.
- `flutter_local_notifications` needs core library desugaring enabled in
  `android/app/build.gradle.kts` regardless of Firebase setup — a real build failure,
  unrelated to credentials, that only surfaced when actually building the APK.
Also caught: `flutter_local_notifications` 22.x's `initialize()`/`show()` use named
parameters, not the positional shape assumed while planning from an older version; and the
FCM push payload originally omitted the notification `type`, which the shared
`notificationDestination()` needs to disambiguate notifications that share a data key (e.g.
`message_received` vs. `review_received`, both carrying only `sessionId`).

Verified on-device (dark mode; light mode not separately re-verified — the screen uses only
theme-token `AppColors.*` getters, the same pattern as every other screen, so risk there is
low): badge count rendering/updating, unread-vs-read row styling, mark-all-read, and
deep-link navigation including a graceful "not found" state (not a crash) for a stale id.
Migration `0020`. `nest build` clean, `flutter analyze` clean, **173/177 e2e passing** — the
4 failures are the pre-existing, unrelated `subscriptions.e2e-spec.ts` gap (that suite
requires `SUBSCRIPTION_PRICE_ZMW`, deliberately left unset per the project's pricing
decision).

**Not done this session**: the actual Firebase project / credentials (owner action,
external to this codebase); "request closed" notice to non-chosen tutors (deferred, see the
design doc); notification preferences/muting (deferred); deep-linking for
`verification_approved`/`verification_rejected` (no single obvious destination screen
existed — left as mark-read-only rather than guessing one).

### Feature 15 — Dashboard card redesign + course-anchored recommended tutors (2026-08-01)
Two related changes to the student dashboard's Find tab, from a project-owner design
reference (`recommeded tutors and my request design inspiration.png`, repo root — an existing
convention, see `Drop down concept.jpeg` from Feature 11).

- **"My requests" and "Recommended tutors" restyled as horizontally-scrollable card
  carousels** (`app/lib/features/search/search_screen.dart`, new `_CarouselCardFrame` shared
  by both): a circular avatar/icon straddles the card's top edge with a small status badge
  stamped on its corner, matching the reference's layout language but with PeerTute's own
  teal/honey palette. The main tutor search-results list (`_TutorCard`) is untouched.
- **Recommended tutors now follow the student's own course search history**, not a blanket
  university-wide list. New `course_search_history` table (migration `0021`, one row per
  student+course, upserted so repeat searches just bump `searched_at` — no unbounded growth);
  recorded from `TutorsController.search()` (never from inside `TutorsService.search()`
  itself, since `DashboardService` also calls that method internally to build
  recommendations — recording those internal calls would create a self-reinforcing feedback
  loop). `DashboardService.recommendedTutors()` ranks by the student's 3 most-recently
  searched courses; cold start (no history yet) falls back to the previous blanket search,
  but still anchors each tutor to their own first teaching specialization.
  - **This also fixes a real, previously-known bug**: "Recommended tutors" had a dead tap
    target (`onTap: () {}`, flagged in this doc's own backlog) because a recommended tutor
    was never associated with any specific course, and `TutorDetailScreen` requires one.
    Every recommended tutor now always carries a `course`, so the card is genuinely tappable
    — verified on-device (previously a no-op tap, now opens the tutor's real profile).
- **Subscription price confirmed at K69/month** (see "Open business decisions" above) — set
  directly in `.env`, no code change needed; also unblocked 4 previously-failing
  `subscriptions.e2e-spec.ts` tests that required a configured price.

Verified on-device (`peertute_qa` emulator): both carousels render at the correct height
(caught and fixed a `mainAxisSize` bug that stretched cards to fill the carousel), course
subtitle shows on recommended-tutor cards, and tapping one now opens a real tutor profile
instead of doing nothing. `nest build` clean, `flutter analyze` clean, **163/163 e2e
passing**. Light mode not separately re-verified for the carousel redesign — same
theme-token-only (`AppColors.*`) approach as the rest of the app.

### Feature 16 — Admin console header didn't follow theme switch (2026-08-01)
`.topbar`'s background in `admin/src/styles.css` was a hardcoded `rgba(255, 255, 255, 0.86)`
— the one place in that file that didn't route through a themed CSS variable, so the header
stayed a translucent white bar under `[data-theme="dark"]` regardless of the toggle. Added
`--topbar-bg` (defined in both `:root` and `[data-theme="dark"]`, same alpha as `--surface`)
so the frosted-glass header actually re-themes now.

Verified via Chrome DevTools Protocol rather than simulated mouse input (which wasn't
reliably reaching this app's web form fields all session — logged in via a direct `fetch()`
+ localStorage token injection instead of the login form): toggled `data-theme`
programmatically and confirmed the computed `.topbar` background actually changes
(`rgba(255,255,255,0.86)` light → `rgba(23,31,40,0.86)` dark), screenshotted both. `admin`
build clean.

### Feature 17 — Group session chat had no live-update mechanism at all (2026-08-01)
Of the three chat surfaces, group-session chat was the odd one out: 1:1 session chat and the
tutoring-request thread both already polled every 4s; group chat only loaded messages once
on open and updated again only when *you* sent one — another participant's message never
appeared until you left the screen and came back.

- Backend: `GET /group-sessions/:id/messages` gained `after`/`before`/`limit` query params
  (new `ListGroupMessagesDto`, mirrors `messages/dto/list-messages.dto.ts` exactly), so
  `group-sessions.service.ts#listGroupMessages()` now supports the same incremental-fetch
  contract session chat already used instead of always returning the full thread.
- Flutter: `group_session_detail_screen.dart` now polls every 4s via `_fetchNewMessages()`,
  copying `session_chat_screen.dart`'s `_fetchNew()` pattern (fetch only what's newer than
  the last message held, falling back to a full load if there's no baseline yet) — gated on
  `_messagesRequested` so it's a harmless no-op for a non-participant who never populates
  `_messages` in the first place.
- Noted, not fixed here: the tutoring-request thread's own poll still re-fetches the whole
  thread every tick rather than using `after` (see "Other pending items" below) — left alone
  since it's low-volume and out of scope for this pass.

Verified end-to-end on-device (`peertute_qa` emulator, group session id 353): inserted a new
group message directly in Postgres (simulating another participant sending one) while the
detail screen sat open with zero interaction, and it appeared automatically within one poll
tick — no manual refresh. New e2e test asserts the `after=` contract directly. `nest build`
clean, `flutter analyze` clean, **164/164 e2e passing**.

### Feature 18 — Closed-pilot deployment prep (2026-08-02)
Scoped and prepped a closed-pilot deployment (Railway + Postgres, Cloudflare R2, Firebase) —
see `documentation/DEPLOYMENT.md` for the full guide. Deliberately smaller than "public
launch with real payments": subscriptions stay free/comped, `MockMomoGateway` stays in place.

- **Found and fixed a real gap discovered while scoping this**: `main.ts` only called
  `enableCors()` outside production — in production there was no CORS handling at all, which
  would have silently blocked the admin console the moment it's hosted on a different origin
  than the API (the normal case for a real deployment). Added `CORS_ORIGINS` (comma-separated
  allowlist) for production; dev behavior unchanged.
- `admin/src/api.ts` and `app/lib/core/config.dart` now support an absolute/overridden API
  base URL (`VITE_API_BASE_URL`, `--dart-define=API_BASE_URL=...`) for when the admin console
  or Flutter app is built against a real hosted API instead of localhost/emulator — both
  empty-by-default, no change to any existing dev workflow.
- **Real Android release signing wired up**: generated an actual upload keystore
  (`app/android/upload-keystore.jks` + `android/key.properties`, both gitignored, never
  commit either) and wired it into `build.gradle.kts`, falling back to debug signing if
  they're absent so a fresh clone still builds `flutter run --release`. Verified via
  `apksigner` that a real release build's certificate matches the new key
  (`CN=PeerTute, ...`), not the debug keystore's.
- Also fixed, while regression-testing the CORS change: a real (not flaky) failure in the
  subscription grace-lapse notification test — it backdated a `DATE` column via a raw
  `pg.Client` not pinned to UTC like `PrismaService`'s own connection, so the test's
  "yesterday" and the app's "today" landed on opposite sides of a real-world UTC/local
  calendar-day boundary despite both being internally consistent. Pinned the test client to
  UTC to match.

**Not done — genuinely needs the project owner's own account/browser access**: creating the
Railway project + Postgres + API/admin services, the Cloudflare R2 bucket + API token, the
Firebase project (Android app registration, `google-services.json`, service-account JSON,
App Distribution tester list), running the first migration against the hosted DB, deciding
what real academic-catalog data the pilot campus needs beyond the demo seed, and applying the
Google Services Gradle plugin (deliberately still not applied — see the notifications design
doc's reasoning — until `google-services.json` actually exists). `nest build` clean,
`flutter analyze` clean, **164/164 e2e passing**.

## Open business decisions (do not guess — ask)

1. ~~Subscription price~~ **CONFIRMED (2026-08-01): K69/month flat.** `SUBSCRIPTION_PRICE_ZMW=69`
   is now set in the local `.env` (gitignored — a real deployment needs its own value set the
   same way). This also unblocked `subscriptions.e2e-spec.ts`'s 4 previously-failing tests,
   which required a configured price. The K149 Pro tier from the strategy doc's original
   two-tier proposal was not confirmed, only the K69 figure — don't assume a second tier is
   live without asking.
2. **If the 3-month trial is confirmed later**: the code currently hardcodes a **30-day** trial
   (`api/src/bookings/bookings.service.ts:133`, `end.setDate(end.getDate() + 30)`) — this is
   a real code change, not a config toggle.
3. ~~Booking-request timeout~~ **CONFIRMED (2026-07-21): 12 hours.** The placeholder value is
   now the locked decision — no code change needed, `BOOKING_REQUEST_TIMEOUT_HOURS=12` in
   `.env.example` already reflects it.
4. **Google Cloud OAuth credentials** — **deliberately deferred past V1 (2026-07-22)**: the
   project owner decided the Google Cloud Console setup (OAuth consent screen + Web/Android
   client IDs) was too much overhead to take on right now and wants to revisit it later. The
   "Continue with Google" button was removed from the login/signup screens
   (`app/lib/auth/screens/login_screen.dart`, `signup_screen.dart`) so users don't see a
   non-functional option in the meantime — the underlying `GoogleSignInButton` widget and the
   full backend module (`api/src/auth/google/`) are untouched, so re-adding the button is a
   small, low-risk change whenever this is picked back up. When that happens: local debug
   keystore SHA-1 for the Android OAuth client is
   `13:B5:90:AA:44:AE:2C:52:5E:8D:B1:BA:05:DB:60:31:8E:E1:69:3E` (from
   `%USERPROFILE%\.android\debug.keystore`, package `com.peertute.peertute`; a release-keystore
   SHA-1 will additionally be needed before a real release build). Real client IDs go in
   `.env`'s `GOOGLE_CLIENT_IDS` (comma-separated, both Web and Android IDs) and
   `app/lib/core/config.dart`'s `googleWebClientId` (web client ID only).

## Pending feature work (from the new strategy doc, not started)

Roughly ordered by implementation cost, cross-referenced against what already exists.
~~Tutor analytics dashboard~~ shipped as Feature 4 above (search-appearances tracking still
deferred — see that section). ~~Flexible tiered tutor pricing~~ shipped as Feature 6 above,
in its session-based-pricing final form (not the originally-scoped hourly-rate form — see
that section for why the design changed mid-flight). ~~Location and online/in-person mode
search filters~~ shipped as Feature 7 above. ~~Experience-level search filter~~ shipped as
Feature 8 above. ~~Group tutoring sessions (V1)~~ shipped as Feature 9 above. ~~Student budget
requests~~ and ~~Student & Tutor Home Dashboard~~ shipped together as Feature 10 above (the
project owner's own addendum recognized these as one build, not two — see that section).

- **Everything from the strategy doc's original feature list is now shipped** — tutor
  analytics, tiered pricing, all search filters, group sessions, budget requests, and the home
  dashboard. Remaining backlog is the longer future-features wishlist below and the open
  business decisions above (subscription price, booking timeout, Google OAuth credentials).
- **`PeerTute missing features.md` (repo root, the project owner's own list) was audited
  2026-07-31 and is now fully addressed**: light/dark themes (Feature 2), Google Sign-In
  (Feature 3, built then deliberately hidden pre-V1), profile settings (Feature 13),
  school/program/year/course on tutor signup (satisfied by Feature 11's redesign — the
  "school" dropdown was dropped on the owner's explicit instruction rather than built).
  **Notifications — the one remaining item from that file — shipped as Feature 14 below.**
  `PeerTute missing features.md` is now fully addressed.
- Longer list of explicitly-future items (AI matching, video/screen-share/whiteboard, session
  recording, referrals, campus ambassador program, etc.) in the strategy doc §14 — reasonable
  backlog, nothing urgent.

## Other pending items (pre-existing, not from the new strategy doc)

- **`documentation/URGENT_BUGS.md` — P0 queue, raised from owner testing 2026-08-06. Work these
  before any new feature work.** 13 items: screen overflow, no unverified-tutor warning, no
  password recovery, no signup input guards or email/phone verification, tutor can't edit
  courses, screenshot/recording decision, broken attachment view+download, two-sided session
  timer handshake + stop/pause/auto-end flow, full-detail reporting to admin, strike notices,
  one-time T&C gates, and a violated-guidelines PDF on ban. Three of them (password reset,
  signup verification, ban PDF) are blocked on the same missing piece: a transactional email
  provider, which the pilot deployment doesn't have configured.

- `session_completed_paid` XP hook at session close (only review-XP hooks ship today).
- `session_share` UI (FR-2.11/3.10).
- FR-7.2 60-day no-booking search deprioritization.
- **Realtime chat is still polling, not WebSocket** — but as of 2026-08-01 all three thread
  types now poll (previously group chat had *no* live-update mechanism at all, only loading
  once; see Feature 16 below). A real WebSocket gateway remains future work — see that
  Feature's write-up for the tradeoff reasoning on why polling was kept for now. One
  remaining inconsistency: 1:1 session chat and group chat both poll incrementally
  (`after=<lastId>`); the tutoring-request thread (`request_chat_screen.dart`) still
  re-fetches the whole thread every 4s — low-volume threads, so not urgent, but worth
  aligning if that screen gets touched again.
- Richer admin analytics (FR-9.6) — the tutor analytics dashboard (Feature 4) was scoped
  Flutter-only by explicit decision, so this is still unaddressed on the admin side.
- **Search-appearances tracking** — deferred from Feature 4: would need an event fired per
  search result row, a write-volume concern on the search endpoint (`tutors.service.ts`
  can return many rows per request) that needs its own design pass on batching/sampling.
  The `tutor_analytics_event` schema (Feature 4) already supports adding this as a new
  `event_type` enum value with no further migration.
- ~~Dead "Recommended tutors" tap target~~ **FIXED as part of Feature 15.**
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

## Future Features / Future Enhancements

Recorded here as future business direction. Individual items may be promoted out of this section
into active work — check `documentation/URGENT_BUGS.md` before assuming something here is still
merely aspirational.

### Future Monetization Tiers

> **STATUS CHANGED 2026-08-06 — no longer roadmap-only.** The project owner promoted both tiers
> into the P0 queue as `URGENT_BUGS.md` item 14, and extended the model so **students** get a paid
> tier as well as tutors (a "pro" version on both sides). The tier definitions below remain the
> spec; `URGENT_BUGS.md` item 14 carries the work item, its dependencies, and the open questions.
> Note the ordering constraint recorded there: Student+ is gated on URGENT_BUGS item 7, since
> attachments — its headline benefit — are currently broken.

#### Student+ (K10/month)

The core learning experience remains free. Students can continue to search for tutors, book
one-on-one sessions, browse and join group sessions, and communicate through basic text chat
without a subscription.

Student+ is a convenience-focused subscription that unlocks richer communication and
collaboration features rather than restricting access to tutoring itself. Planned benefits
include:

- Upload attachments (PDFs, Word documents, images, screenshots, lecture notes, assignments,
  past papers, etc.) in tutor chats.
- Attach files when creating tutoring requests so tutors can better understand the problem
  before responding.
- Higher attachment limits and larger file sizes.
- Future premium communication tools (voice notes, richer media, and similar productivity
  features).

The goal is to improve the quality and efficiency of tutor-student communication without
placing core educational access behind a paywall.

#### Tutor Pro (K99/month)

Tutor Standard (K69/month) remains the primary subscription for tutors and continues to include
everything required to earn through the platform, including tutor profiles, one-on-one
tutoring, group sessions, tutoring requests, messaging, ratings, and analytics.

Tutor Pro is intended as a professional productivity tier for tutors who want additional tools
to help them evaluate and manage tutoring opportunities more efficiently.

Planned benefits include:

- Preview all attachments uploaded with tutoring requests before expressing interest.
- Advanced request filtering (budget, year of study, deadline, program, etc.).
- Enhanced analytics and performance insights.
- Priority discovery features where appropriate and fair.
- Future AI-assisted productivity tools.
- Tutor Pro badge.

The objective is to help tutors make better decisions before committing to a tutoring request
while keeping all essential earning features available in the Standard tier.

#### Design Philosophy

The platform should remain valuable for free users while premium subscriptions provide
convenience, productivity, and professional tools rather than restricting access to learning.
The monetization model should encourage upgrades through additional value instead of limiting
the platform's core educational experience.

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
  - **4 of this session's 7 SDD cycles found real bugs during manual/final review that
    per-task code review missed** (Features 1-4; Feature 5 and both halves of Feature 6 came
    back clean from their final reviews, beyond Minor polish items) — every substantial new
    feature so far has shipped at least one fix discovered only by actually running the thing
    or by the final holistic pass; revisions to already-reviewed work have stayed clean.
    Don't skip manual verification even when all per-task reviews are clean.
  - **Task-level review still catches real problems even on "clean" features**: Feature 6
    Part A's Task 1 had a task-scoped fix-and-re-review round (the CRLF-checksum-ledger
    issue, see Feature 6 above) despite the feature's own final review being clean —
    per-task and final review catch different classes of problem, keep both.
- Small, well-scoped implementer deviations (e.g. adding a missing env var to make a test
  pass) get caught and fixed by the controller directly rather than spawning another
  subagent round-trip when the fix is small and well-understood.
- User decisions are asked for explicitly via structured questions at real fork points
  (schema design, security trade-offs, scope) — never guessed, especially anything pricing
  or security-gating related.
