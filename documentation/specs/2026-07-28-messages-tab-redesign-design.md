# Messages tab redesign — Design

Status: approved, not yet built. Written 2026-07-28.

## Problem

The "Messages" tab is currently just `SessionsScreen(chatMode: true)` — the same widget
used for the Sessions tab, reused with a flag that swaps the tap target from
`SessionDetailScreen` to `SessionChatScreen`. Three real gaps result:

1. It only lists one-on-one booking sessions. Group-session chats and tutoring-request
   (budget request) chats are invisible here — they're only reachable from inside their
   own detail screens, so two of the app's three chat types have no "inbox" at all.
2. It's one row per **session**, not per **person**. A student who's booked the same
   tutor five separate times gets five separate rows, all with the same name — there's
   no way to see "my conversation with this tutor" as a single thing, which is the
   concrete complaint ("can't find previous friends/customers").
3. No emoji affordance in any of the three chat composers (session chat, group-session
   discussion, request chat) — only whatever the device's own keyboard offers.

## Approach

### Tabs, not one merged list

Product direction: categorize rather than interleave. A `TabBar` — **All / Direct /
Groups / Requests** — sits at the top of the Messages tab. All four tabs read from the
same three underlying data sources; "All" merges them, the other three filter to one
type each.

### Direct tab — group sessions by counterparty

No backend change. `PeerApi.sessions(role: activeRole)` already returns every one-on-one
`Session`, each carrying `student`/`tutor` (`Ref`s with id+name). Group the returned list
client-side by **counterparty id** (whichever of `student`/`tutor` isn't me): one row per
counterparty, showing the most-recently-created session's course + status + relative
time, with a small "+N earlier" marker when more than one session exists with that
person. Tapping a row opens `SessionChatScreen` for that most-recent session's id —
chat itself stays session-scoped exactly as it is today; this only changes what the list
looks like above it.

### Groups tab — no backend change

List `PeerApi.myGroupSessions(role: activeRole)` (already exists, already returns every
group session the user is a participant or tutor on). One row per group session
(title, course, computed status, scheduled time). Tapping opens the existing
`GroupSessionDetailScreen`, whose Discussion section already is the chat.

### Requests tab — one small backend addition

Student side needs no change: `PeerApi.myTutoringRequests()` already returns each
request with its full `interestedTutors` list (`{interestId, tutor}` pairs) — flatten
that into one row per (request, interested tutor) pair.

**Tutor side is currently a real gap, not just a missing UI list.** The only
tutor-facing endpoint today, `GET /tutoring-requests/matching`, deliberately (a) only
returns **open** requests (`closed_at IS NULL`) and (b) never exposes `interestId` even
for the tutor's own already-expressed interest — see the comment in
`tutoring-requests.service.ts::matching()` explaining that's to avoid leaking *other*
tutors' identities on the same request. That means a tutor has no way to list or reopen
a conversation once the request they were talking about closes, or in general without
re-deriving it from the matching feed. This needs a new endpoint:

- `GET /api/tutoring-requests/my-interests` — the tutor's own `request_interest` rows
  (any request state, open or closed), each with `{ interestId, request: {id, course,
  budgetZmw, isOpen}, student: {id, name}, createdAt }`.

### All tab

Client-side merge of the three lists above (Direct grouped-by-counterparty rows, Groups
rows, Requests rows), each tagged with a small leading type icon, sorted descending by
whatever recency signal that row already carries (latest session `createdAt` /
group session `scheduledStartAt` / request-interest `createdAt`). This is a proxy for
recency, not a true last-message timestamp — see Out of scope.

### Emoji picker

A small custom widget, not a new pub dependency: a curated grid of ~60 common emoji in a
popup anchored above the composer, opened by an icon button next to the text field.
Reused across all three composers (`SessionChatScreen`, the group-session discussion
composer inside `GroupSessionDetailScreen`, `RequestChatScreen`) via one shared widget in
`shared/widgets.dart` so all three chat types get it at once. Tapping an emoji inserts it
at the text field's current cursor position (not just appended) and keeps focus in the
field.

## Flutter app (`app/`)

- New file `app/lib/features/messages/messages_screen.dart` — the tabbed `MessagesScreen`
  replacing `SessionsScreen(chatMode: true)` in `app_shell.dart`. The Sessions tab keeps
  using `SessionsScreen(chatMode: false)` unchanged — `chatMode` on `SessionsScreen`
  becomes dead after this (only ever called with `false`); leaving the flag in place is
  fine since removing it is a bigger diff than this feature needs, but new code should
  not add another `chatMode: true` call site.
- `PeerApi`/`models.dart`: add `myRequestInterests()` + a `MyRequestInterest` model
  matching the new endpoint's shape.
- Shared `EmojiPickerButton` widget in `shared/widgets.dart`, taking the `TextEditingController`
  it should insert into.

## Backend (`api/`)

- `TutoringRequestsService.myInterests(tutorId, dto)`: query `request_interest` where
  `tutor_id = me`, join `tutoring_request` (course, budget, `closed_at`) and the
  student's `app_user` (id, name), ordered by `request_interest.created_at DESC`,
  paginated the same way `listMine`/`matching` already are.
- `TutoringRequestsController`: `GET /tutoring-requests/my-interests` → calls the above.
  Route name deliberately avoids colliding with the existing `interests/:interestId/...`
  paths (different first segment).
- New DTO reusing the existing page/pageSize shape (`ListMyTutoringRequestsDto` as-is, or
  a thin copy if that DTO's name reads oddly reused here — implementer's call, no
  behavioral difference).

## Out of scope

- True last-message preview text/timestamp on any row — would need touching every
  message table (`message`, `group_message`, `request_message`) to expose a
  last-message summary and is a much larger change than this redesign; rows show
  request/session/group metadata instead, which is what's already available.
- Cross-session merged chat history — tapping a grouped Direct row still opens exactly
  one session's thread (the most recent), not a concatenation of all past sessions with
  that person. Concatenating real message history across separate `booking_session` rows
  is a data-model question of its own, not a listing/UI one.
- Colored per-user names in group chat — separate item on the backlog, not touched here.
- Read/unread state, push notifications, or badges — none exist anywhere in the app
  today; not introduced here either.
- Full third-party emoji-picker package (search, skin-tone variants, recently-used) — a
  small curated grid covers the ask without a new dependency; revisit if it's not enough.

## Testing

- Backend e2e: a tutor's `my-interests` includes an interest on a request that has since
  been **closed** (the gap this endpoint exists to fix) and does **not** include another
  tutor's interest on the same request (same privacy boundary `matching()` already
  enforces).
- Manual pixel-verification (per this project's established practice): all four tabs
  populate correctly for both a student and a tutor account with at least one of each
  conversation type; the Direct tab correctly groups multiple sessions with the same
  counterparty into one row; emoji picker inserts at cursor position in all three
  composers; light and dark mode.
