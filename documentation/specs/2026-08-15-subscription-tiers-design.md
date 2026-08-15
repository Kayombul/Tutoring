# Subscription Tiers (Student+ / Tutor Pro) — Design

Status: written 2026-08-15, not yet built. **Partially gated — see "Payment rail" below.**

Implements `URGENT_BUGS.md` item 14. Tier definitions (benefits, pricing, philosophy) live in
the *Future Monetization Tiers* section of `PROJECT_STATUS_2026-07-18.md`; this document is the
engineering design, not a restatement of the business case.

## Problem

PeerTute has exactly one paid plan, and it is structurally tutor-only.

- `subscription` has `tutor_id` as its **primary key**, `REFERENCES tutor_profile(user_id)`.
  A student cannot have a subscription row at all — this is not a missing feature, it is a
  schema identity problem.
- `payment_transaction.tutor_id` has the same FK, so a student payment cannot even be recorded.
- A `plan String @default("standard")` column already exists but is **inert**: it is echoed in
  two read paths (`api/src/admin/admin-subscriptions.service.ts:32`,
  `api/src/subscriptions/subscriptions.service.ts:271`) and nothing anywhere gates on it.
- There is no entitlement concept. Every feature is available to every authenticated user of the
  right role; the only gate that exists is subscription *status* (active/grace/expired) deciding
  whether a tutor appears in search.

The good news is that the blast radius is small. Application queries against `subscription` are
confined to `admin-dashboard.service.ts`, `admin-subscriptions.service.ts`, and
`subscriptions.service.ts`. This is a deep change to a narrow surface.

## Decisions taken with the project owner (2026-08-15)

1. **Attachments stay partly free.** Every student keeps a basic allowance; Student+ raises
   limits and unlocks the heavier document types. Attachments are free for everyone today (item
   7 fixed them days ago), and taking that away would read as a takeaway. The upsell is *more*,
   not *again*.
2. **Existing tutors are grandfathered onto Standard at K69**, with exactly the features they
   have today. Pro is opt-in. No surprise charges, no lost access.
3. **Student+ has no free trial.** At K10/month a trial adds billing complexity for little
   conversion gain, and the free tier already serves the purpose — core learning stays free
   permanently, so the "trial" never expires.

## Payment rail — deliberately deferred (Gate 0)

`LAUNCH_CHECKLIST.md` Gate 0 is unresolved: Student+ sells in-app functionality, which may
oblige Google Play Billing rather than pawaPay. **That question does not block this work**, as
long as the design keeps the rail at arm's length:

- The entitlement layer — plans, capabilities, gating, upgrade/downgrade — is **identical**
  under either rail. It is decided by "what plan is this user on", never by "how did the money
  arrive".
- Money continues to enter through the existing `MomoGateway` seam
  (`api/src/subscriptions/momo/momo.gateway.ts`), still bound to `MockMomoGateway`.
- **Do not build a real rail in this feature.** Not pawaPay, not Play Billing. When Gate 0 is
  answered, the rail becomes one implementation behind the existing seam.

Consequence: at the end of this work, tiers are fully functional against the mock gateway and
can be exercised end to end in dev and e2e, but no real money moves. That is the correct
stopping point.

## Scope

**In:**

- Re-key `subscription` and `payment_transaction` from tutor to user.
- A real `plan_tier` enum replacing the inert `plan` string.
- A central entitlements service — the single source of truth for "may this user do X".
- Gating at the attachment upload paths (the only benefit that exists today to gate).
- Tutor Pro badge, and attachment preview on tutoring requests.
- Upgrade / downgrade / cancel paths for both roles.
- Student-side subscription UI (does not exist at all today).
- Admin console: plan visibility and filtering.
- Grandfathering backfill.

**Out (explicitly, with reasons):**

- **Priority discovery for Tutor Pro.** Paid search ranking on a two-sided marketplace is a
  fairness problem, not a feature flag — students searching for help should not be quietly
  steered by who paid. It needs its own design pass and its own owner conversation. The tier
  copy already hedges it with "where appropriate and fair"; honour that by not shipping it
  blind.
- **AI-assisted tools** — no design exists.
- **Voice notes / richer media** — separate feature; Student+ ships without them and gains them
  later.
- **Enhanced analytics for Pro** — the existing tutor analytics dashboard (Feature 4) is not
  yet decomposed into "standard" vs "enhanced". Deferred until someone decides what enhanced
  actually means; shipping a Pro tier that promises vaguely-better analytics is how you get
  refund requests.
- **Any real payment rail** — see Gate 0 above.
- **Advanced request filtering for Pro** — in principle a good Pro benefit, but the filter set
  (budget, year, deadline, program) needs UX work on the tutoring-request list that is
  independent of billing. Ship the entitlement flag; wire the UI in a follow-up.

## Data model — migration `0026_subscription_tiers.sql`

Recall the golden rule: raw SQL is the schema contract; regenerate Prisma afterwards with
`db:pull` + `db:gen`, never hand-edit `schema.prisma`.

### New enum

```sql
CREATE TYPE plan_tier AS ENUM ('free', 'student_plus', 'tutor_standard', 'tutor_pro');
```

`free` is represented explicitly rather than by a missing row. Users with no subscription row
still resolve to `free` in the entitlements service (see below), but having the value means the
admin console and analytics can talk about the free cohort without special-casing NULL.

### Re-key `subscription` from tutor to user

This is the heart of the migration and the one genuinely risky step.

```sql
ALTER TABLE subscription RENAME COLUMN tutor_id TO user_id;
ALTER TABLE subscription DROP CONSTRAINT subscription_tutor_id_fkey;
ALTER TABLE subscription
  ADD CONSTRAINT subscription_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES app_user(id) ON DELETE CASCADE;
```

The PK moves with the rename, so the identity stays one row per subscriber. The FK widens from
`tutor_profile(user_id)` to `app_user(id)` — every existing row still satisfies it, because
every tutor_profile row is an app_user row. **This widening is safe in one direction only**: it
must never be narrowed back once students hold rows.

### Replace the inert `plan` string with the enum

```sql
ALTER TABLE subscription
  ALTER COLUMN plan DROP DEFAULT,
  ALTER COLUMN plan TYPE plan_tier USING (
    CASE plan WHEN 'standard' THEN 'tutor_standard'::plan_tier
              ELSE 'tutor_standard'::plan_tier END
  ),
  ALTER COLUMN plan SET DEFAULT 'tutor_standard'::plan_tier;
```

The `CASE` collapses to a single outcome deliberately: **this is the grandfathering step**
(decision 2). Every existing subscription row belongs to a tutor on the old single plan, so all
of them become `tutor_standard` at their existing price. No row is upgraded, nobody's amount
changes, nobody loses access.

### `payment_transaction`

Same rename and FK widening (`tutor_id` → `user_id`, FK to `app_user`). Without it a student
payment cannot be recorded, and the reconciliation path in `webhooks.controller.ts` would have
nowhere to write.

### Guard against role-mismatched plans

A student must not end up on `tutor_pro`, and vice versa. A DB-level CHECK cannot see the user's
role without a subquery, so this is enforced in the entitlements service and covered by e2e
tests rather than by a constraint. Note this explicitly in the migration comment so a future
reader does not assume the DB is protecting them.

## Entitlements (`api/src/subscriptions/entitlements/`, new)

One service, one source of truth. Every gate in the codebase asks this and nothing else.

```ts
export interface Entitlements {
  tier: plan_tier;
  attachmentMaxBytes: number;
  attachmentMimeAllowlist: string[];
  attachmentsPerThreadPerDay: number | null;   // null = unmetered
  canPreviewRequestAttachments: boolean;
  canUseAdvancedRequestFilters: boolean;
  hasProBadge: boolean;
}
```

Resolution: look up the user's subscription row; if there is none, or its status is not
`active`/`trial`/`grace`, resolve to `free`. **Grace resolves to the paid tier** — a tutor whose
PIN prompt has not been approved yet must not silently lose features mid-grace-window; that is
the whole point of the grace window.

### The tier table

| | free | student_plus | tutor_standard | tutor_pro |
|---|---|---|---|---|
| Attachment max size | 2 MiB | 15 MiB | 15 MiB | 15 MiB |
| Attachment types | jpg, png, webp, pdf, txt | + doc, docx, ppt, pptx | all | all |
| Attachments per thread per day | 5 | unmetered | unmetered | unmetered |
| Preview request attachments | no | n/a | no | yes |
| Advanced request filters | no | n/a | no | yes |
| Pro badge | no | no | no | yes |

The free row implements decision 1 concretely: a student can still send a photo of a problem or
a small PDF — the common case — and hits the wall only on large files, Office documents, or
heavy use. Current behaviour for everyone is the 15 MiB / all-types row
(`api/src/storage/message-attachments.service.ts:6`), so free users do lose *something*; the
numbers above are chosen so that the loss is one most students never encounter.

**These numbers are a proposal, not a decision.** They are the one part of this spec most worth
challenging before implementation.

Tutors are not sold attachment limits at all — a tutor on `tutor_standard` gets the full
attachment behaviour, because charging a tutor K69 and then metering their replies would be
absurd. `n/a` cells above are simply unreachable role/tier combinations.

## Gating points

- `api/src/storage/message-attachments.service.ts` — `MAX_BYTES` and `MIME_TO_EXT` become
  per-request values resolved from entitlements rather than module constants. All three chat
  surfaces route through here, so this one change covers session, group and request chat.
- Per-thread-per-day counting is new. Count `message_attachment` rows for the thread and sender
  since local midnight. Reject with a distinct error code so the client can offer the upgrade
  prompt rather than showing a generic failure.
- **Tutoring-request attachments do not exist yet** (`api/src/tutoring-requests/` has no
  attachment handling). Student+ promises them, so they are net-new build in this feature, not
  a gate over something existing.
- Pro badge — a flag on the tutor search/detail payload.

## API surface

- `GET /api/me/entitlements` — resolved tier + limits. The client must render gates from this,
  never from a hardcoded tier check, so limits can move without an app release.
- `GET /api/subscriptions/plans` — available plans for the caller's role.
- `POST /api/me/subscription` — subscribe/upgrade/downgrade `{ tier }`.
- `DELETE /api/me/subscription` — cancel (runs to period end; does not revoke immediately).
- Existing tutor subscription endpoints stay, re-pointed at `user_id`.

## Flutter app

- Student: a subscription screen (none exists), an upgrade prompt at the point of refusal —
  when a file is too large or the wrong type, not as an interstitial — and a plan indicator in
  profile.
- Tutor: plan picker with Standard/Pro comparison, current-plan state, Pro badge on own profile.
- Gates read `GET /api/me/entitlements`, cached per session and refreshed after any plan change.

## Admin console

- Plan column and filter on the subscriptions list; the existing status filter stays.
- Dashboard counts split by tier (currently counts only `active` and `trial` across one plan).
- Staff plan override, audited through the existing `admin_action` trail like every other staff
  mutation.

## Testing

E2E is the house standard (real HTTP, no mocking) and this feature is mostly rules, so it is
well suited:

- **Grandfathering**: seed pre-migration-shaped subscriptions, migrate, assert every row is
  `tutor_standard` at an unchanged amount. This is the highest-value test in the set — it
  protects paying users.
- Entitlement matrix: every tier against every gate, including the free/small-file boundary.
- Grace resolves to paid, expired resolves to free.
- Per-day attachment counter: boundary at the limit, and rollover at local midnight (the
  subscription grace-lapse timezone bug in Feature 12 was exactly this class of error — use the
  same UTC-pinned test client).
- Role mismatch: a student cannot reach `tutor_pro`, a tutor cannot reach `student_plus`.
- A student can hold a subscription at all — the thing the old schema made impossible.

## Risks

1. **The re-key touches the payment table.** Take a backup before running 0026 against anything
   with real rows in it. It is reversible on paper; it is not reversible if the migration is
   interrupted halfway on a live DB.
2. **Gate 0 could still reshape the rail** — but not this design, provided the seam is honoured.
   The failure mode to avoid is someone "finishing the job" by wiring pawaPay in.
3. **Free-tier attachment numbers are guesses.** If they are too tight the pilot feels worse
   than it did last week; too loose and Student+ has nothing to sell. Revisit after real usage
   data — the values live in one table in one service precisely so they can move.

## Open questions

- Are the proposed free-tier attachment limits (2 MiB, images+PDF+txt, 5 per thread per day)
  acceptable? This is the main thing to confirm before implementation starts.
- Tutor Pro at K99 currently has only three concrete, buildable benefits in scope (badge,
  request attachment previews, advanced-filter entitlement) once analytics and priority
  discovery are deferred. **Is that enough to justify K99 against Standard's K69?** It may be
  better to ship Student+ first and hold Pro until it has more substance — worth deciding
  before building the tutor half.
