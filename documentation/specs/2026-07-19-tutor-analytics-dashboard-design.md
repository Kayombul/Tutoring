# Tutor Analytics Dashboard — Design (2026-07-19)

## Purpose

Give tutors visibility into how their profile is performing: profile views, how quickly
they respond to booking requests, completed-session count, and rating. This is the first
item from the new strategy doc's pending-feature list
(`documentation/PROJECT_STATUS_2026-07-18.md`, "Pending feature work").

## Scope (v1)

In scope:
- **Profile views** — new instrumentation, new event table.
- **Booking response time** — derived from existing `booking_session` timestamps, no new
  event stream.
- **Completed sessions + avg rating + review count** — already computed elsewhere
  (reused, not re-derived).

Explicitly deferred:
- **Search appearances** — would require firing an event per search result row, which is a
  write-volume concern (`tutors.service.ts` search query can return many rows per request);
  needs its own design pass on batching/sampling. The schema below leaves room for it
  (`analytics_event_type` enum) without a future migration to add the table.
- Admin-console visibility of these metrics (ties into FR-9.6 backlog item; not this pass).

## Schema

New migration `db/migrations/0009_tutor_analytics.sql`:

```sql
-- PeerTute — Tutor analytics event log
-- PostgreSQL 14+ · depends on 0001_init.sql
--
-- Generic event log rather than a dedicated counter column: event_type is an enum so
-- future event types (e.g. search_appearance) can be added with ALTER TYPE ... ADD VALUE,
-- no new table/migration needed. actor_user_id is nullable so a row survives if the
-- viewing user's account is later deleted.

BEGIN;

CREATE TYPE analytics_event_type AS ENUM ('profile_view');

CREATE TABLE tutor_analytics_event (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tutor_id      BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    event_type    analytics_event_type NOT NULL,
    actor_user_id BIGINT REFERENCES app_user(id) ON DELETE SET NULL,
    occurred_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_tutor_analytics_event_tutor ON tutor_analytics_event(tutor_id, event_type, occurred_at);

COMMIT;
```

No changes to `booking_session`: `confirmed_at` already exists (added in `0006_session_lifecycle.sql`,
set exactly once when a tutor accepts — also the FR-7.1 trial-clock trigger). `declined` is a
terminal state (no code transitions a session out of `declined`), so `updated_at` on a
declined row is safe to reuse as the response timestamp without a dedicated column.

After the migration: regenerate Prisma (`db:pull` + `db:gen`) per the project's
schema-is-the-contract convention.

## API

### Instrumentation

`TutorsService.getTutorDetail()` (backs the existing `GET /api/tutors/:id`): after loading
the profile, insert a `profile_view` row when the requesting user is not the tutor being
viewed (`req.user.id !== tutorId`). Self-views are excluded — a tutor opening their own
profile must not inflate their own stats.

### Read endpoint

`GET /api/me/tutor-analytics?range=7d|30d|90d|all` — tutor-only (`JwtAuthGuard` + the same
"is this user a tutor" check used elsewhere in `profiles`/`tutors`).

Response:

```ts
{
  profileViews: number;              // COUNT(*) from tutor_analytics_event, event_type='profile_view', in range
  completedSessions: number;         // existing count source (same as used elsewhere for this tutor)
  avgRating: number;                 // existing source, same as search ranking
  reviewCount: number;
  avgResponseTimeMinutes: number | null; // null if respondedCount === 0
  respondedCount: number;            // how many bookings the average is based on
}
```

Response-time query, scoped to the tutor's own `booking_session` rows within `range`:
- `status = 'confirmed'` → duration = `confirmed_at - created_at`
- `status = 'declined'` → duration = `updated_at - created_at`
- All other statuses (`requested`, `expired`, `in_progress`, `completed`, `cancelled`,
  `stalled`) are excluded from the average — either not yet responded to, or a state where
  the response moment isn't reliably recoverable from existing timestamps. `respondedCount`
  lets the UI distinguish "no data yet" from "responds instantly."

`range` bounds the query by `created_at` (or `occurred_at` for the event table); `all` means
no lower bound.

## Flutter

New screen in the Tutor flow, reachable from wherever the tutor currently reaches
profile/settings (following the existing nav entry point, not inventing a new one).

- Range selector: 7d / 30d / 90d / all, matching the API's `range` param.
- Four stat tiles: Profile Views, Avg. Response Time, Completed Sessions, Avg. Rating (with
  review count as a subtitle).
- If `respondedCount == 0`, the response-time tile shows "No data yet" instead of a
  misleading number.
- Data fetch follows the existing `provider` + `http` service pattern already used by other
  screens (e.g. the profile screen) — no new state-management approach introduced.
- Colors via `AppColors` static getters (the dark-mode feature's established convention),
  not raw `Theme.of(context)`, so the screen repaints correctly on the app's
  `KeyedSubtree`-driven theme switch.

## Testing

- e2e (HTTP against a running server, per this project's Prisma-7/Jest constraint):
  - profile view fires on tutor-detail fetch by another user, not on self-view
  - `GET /api/me/tutor-analytics` returns correct counts for a seeded tutor with a mix of
    confirmed/declined/requested bookings and profile views across the range boundary
  - endpoint is tutor-only (403 for a student account)
- No new Flutter widget tests beyond this project's existing pattern (pixel-verification via
  the Browser-pane recipe in the status doc, not a formal widget-test suite).

## Open questions resolved during brainstorming

- Search appearances deferred (write-volume concern, needs its own design pass).
- Response time = booking accept/decline only (not message-reply time).
- Self-views excluded from profile-view counts.
- Dashboard is Flutter-only for v1 (not admin console).
- No new `booking_session` migration needed — `confirmed_at` already exists;
  `declined`'s `updated_at` is safe to reuse since `declined` is terminal.
