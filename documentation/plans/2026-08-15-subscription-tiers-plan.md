# Subscription Tiers (Student+ / Tutor Pro) Implementation Plan

> **For agentic workers:** implement task-by-task, in order. Steps use checkbox (`- [ ]`)
> syntax for tracking. Each task ends with its own verification step — run it before moving on.

Design doc: `documentation/specs/2026-08-15-subscription-tiers-design.md`. Read it first; this
plan does not restate the rationale, only the work.

**Goal:** Turn PeerTute's single tutor-only paid plan into a four-tier, two-role entitlement
model — `free`, `student_plus`, `tutor_standard`, `tutor_pro` — with gating driven by one
central service, existing tutors grandfathered onto Standard at an unchanged K69, and no real
payment rail wired in.

**Architecture:** One migration re-keys `subscription` and `payment_transaction` from tutor
identity to user identity and converts the inert `plan` string to a `plan_tier` enum. A new
`EntitlementsService` (`api/src/subscriptions/entitlements/`) becomes the single source of
truth for "may this user do X", resolving a tier from the subscription row and returning a
limits object. Every gate in the codebase asks that service and nothing else. The Flutter
client renders gates from `GET /api/me/entitlements` rather than hardcoded tier checks, so
limits can move without an app release.

**Tech Stack:** Raw SQL migration in `db/migrations/` (the schema is the contract), NestJS 11 +
Prisma 7 for `api/`, React + Vite for `admin/`, Flutter (provider + http) for `app/`. No new
dependencies in any of the three.

## Assumptions (stated because they were not confirmed before planning)

- **Free-tier attachment limits** are the spec's proposal: 2 MiB, `jpg/png/webp/pdf/txt`, 5 per
  thread per day. They live in exactly one table in one service (Task 2) so changing them later
  is a one-line edit, not a refactor.
- **Tutor Pro is worth building at K99.** This was flagged as an open question — with analytics
  and priority discovery deferred, Pro has three concrete benefits. **Task 8 is therefore
  sequenced last and is independently skippable.** Tasks 1–7 deliver Student+ and the full
  entitlement model without it. If the answer is "hold Pro", stop after Task 7 and the branch is
  still coherent and shippable.

## Global Constraints

- **No real payment rail.** Not pawaPay, not Play Billing. `LAUNCH_CHECKLIST.md` Gate 0 is
  unresolved. Money keeps entering through `MomoGateway`, still bound to `MockMomoGateway`. If a
  task seems to need a real gateway, it is out of scope — stop and flag it.
- **The DB schema is the contract.** Write raw SQL in `db/migrations/`, run `npm run migrate`,
  then regenerate Prisma with `db:pull` + `db:gen`. **Never hand-edit `api/prisma/schema.prisma`.**
- **Grace resolves to the paid tier.** A subscriber in `grace` keeps paid entitlements. Mobile
  money has no silent auto-renew, so grace is the normal path after a missed PIN prompt, not an
  exception. Losing features mid-grace defeats the window's purpose.
- **No subscription row means `free`.** Never throw on a missing row; every authenticated user
  resolves to some tier.
- **Clients never hardcode tier logic.** The app asks `GET /api/me/entitlements` and renders from
  the response.
- **Role/tier mismatch is enforced in the service, not the DB.** A CHECK constraint cannot see
  the user's role without a subquery. Say so in the migration comment so nobody assumes the DB is
  protecting them.
- Tests are e2e over real HTTP, no mocking, matching the house standard.

---

### Task 1: Migration `0026_subscription_tiers.sql` — re-key and grandfather

- [ ] Write `db/migrations/0026_subscription_tiers.sql`:
  - [ ] `CREATE TYPE plan_tier AS ENUM ('free', 'student_plus', 'tutor_standard', 'tutor_pro');`
  - [ ] `subscription`: rename `tutor_id` → `user_id`, drop the `tutor_profile` FK, add FK to
        `app_user(id) ON DELETE CASCADE`. The PK travels with the rename.
  - [ ] `subscription.plan`: drop default, convert `TEXT` → `plan_tier` with a `USING` clause
        mapping every existing value to `tutor_standard`, re-set default to `tutor_standard`.
        **This single statement is the grandfathering** — every current subscriber is a tutor on
        the old plan, and they all land on Standard at an unchanged amount.
  - [ ] `payment_transaction`: same rename and FK widening (`tutor_id` → `user_id`, FK to
        `app_user`).
  - [ ] Comment block explaining that role/tier consistency is enforced in application code, and
        that the FK widening is safe in one direction only — it must never be narrowed back once
        students hold rows.
- [ ] Run `cd db; npm run migrate`.
- [ ] Regenerate Prisma: `db:pull` then `db:gen`. Confirm `schema.prisma` now shows
      `subscription.user_id` and `plan plan_tier`.
- [ ] Fix the resulting compile errors — every `tutor_id` reference on these two models. Expect
      them in `api/src/subscriptions/subscriptions.service.ts`,
      `api/src/subscriptions/webhooks.controller.ts`,
      `api/src/subscriptions/subscription-maintenance.service.ts`,
      `api/src/admin/admin-subscriptions.service.ts`, `api/src/admin/admin-dashboard.service.ts`.
      Mechanical rename only — no behaviour change in this task.

**Verify:** `nest build` clean. Existing subscription e2e suite passes unchanged — if it does
not, the rename changed behaviour and that is a bug, not an expected consequence.

**Risk:** this touches the payment table. Take a DB backup first. It is reversible on paper but
not if interrupted halfway against a live database.

---

> **Task 1 landed 2026-08-15.** Migration applied, all 3 existing subscription rows grandfathered
> onto `tutor_standard` with amounts untouched, `nest build` clean, and the
> subscriptions + admin + notifications suites green (27/27). Test SQL in
> `subscriptions.e2e-spec.ts` and `notifications.e2e-spec.ts` referenced `subscription.tutor_id`
> in raw queries and was renamed with the column.
>
> **Pre-existing e2e failures found while verifying — NOT caused by this branch.** 13 tests
> across 4 suites fail on `main` as well. Diagnosed so the next session does not repeat the work:
>
> - `tutors.e2e-spec.ts` (4) and `dashboard.e2e-spec.ts` (1) — the dev database holds three
>   **approved tutor accounts from the owner's own manual testing**, created 2026-07-27 to
>   2026-08-06. One (`nshima@sausage.com`) teaches `CSC1000`, which is `courses.body[0]` — the
>   exact course these specs use as `courseId1`. The specs assert absolute result counts
>   (`toBe(4)`), so a real approved tutor on a seeded catalog course breaks them. The specs are
>   at fault for asserting global counts against shared catalog data, not the accounts.
> - `group-sessions.e2e-spec.ts` (7) — ~~six describes share a `tag` and collide on duplicate
>   emails~~ **that diagnosis was wrong** (each describe already has its own `tag2`…`tag6`).
>   Real cause, found 2026-08-16: `insertGroupSession` signs seat participants up as
>   `seat${i}_${random}`, and the account-field guards from URGENT_BUGS item 4 reject any name
>   containing digits or symbols. The 400 came from `beforeAll`, which is why all 7 failed.
> - `uploads.e2e-spec.ts` (1) — the spec compares `email === '..._Tutor@peertute.test'`, but
>   those same item 4 guards lowercase the address on signup, so the lookup never matched.
>
> **All 13 fixed 2026-08-16 on branch `claude/fix-e2e-suite`; suite is 214/214.** Three of the
> four causes trace to item 4's input guards landing without the fixtures being updated to
> match — worth remembering when adding validation: the test suite is a consumer of it too.
>
> None of this is in scope here. Worth its own cleanup pass: make the specs assert relative to
> their own fixtures rather than global counts, and give each describe a unique signup suffix.

---

### Task 2: `EntitlementsService` — the single source of truth

- [ ] Create `api/src/subscriptions/entitlements/entitlements.service.ts` with the `Entitlements`
      interface from the design doc (`tier`, `attachmentMaxBytes`, `attachmentMimeAllowlist`,
      `attachmentsPerThreadPerDay`, `canPreviewRequestAttachments`,
      `canUseAdvancedRequestFilters`, `hasProBadge`).
- [ ] Put the tier table in **one exported const** — this is the file people will edit when the
      numbers change. Values per the design doc's table.
- [ ] `resolve(userId): Promise<Entitlements>`:
  - [ ] Look up the subscription row. No row → `free`.
  - [ ] Status `active` / `trial` / `grace` → the row's `plan`. Anything else → `free`.
- [ ] `assertCan(userId, capability)` throwing a **distinct, machine-readable error code** (e.g.
      `ENTITLEMENT_REQUIRED` with the needed tier in the body) so the client can show an upgrade
      prompt rather than a generic failure.
- [ ] Export from `SubscriptionsModule` so other modules can inject it.
- [ ] `GET /api/me/entitlements` returning the resolved object.

**Verify:** e2e — each of the four tiers resolves correctly; no row resolves to `free`; a `grace`
subscriber keeps paid entitlements; an `expired` one does not.

---

### Task 3: Gate the attachment upload path

- [ ] `api/src/storage/message-attachments.service.ts`: `MAX_BYTES` and `MIME_TO_EXT` stop being
      module constants used directly. The upload method takes the caller's resolved entitlements
      and validates size and MIME against them. Keep the module-level map as the **superset** of
      types the system can store; entitlements select a subset from it.
- [ ] Per-thread-per-day counting (new): count this sender's attachments in this thread since
      local midnight; reject over the limit with the Task 2 error code. `null` means unmetered —
      skip the query entirely rather than counting to infinity.
- [ ] Wire the entitlement lookup into all three chat surfaces. They already share this service,
      so the change lands once.

**Verify:** e2e — a free user can send a 1 MiB PNG and is refused a 5 MiB DOCX; a `student_plus`
user succeeds at both; the per-day counter refuses the 6th and allows the 5th. **Pin the test
client to UTC** for the midnight-rollover case — the Feature 12 grace-lapse bug was exactly this
class of error.

---

### Task 4: Subscription API for both roles

- [ ] `GET /api/subscriptions/plans` — plans available to the caller's role. A student sees
      `free` and `student_plus`; a tutor sees `tutor_standard` and `tutor_pro`.
- [ ] `POST /api/me/subscription { tier }` — subscribe / upgrade / downgrade.
  - [ ] Reject role-mismatched tiers (student → tutor tier and vice versa) with a clear 400.
  - [ ] Student+ gets **no trial** (owner decision) — a new student subscription starts `active`
        pending collection, not `trial`.
  - [ ] Collection continues through `MomoGateway`. Mock only.
- [ ] `DELETE /api/me/subscription` — cancel at period end, not immediate revocation.
- [ ] Re-point the existing tutor endpoints at `user_id`; keep their paths stable so the app does
      not break.

**Verify:** e2e — a student can hold a subscription (impossible before this branch); role
mismatch is refused both ways; cancel leaves entitlements intact until period end.

---

### Task 5: Flutter — entitlements client and student subscription UI

- [ ] `PeerApi` method for `GET /api/me/entitlements`; model class; cache per session; refresh
      after any plan change.
- [ ] Student subscription screen (none exists today): current plan, what Student+ adds, subscribe
      and cancel.
- [ ] **Upgrade prompt at the point of refusal** — when a file is rejected for size or type, not
      as an interstitial or a nag on launch. The moment of refusal is the only place the upsell is
      honest and useful.
- [ ] Plan indicator in the profile screen.
- [ ] Attachment picker reads the allowlist from entitlements rather than its own hardcoded list,
      so a free user sees why a type is unavailable instead of a silent rejection after picking.

**Verify:** manual, on a real device per house convention. Free student hits the wall and sees the
prompt; subscribing lifts it without an app restart.

---

### Task 6: Tutoring-request attachments (net-new Student+ benefit)

`api/src/tutoring-requests/` has no attachment handling at all — Student+ promises it, so this is
new build, not a gate over something existing.

- [ ] Migration `0027`: attachment reference(s) on the tutoring-request row (mirror the shape
      `message_attachment` already uses rather than inventing a second pattern).
- [ ] Upload on request creation, routed through `MessageAttachmentsService` so entitlement gating
      and storage handling are inherited, not duplicated.
- [ ] Return attachment metadata on request read; **withhold the content** unless the caller may
      preview it (Task 8's Pro gate — until then, only the request's owner may fetch content).
- [ ] Flutter: attach files when creating a request; the student-side view shows what they sent.

**Verify:** e2e — a free student cannot attach to a request; a Student+ student can; a tutor
without preview entitlement sees that attachments exist but cannot fetch their content.

---

### Task 7: Admin console

- [ ] Plan column and filter on the subscriptions list (keep the existing status filter).
- [ ] Dashboard counts split by tier — today it counts only `active` and `trial` across one plan.
- [ ] Staff plan override, audited through the existing `admin_action` trail like every other
      staff mutation.

**Verify:** e2e for the API side; manual pixel-check of the admin list per house convention.

---

### Task 8: Tutor Pro — GATED, do not start without the owner's answer

**Stop here and confirm before implementing.** Open question from the design doc: with enhanced
analytics and priority discovery both deferred, Pro's concrete benefits are the badge, request
attachment previews, and the advanced-filter entitlement. Whether that justifies K99 against
Standard's K69 is the owner's call. Tasks 1–7 stand alone if the answer is "hold Pro".

- [ ] `hasProBadge` surfaced on tutor search and detail payloads; badge in the Flutter tutor card
      and profile.
- [ ] `canPreviewRequestAttachments` gates the request-attachment content endpoint from Task 6.
- [ ] `canUseAdvancedRequestFilters` returned and enforced. **Entitlement flag only** — the filter
      UI itself is explicitly deferred to a follow-up, since the filter set needs UX work
      independent of billing.

**Verify:** e2e — a Standard tutor cannot fetch request-attachment content, a Pro tutor can.

---

### Task 9: Final whole-branch review

> **Completed 2026-08-16.** Full e2e 201/214 — the 13 failures are the pre-existing ones
> diagnosed under Task 1 (group-sessions 7, tutors 4, dashboard 1, uploads 1), same suites and
> same counts as before this branch began, none caused by it. `nest build`, `flutter analyze`
> and admin `tsc` all clean; API unit tests 76/76.
>
> **The grandfathering test did not exist and was written during this review** — Tasks 1–8
> verified it once by hand and never automated it, despite the plan calling it the highest-value
> test in the branch. `test/grandfathering.e2e-spec.ts` replays migration 0026's conversion
> against a scratch table. Writing it surfaced a real gap in the first draft: the replay omitted
> the `DROP DEFAULT` step, and Postgres refuses the whole conversion without it. The migration
> has it; a hand-written replay that skipped it would have masked that.
>
> Payment-rail grep is clean: `MOMO_GATEWAY` is still bound to `MockMomoGateway`, and the only
> matches for pawaPay/Flutterwave/MoneyUnify anywhere in `api/src` are the pre-existing doc
> comments on the gateway seam. No real rail was introduced, as Gate 0 requires.

- [ ] Full e2e suite green.
- [ ] `nest build` and `flutter analyze` clean.
- [ ] **Confirm no real payment rail was introduced** anywhere in the branch — grep for pawaPay,
      Play Billing, and any new HTTP client under `subscriptions/`.
- [ ] Confirm the grandfathering test exists and passes. It is the highest-value test in this
      branch: it protects people who are already paying.
- [ ] Update `URGENT_BUGS.md` item 14 with what landed and what was deferred, and mark it FIXED
      only if Task 8 shipped — otherwise record it as partially delivered with Pro outstanding.
