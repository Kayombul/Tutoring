# Group Tutoring Sessions (V1) — Design

Status: approved, not yet built. Written 2026-07-21.

## Problem

PeerTute today only supports one-on-one tutoring: `booking_session` hard-assumes exactly one
`student_id` and one `tutor_id`, and the dual-timer trust mechanism built on top of it is the
whole point of that architecture. The strategy doc (`PeerTute – Business Features & Product
strategy considerations.txt`, "2. Group Tutoring Sessions" + its 2026-07-18 and 2026-07-20
addenda) asks for group sessions as a first-class, independent offering alongside one-on-one —
this is the "big one" flagged in the project backlog as needing its own brainstorm/spec cycle
rather than being folded into an existing task.

## Scope (V1)

Creating sessions, browsing/joining sessions, viewing the participant roster, group
communication, and post-session ratings. Explicitly deferred to a future release (per the
project owner's own V1 addendum): recurring sessions, waitlists, attendance tracking,
minimum-participant requirements, cancellations, and rescheduling. Also explicitly out of
scope for V1, confirmed during brainstorming:

- **No in-app payment tracking.** `price_per_student` is informational/display only —
  payment happens outside the app (cash, direct mobile money), exactly as one-on-one sessions
  work before a student and tutor agree a rate informally. No `payment_ack` equivalent.
- **No cancel or leave action anywhere.** A student who joins is committed; a tutor cannot
  cancel an announced session. This is a known, accepted V1 gap — not an oversight.
- **No editing an existing session** after creation.
- **No admin moderation actions** — a read-only admin list only (see Admin section).
- **No conflict checking** against a student's other bookings/sessions.

## Data model

Three schema changes, one new raw SQL migration (next number after `0012`):

### `group_session` (new table)

```
id                    BigInt   PK
tutor_id              BigInt   FK -> app_user(id)
course_id             BigInt   FK -> course(id)
title                 String
description           String?  nullable
mode                  group_session_mode enum (online | in_person)
meetup_location_id    BigInt?  FK -> meetup_location(id), required iff mode = in_person
scheduled_start_at    Timestamptz
duration_minutes      Int
price_per_student     Decimal(10,2)
max_seats             Int
created_at            Timestamptz  default now()
```

No `status` column. Status is **computed at read time**, the same "derive, don't store"
pattern this session already used for tutor experience tiers — a background job flipping a
stored status column would drift out of sync with wall-clock time:

- `now() < scheduled_start_at` → `upcoming` (and further qualified as `full` when
  `participant_count >= max_seats` — `full` is a qualifier on `upcoming`, not a separate
  timeline state: a full session that has already started shows `in_progress`, not `full`).
- `scheduled_start_at <= now() < scheduled_start_at + duration_minutes` → `in_progress`.
- `now() >= scheduled_start_at + duration_minutes` → `completed`.

### `group_session_participant` (new table)

```
group_session_id  BigInt  FK -> group_session(id)
student_id        BigInt  FK -> app_user(id)
joined_at         Timestamptz  default now()

PRIMARY KEY (group_session_id, student_id)
```

Joining is one atomic transaction: lock the `group_session` row (`SELECT ... FOR UPDATE`),
count current participants, insert only if the count is still below `max_seats`. This is the
standard guard against two students racing for the last seat — without it, a `COUNT` check
done outside a lock is a classic TOCTOU bug.

### `review` (widened, not duplicated)

The project owner wants group-session ratings pooled into the same tutor average shown in
search/detail — the existing average-rating query already just does
`GROUP BY target_id` across the whole `review` table, so widening it means that query needs
**zero changes**.

```
ALTER TABLE review
    ALTER COLUMN session_id DROP NOT NULL,
    ADD COLUMN group_session_id BIGINT NULL REFERENCES group_session(id) ON DELETE CASCADE,
    ADD CONSTRAINT review_exactly_one_session_type
        CHECK ((session_id IS NOT NULL) != (group_session_id IS NOT NULL));

DROP INDEX review_session_id_author_id_key; -- the old plain unique, no longer sufficient alone
CREATE UNIQUE INDEX review_session_author_unique
    ON review(session_id, author_id) WHERE session_id IS NOT NULL;
CREATE UNIQUE INDEX review_group_session_author_unique
    ON review(group_session_id, author_id) WHERE group_session_id IS NOT NULL;
```

Two partial unique indexes (one per session type) replace the single old one — "one review
per author per session" still holds for each type independently. Prisma's introspection of a
partial unique index may not model it identically to a plain `@@unique` in the regenerated
`schema.prisma` (queries-only Prisma just reflects whatever the migration created); the DB
constraint is what actually enforces correctness regardless of how it introspects, per this
project's golden rule.

### `group_message` (new table, not a widened `message`)

```
id                 BigInt  PK
group_session_id   BigInt  FK -> group_session(id)
sender_id          BigInt  FK -> app_user(id)
body               String
created_at         Timestamptz  default now()
```

The existing one-on-one `message` table's access check (`assertParticipant` in
`messages.service.ts`) is a hard two-party comparison (`session.student_id`/`tutor_id`). A
group thread needs a real participant-list lookup (sender is the tutor **or** appears in
`group_session_participant`) — different enough that widening the existing table would mean
rewriting a check the well-tested one-on-one flow depends on, for no shared benefit (nothing
aggregates across message threads the way ratings do, so there's no "one pool" pressure here
the way there was for reviews).

## Eligibility & validation

A tutor may only create a group session for a course in their own `tutor_specialization` list
— the same course-teaching check already enforced elsewhere (e.g. one-on-one booking).
Standard approved/non-banned tutor eligibility applies, matching one-on-one search
eligibility. `meetup_location_id` is required when `mode = in_person`, and must be omitted
(rejected with 400 if provided) when `mode = online` — an online session has no physical
meetup spot, so accepting one silently would be a data-consistency trap.

## Backend API surface (`api/src/group-sessions/`, new module)

- `POST /api/group-sessions` (tutor) — create.
- `GET /api/group-sessions?courseId=&universityId=&page=&pageSize=` (student-facing browse) —
  returns only `upcoming` (including `full`) sessions, not `in_progress`/`completed` — matches
  "browse *upcoming* group sessions" literally.
- `GET /api/group-sessions/:id` — detail, any authenticated user, includes computed status,
  participant count, and (if the requester is a participant) the roster.
- `POST /api/group-sessions/:id/join` (student) — the atomic join described above.
- `GET /api/group-sessions/mine?role=student|tutor&page=` — a participant's own sessions
  (any computed status), for the Sessions tab and the tutor's home screen.
- `GET/POST /api/group-sessions/:id/messages` — participant-gated group thread; reuses the
  existing `SendMessageDto`/`ListMessagesDto` shapes unchanged (they're already
  session-shape-agnostic — just `body` and `after`/`before`/`limit`).
- `POST /api/group-sessions/:id/reviews` — gated on computed status `completed` and
  participant-only; same one-review-per-author-per-session-type rule as today, writes to the
  widened `review` table with `group_session_id` set (`session_id` left null); reuses
  `CreateReviewDto` unchanged.

## Flutter app (`app/`)

**Student (Find tab)**: a toggle at the top of the existing search screen — "Tutors" (today's
course-based search, unchanged) / "Group sessions" (new browse list: course/date/price/seats
remaining, tutor name + rating). Tapping a card opens a detail screen with a single "Join"
button (no configuration sheet — price and time are fixed, unlike one-on-one's negotiable
`BookingSheet`) and, once joined, a chat entry point. Joined sessions surface in the existing
Sessions tab alongside one-on-one bookings.

**Tutor (Home tab)**: `TutorHomeScreen` gets a new "Group sessions" section mirroring its
existing Requests/Active card layout, plus a create action opening a form (course picker
restricted to the tutor's own `tutor_specialization` list, title, description, mode, location
if in-person, date/time, duration, price, max seats). The roster view is read-only — no
remove-participant action, matching the "no cancellation" decision.

**Rating**: reuses the existing review UI/flow, pointed at a completed group session instead
of a one-on-one one.

## Admin (`admin/`)

A new read-only page (`admin/src/pages/GroupSessions.tsx`, following the existing page
pattern in that directory) listing all group sessions — tutor, course, schedule, participant
count. No moderation actions in V1.

## Testing

- Backend e2e: create (course-eligibility rejection for a course the tutor doesn't teach,
  mode/location validation), the computed-status boundary cases (upcoming → full → in_progress
  → completed, and the "full-but-started shows in_progress not full" precedence specifically),
  the atomic join under a full-session race (two near-simultaneous join attempts on the last
  seat — exactly one must succeed), the widened review table (one review per author per group
  session, pooled correctly into the tutor's overall average alongside one-on-one reviews),
  and the group-message participant gate (non-participant rejected, tutor and any enrolled
  student accepted).
- Manual pixel-verification (established project practice): the Find-tab toggle, session
  creation form, join flow, group chat, and roster view, in both light and dark mode.

## Out of scope (restating explicitly, per the brainstorming discussion)

No payment tracking, no cancel/leave action, no session editing, no admin moderation actions
(read-only list only), no conflict checking against other bookings, no recurring sessions, no
waitlists, no attendance tracking, no minimum-participant enforcement, no rescheduling.
