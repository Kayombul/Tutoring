# Notifications (In-App + Push) — Design

Status: approved, not yet built. Written 2026-08-01.

## Problem

Notifications is the last item on the project owner's "missing features" list
(`PeerTute missing features.md`, item 3): "Notifications both internal (a notification tab
in the app for request approvals and denials) and external (pop-ups in the phone with sounds
and vibrations)." Every other item on that list has shipped (see `peertute-status` memory).
Today there is no notification model of any kind — no DB table, no Flutter screen, no push
SDK wired in anywhere. This is fully greenfield.

Scope decided with the project owner: build both halves (in-app tab **and** real push via
FCM), triggered by the broadest reasonable event set — booking/session lifecycle, chat
messages (all three thread types), group-session join/roster, new reviews, and
subscription/verification status changes. Tutor-testimonial social sharing (a related idea
raised during scoping) is explicitly **out of scope** — it is its own separate future feature.

## Scope (V1)

In-app notification list with unread badge, mark-read/mark-all-read, and deep-link navigation
to the relevant screen. Real push delivery via Firebase Cloud Messaging, with device-token
registration/cleanup. Sixteen trigger events (full list under "Backend — trigger wiring"
below).

**A hard external dependency, called out up front:** real push requires a Firebase project —
service-account credentials for the API to send pushes, and `google-services.json` for the
Flutter app to receive them. This is the same category of Cloud Console setup that stalled
Google Sign-In (deferred 2026-07-22 per `peertute-overview` memory). This plan builds the push
path as a **swappable provider** (mirroring the existing `StorageProvider`/`MomoGateway`
pattern) so the entire feature — DB, in-app tab, all sixteen triggers — ships and works
end-to-end on day one with a no-op push backend; real delivery activates the moment
`FIREBASE_SERVICE_ACCOUNT_JSON` is set, with no code change.

Explicitly deferred:
- **No admin surface.** Nothing here needs staff moderation; no "send a broadcast
  announcement" feature (not requested).
- **No notification preferences/mute controls.** Every trigger fires unconditionally for V1.
- **No session reminders for one-on-one bookings.** A one-on-one session has no fixed
  scheduled time to remind about — it starts when both parties show up and start their
  timers (the dual-timer trust mechanism), not on a calendar. Reminders apply only to
  `group_session`, which has a real `scheduled_start_at`.
- **No "request closed" notification to non-chosen tutors** who expressed interest in a
  tutoring request but weren't picked. A real UX nicety, deferred to keep this pass focused.
- **No web push** (browser notifications for the admin console) — the admin console has no
  notification surface today and none is requested.
- **Testimonial social sharing** — separate future feature, not scoped here at all.

## Data model

Two new tables, one column addition, one new raw SQL migration (next number after `0019`).

### `notification` (new table)

```
id          BigInt   PK
user_id     BigInt   FK -> app_user(id) ON DELETE CASCADE
type        Text
title       Text
body        Text
data        Jsonb?   nullable — deep-link payload, e.g. {"bookingId": "123"}
read_at     Timestamptz?  nullable
created_at  Timestamptz   default now()
```

`type` is stored as free `TEXT`, not a Postgres enum. This project's own no-migration-schema
philosophy already treats enum churn as friction (`ALTER TYPE ... ADD VALUE` for every new
kind), and the set of notification types is expected to keep growing as new trigger points get
added later. Validation of known values lives in the application layer (a TypeScript union
type, `NotificationType`) — `notify()` is an internal-only method (never exposed to a client),
so there's no untrusted-input surface that needs a DB-level constraint here.

Indexes: `(user_id, created_at DESC)` for the list query, and a partial index on `user_id`
`WHERE read_at IS NULL` for a fast unread-count lookup (polled from the Flutter shell).

### `device_token` (new table)

```
token         Text     PK
user_id       BigInt   FK -> app_user(id) ON DELETE CASCADE
platform      Text     CHECK IN ('android', 'ios', 'web')
created_at    Timestamptz  default now()
last_seen_at  Timestamptz  default now()
```

A separate table, not a column on `app_user` (unlike `avatar_key`): an FCM token is inherently
multi-device — the same user can be signed in on two phones, and each has its own token that
needs to receive pushes independently. The nearest existing precedent for a one-row-per-device
table in this codebase is `user_refresh_token`. `token` is the primary key (not `id` +
`user_id`) because registering the same token twice (app reinstall, token refresh returning an
unchanged value) should upsert onto the same row rather than accumulate duplicates; it also
means a token that gets reassigned to a different logged-in user on a shared/reset device
correctly moves with it.

### `group_session.reminder_sent_at` (new column)

```
ALTER TABLE group_session ADD COLUMN reminder_sent_at TIMESTAMPTZ NULL;
```

A one-shot guard for the reminder sweep (below) — without it, a cron running every few minutes
would re-notify every participant on every tick until the session starts.

## Backend — core notifications module (`api/src/notifications/`, new module)

`NotificationsService` is the single entry point every other service calls to raise a
notification — mirrors the constructor-injection pattern already used everywhere (e.g.
`EngagementService` threaded into `ReviewsService`):

- `notify(userId, type, title, body, data?)` — persists the in-app row (awaited — this must
  never silently fail to record) and fires push best-effort, fire-and-forget (never awaited by
  the caller, all errors caught and logged). **A push failure — or push simply not being
  configured yet — must never break the calling business transaction**: a booking accept must
  still succeed even if Firebase is down or `FIREBASE_SERVICE_ACCOUNT_JSON` was never set.
- `notifyMany(userIds, ...)` — same, for events with more than one recipient (a group chat
  message going to every other participant). Never includes the actor themself.
- `list(userId, {page, pageSize})`, `unreadCount(userId)`, `markRead(userId, id)` (idempotent —
  an already-read or someone-else's id via the `where` clause just updates zero rows, no
  error), `markAllRead(userId)`.
- `registerDeviceToken(userId, {token, platform})` — upsert on `token`.
- `unregisterDeviceToken(token)` — called on logout.

### Push abstraction (`api/src/notifications/push/`)

```ts
interface PushProvider {
  send(tokens: string[], title: string, body: string, data?: Record<string, string>):
    Promise<{ failedTokens: string[] }>;
}
```

- `NoopPushProvider` — logs `[noop push] would send "..." to N device(s)`. Used until
  `FIREBASE_SERVICE_ACCOUNT_JSON` is configured; lets the entire feature be built, tested, and
  demoed with zero external dependency, the same role `LocalDiskStorage`/`MockMomoGateway` play
  for their respective providers.
- `FcmPushProvider` — wraps `firebase-admin`'s `sendEachForMulticast`, constructed from the
  single env var `FIREBASE_SERVICE_ACCOUNT_JSON` (the full service-account JSON as one string,
  parsed and passed to `admin.credential.cert()` — one env var, no committed secret file,
  consistent with this project's env-driven config elsewhere). Reports which tokens FCM
  rejected as no-longer-registered; `NotificationsService` deletes those rows from
  `device_token` immediately after a send — dead tokens don't accumulate forever.

Provider selection is a factory in `notifications.module.ts`, mirroring the existing
`STORAGE_PROVIDER`/`createStorageProvider()` pattern: `FcmPushProvider` if the env var is set,
`NoopPushProvider` otherwise.

## Backend — trigger wiring

Sixteen events, each an added `notifications.notify(...)` (or `notifyMany`) call at an
existing state-change point — no existing business logic changes shape, `NotificationsService`
is purely additive via DI. `type` values in parens.

| # | Event | Where | Recipient(s) |
|---|---|---|---|
| 1 | Booking requested | `bookings.service.ts` `createBooking` | tutor (`booking_requested`) |
| 2 | Booking accepted | `bookings.service.ts` `accept` | student (`booking_accepted`) |
| 3 | Booking declined | `bookings.service.ts` `decline` | student (`booking_declined`) |
| 4 | Booking cancelled | `bookings.service.ts` `cancel` | the *other* party (`booking_cancelled`) |
| 5 | Request timed out | `session-maintenance.service.ts` `expireRequests` | student, per expired row (`booking_timeout`) |
| 6 | 1:1 chat message | `messages.service.ts` `sendMessage` | the other participant (`message_received`) |
| 7 | Group session joined | `group-sessions.service.ts` `joinGroupSession` | the tutor (`group_session_joined`) |
| 8 | Group chat message | `group-sessions.service.ts` `sendGroupMessage` | every other participant + tutor except sender (`group_message_received`) |
| 9 | Group session reminder | new `group-session-reminder.service.ts` cron | every participant + tutor (`group_session_reminder`) |
| 10 | Tutoring-request interest | `tutoring-requests.service.ts` `expressInterest` | the requesting student only (`request_interest`) |
| 11 | Request-thread message | `tutoring-requests.service.ts` `sendRequestMessage` | the other party on that thread (`request_message_received`) |
| 12 | Review received | `reviews.service.ts` `createReview` | the review's target (`review_received`) |
| 13 | Subscription entered grace | `subscription-maintenance.service.ts` `processRenewals` | the tutor (`subscription_grace`) |
| 14 | Subscription lapsed | `subscription-maintenance.service.ts` `processGraceLapses` | the tutor (`subscription_lapsed`) |
| 15 | Verification approved | `admin-verification.service.ts` `approve` | the tutor (`verification_approved`) |
| 16 | Verification rejected | `admin-verification.service.ts` `reject` | the tutor (`verification_rejected`) |

**Privacy note (row 10):** this project has already shipped one identity-leak bug in this
exact area — budget-requests' `matching()` originally let competing tutors see each other's
identities (fixed in `4a5b461`, see `peertute-workflow` memory's retro). The interest
notification goes **only** to the requesting student, and its body must never name or count
other interested tutors — it is purely "a tutor is interested in your request," about the one
tutor who just acted.

**Idempotency note (row 9):** the reminder sweep only fires once per session
(`reminder_sent_at IS NULL` guard, set immediately after sending) — never re-notify on every
cron tick.

## Backend API surface (all under `/api/me/`, `NotificationsController`, `@Controller('me')`)

- `GET /api/me/notifications?page=&pageSize=` → `{ items, page, pageSize, total, unreadCount }`
- `GET /api/me/notifications/unread-count` → `{ count }` — lightweight, polled for the badge.
- `POST /api/me/notifications/:id/read` → mark one read.
- `POST /api/me/notifications/read-all` → mark all read.
- `POST /api/me/device-tokens` `{ token, platform }` → register/upsert.
- `DELETE /api/me/device-tokens/:token` → unregister (called on logout).

## Flutter app (`app/`)

**Entry point:** a bell icon with an unread-count badge in `AppShell`'s existing `AppBar`
`actions` row (alongside the role-switch widget) — not a fifth bottom-nav tab, keeping the tab
bar at its current four items. Tapping it pushes a new `NotificationsScreen` (list, pull to
refresh, tap-to-mark-read, tap navigates to the relevant screen using the notification's
`data` payload — e.g. `bookingId` → session detail, `groupSessionId` → group session detail,
`requestId`/`interestId` → request chat).

**Badge refresh:** no existing screen polls at the `AppShell` level today (list screens use
pull-to-refresh only; only open chat screens poll, on a 4s `Timer.periodic`). A lightweight new
30s foreground poll of `GET /api/me/notifications/unread-count` is added at the shell level —
called out explicitly as a new pattern, since push notifications alone can't update an
in-foreground badge (FCM foreground messages don't auto-update app UI state) and push won't be
live until Firebase is configured anyway. Also refresh on `didChangeAppLifecycleState` →
resumed.

**Push (FCM):** `firebase_core` + `firebase_messaging` + `flutter_local_notifications` added to
`pubspec.yaml`. On login, request notification permission, fetch the FCM token, `POST` it to
`/api/me/device-tokens`; re-register on `FirebaseMessaging.instance.onTokenRefresh`. On logout,
`DELETE` the current token. Foreground messages (`FirebaseMessaging.onMessage`) are shown as a
local notification via `flutter_local_notifications` (Android suppresses the system banner for
foreground FCM messages by default) and also bump the in-memory badge count immediately;
background/terminated-tap (`onMessageOpenedApp` / `getInitialMessage`) deep-links using the
payload `data` the same way a tapped in-app list row does.

**Requires the owner to supply, before push actually delivers anything:** a Firebase project,
`google-services.json` dropped into `app/android/app/`, and `FIREBASE_SERVICE_ACCOUNT_JSON` set
in the API's environment. Everything else in this feature works without any of that.

## Testing

- Backend e2e: `NotificationsService` core (create/list/unread-count/mark-read/mark-all-read,
  device-token register/upsert/unregister) against the `NoopPushProvider` (no live Firebase
  credentials in CI/dev — this is exactly what the provider abstraction is for). Each of the
  sixteen trigger wiring points gets one assertion that the expected row appears in
  `GET /api/me/notifications` for the expected recipient (and, for row 10, that a *different*
  interested tutor's identity never appears in the notified student's notification body).
- Manual pixel-verification (established project practice, light + dark mode): bell icon +
  badge, notification list, mark-read/mark-all-read, deep-link navigation from a few different
  notification types.
- Push delivery itself (the `FcmPushProvider` path) is **not** covered by automated tests — it
  requires real Firebase credentials this project doesn't have yet. Once the owner supplies
  them, a manual device test (trigger one event, confirm a real phone banner/sound/vibration
  arrives) is the verification step.

## Out of scope (restating explicitly)

No admin surface, no notification preferences/muting, no one-on-one session reminders (no
fixed schedule exists to remind about), no "request closed" notice to non-chosen tutors, no web
push for the admin console, no testimonial social-sharing (separate future feature).
