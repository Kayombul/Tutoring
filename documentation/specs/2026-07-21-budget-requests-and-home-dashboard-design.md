# Student Budget Requests + Home Dashboard — Design

Status: approved, not yet built. Written 2026-07-21.

## Problem

The strategy doc (`PeerTute – Business Features & Product strategy considerations.txt`) proposes
two features that turn out to be one build: "Student Budget Requests" (§3, a reverse-marketplace
flow — a student posts a budget, tutors respond) and the "Student & Tutor Home Dashboard"
(2026-07-21 addendum — replace the empty space below the search filters with a role-specific
activity hub). The dashboard's tutor-side "student tutoring requests that match their courses,
allowing tutors to express interest" is the same underlying entity the budget-requests section
describes — they are scoped together here rather than as two separate features, per the
addendum's own note. This is the last item in that strategy doc's backlog; its stated
dependency (Group Tutoring Sessions V1, for the "upcoming group sessions" dashboard cards) has
now shipped as Feature 9.

## Scope (V1)

Creating budget requests, tutors browsing/expressing interest, a private per-tutor negotiation
chat, closing a request, and the two role-specific dashboards that surface all of this alongside
other existing data (group sessions, tutor ratings, course popularity, reviews). Explicitly out
of scope for V1, confirmed during brainstorming:

- **No counter-offer/rate-negotiation UI.** Expressing interest opens a chat thread; all
  negotiation (rate, time, mode) happens there, off the record — exactly how one-on-one booking
  negotiation already works before a session is confirmed.
- **No automatic conversion of an interest into a real booking.** The student books normally
  through the existing search/detail/booking flow once they've picked a tutor via chat. A
  budget request is a discovery/lead-gen mechanism, not a booking itself.
- **No deadline-based auto-expiry.** A request's deadline is informational only (shown to
  tutors, e.g. "needed before Friday") — same "market/display-only" pattern as group-session
  pricing. A request only stops being visible to tutors when the student manually closes it.
- **No request editing after creation, no admin moderation surface.** A read-only admin list
  could be added later if wanted, but isn't required for V1 (same reasoning as Group Sessions
  V1's admin scope).
- **No new notification system.** Push/in-app notifications for new interest or new messages
  are out of scope — this depends on the notifications feature already flagged elsewhere in the
  backlog as separately unbuilt. Requests and messages are pull-only (checked via the dashboard),
  same as today's one-on-one messaging.
- **No admin-curated testimonials.** The dashboard's testimonials card auto-surfaces real
  5-star reviews with comments rather than introducing a new admin curation capability.

## Data model

Three new tables, one new raw SQL migration (next number after `0013`):

### `tutoring_request` (new table)

```
id            BigInt   PK
student_id    BigInt   FK -> app_user(id)
course_id     BigInt   FK -> course(id)
description   String   required
budget_zmw    Numeric(10,2)  required, informational/display only (no in-app payment tracking,
                             same as group-session pricing)
deadline      Date?    nullable, informational only — no automatic hiding when it passes
closed_at     Timestamptz?  nullable; null = open, set = manually closed by the student
created_at    Timestamptz   default now()
```

### `request_interest` (new table)

```
id            BigInt  PK
request_id    BigInt  FK -> tutoring_request(id)
tutor_id      BigInt  FK -> app_user(id)
created_at    Timestamptz  default now()

UNIQUE (request_id, tutor_id) — a tutor can express interest at most once per request
```

This row is also the thread key for the next table — one `request_interest` row = one private
chat between the student and that specific tutor.

### `request_message` (new table, not a widened `message`)

```
id                     BigInt  PK
request_interest_id    BigInt  FK -> request_interest(id)
sender_id              BigInt  FK -> app_user(id)
body                   String  required
created_at             Timestamptz  default now()
```

Scoping by `request_interest_id` (not `request_id`) keeps each interested tutor's conversation
with the student private from every other interested tutor on the same request — a request can
attract many tutors, each gets their own thread, never visible to the others. The existing
one-on-one `message` table is hard-tied to a `booking_session` and its full accept/decline/timer
state machine (none of which applies before a booking exists), and the existing `group_message`
table is scoped to a whole session's participant roster (not applicable here either) — so this
is a genuinely new, minimal table, following the same "don't force an ill-fitting widen" call
made for `group_message` in the previous feature.

## Eligibility & validation

A tutor's "matching requests" feed shows only OPEN requests (`closed_at IS NULL`) where
`course_id` is in the tutor's own `tutor_specialization` list AND the request's student shares
the tutor's university — the same course-teaching + same-university-eligibility pattern already
enforced for one-on-one search and group-session creation (standard approved/non-banned/
subscribed tutor gate applies throughout). A request the tutor has already expressed interest
in still appears in their feed (not filtered out), but reflects "already interested" state so
the tutor can jump back into the existing thread rather than losing track of it.

## Backend API surface (`api/src/tutoring-requests/`, new module)

- `POST /api/tutoring-requests` (student) — create: `courseId`, `description`, `budgetZmw`,
  optional `deadline`.
- `GET /api/tutoring-requests/mine` (student) — the student's own requests (open and closed),
  each including its list of interested tutors (name, average rating, experience tier — the
  same tutor-summary shape already used in search results).
- `PATCH /api/tutoring-requests/:id/close` (student, owner-only) — sets `closed_at`; 404/403 if
  not found or not the owner.
- `GET /api/tutoring-requests/matching` (tutor) — open requests matching course + university +
  tutor eligibility, each flagged with whether the tutor has already expressed interest.
- `POST /api/tutoring-requests/:id/interest` (tutor) — express interest: creates the
  `request_interest` row; 409 if already expressed (same double-submission pattern as
  group-session join); gated on the same matching eligibility as the browse endpoint.
- `GET/POST /api/tutoring-requests/interests/:interestId/messages` — the private thread;
  gated on the sender being either the request's student or that specific interest's tutor (a
  *different* interested tutor on the same request must be rejected) — mirrors
  `assertGroupMessageParticipant`'s two-sided check from Group Sessions V1. Reuses the existing
  `SendMessageDto`/`ListMessagesDto` shapes unchanged (already session-shape-agnostic).

No admin surface in V1, per the explicit scope above.

## Flutter app (`app/`)

**Student (Find tab)**: replaces the "Pick a course" `EmptyView` currently shown in
`search_screen.dart`'s `_resultsArea()` before a course is selected (only on the Tutors side of
the existing Tutors/Group-sessions toggle — the Group Sessions toggle's own empty/results states
are untouched) with a scrollable dashboard of card sections:

- **My requests** — the student's own open requests with interested-tutor counts, plus a
  floating-action-button entry point into a create-request form (course picker, description,
  budget, optional deadline).
- **Upcoming group sessions** — a capped handful of upcoming sessions at the student's
  university (reusing the existing group-session browse endpoint, no course filter).
- **Recommended tutors** — top-rated tutors at the student's own university (ranked by average
  rating/review count).
- **Trending courses** — top courses by completed-session count over a recent window (e.g. last
  30 days, one-on-one + group sessions combined); tapping one jumps into the existing
  course-based tutor search.
- **Testimonials** — a handful of genuine top-rated (5-star, non-empty comment) reviews,
  platform-wide.

Tapping into "My requests" opens a request detail screen listing every interested tutor, each
opening its own private chat thread (a new screen reusing the existing chat-bubble UI pattern
from `session_chat_screen.dart`, adapted to the interest-scoped message endpoints), plus a
"Close request" action.

**Tutor (Home tab)**: `TutorHomeScreen` gains a new "Matching requests" section (alongside the
existing Requests/Active/Group-sessions sections from prior features), each row showing an
"Express interest" action that either creates the interest then opens the chat, or — if already
expressed — opens the existing thread directly.

## Testing

- Backend e2e: request creation (course/budget/deadline validation), the matching-eligibility
  filter (course + university + tutor-approval/subscription gate, mirroring group-session
  creation's own eligibility tests), duplicate-interest rejection (409), the two-sided message
  participant gate (the request's student and the specific interested tutor accepted; a
  *different* interested tutor on the same request rejected), manual close removing the request
  from tutors' matching feed while keeping it visible in the student's own "mine" list (open and
  closed).
- Manual pixel-verification (established project practice): the student dashboard's five card
  sections with real data, the create-request flow, the tutor's "Matching requests" section +
  express-interest + chat, the close-request flow, both light and dark mode.

## Out of scope (restating explicitly, per the brainstorming discussion)

No counter-offer/negotiation UI, no automatic booking conversion, no deadline-based auto-expiry,
no request editing, no admin moderation surface (or admin surface at all in V1), no new
notification system, no admin-curated testimonials.
