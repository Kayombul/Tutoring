# PeerTute — URGENT BUG FIXES (P0 queue)

**Status: OPEN — work these before any new feature work.**

Raised by the project owner from hands-on testing on **2026-08-06**. Everything in this file is
treated as urgent and blocking for the closed pilot unless explicitly re-prioritized by the
owner. Items are numbered as reported; do not renumber (they're referenced by number in
conversation). Mark an item `**FIXED**` with the commit/feature reference when it lands rather
than deleting it.

Some items below are defects, others are missing safeguards the owner considers equally
blocking. Item 14 is neither — it is a feature the owner promoted into this queue on
2026-08-06. All of them stay in this file until closed.

Notes marked _Grounding_ are what a quick pass over the codebase confirmed on 2026-08-06 — they
are starting points, not a completed investigation. Notes marked _Needs owner decision_ must be
asked, not guessed.

---

## 1. Screen overflow problem

**PARTIALLY ADDRESSED** — branch `claude/urgent-p0-fixes`. See the note at the end of
this item: the reported overflow appears to predate commit `75d133b`.

Layout overflows on screen. Needs a pass over the affected screens at the real pilot device
sizes.

_Repro supplied by the owner 2026-08-06_ (`Screen pixel warning.jpeg`): the **Find/search
screen**, filter panel expanded, keyboard open — `BOTTOM OVERFLOWED BY 87 PIXELS`.

_Finding:_ the guard for exactly this case (`ConstrainedBox` + `SingleChildScrollView`
around the picker card) landed in **`75d133b`, which is the current HEAD of `main`**, and
that structure cannot produce a bottom overflow — the picker is bounded and scrolls, and
the `Expanded` below it absorbs zero. So the screenshot is almost certainly from a build
predating that commit. **Re-test on a build from this branch before treating item 1 as
open.**

_Fixed anyway, because it was a real defect of the same shape:_ bounding the picker at the
*full* viewport height stopped the overflow but replaced it with a quieter failure — the
picker could take everything, the results area resolved to zero height, and the user got a
search screen with no results and no explanation. The cap is now a fraction of the viewport
when the filter panel is open. Also added bottom padding to both result lists so the last
card is not permanently underneath the floating "post a request" button.

---

## 2. No alert/warning for an unverified tutor

**FIXED** — branch `claude/urgent-p0-fixes`. `VerificationNotice` + `ensureVerified()` in
`app/lib/shared/widgets.dart`, wired into Tutor Home.

An unverified tutor gets no warning when they try to post sessions or search for students. They
should be told clearly that verification is required/pending instead of hitting a silent or
confusing failure.

_Grounding:_ no `verificationStatus` / `isVerified` usage found anywhere under `app/lib` — the
Flutter client appears not to surface verification state at all, so this is likely "never
built" rather than "broken".

---

## 3. Password recovery

**FIXED — delivery live 2026-08-18.** Sending domain `peertute.app` is verified with Resend (EU region, DKIM+SPF+MX on Cloudflare), `RESEND_FROM_EMAIL` is `PeerTute <noreply@peertute.app>`, and a real reset email to a Gmail address came back `delivered`. `PASSWORD_RESET_URL` points at `https://peertute.app/reset-password`, which needs the web page deployed before the link in that email resolves.

_Previously:_ **FIXED (pending email delivery)** — branch `claude/urgent-p0-fixes`. Full flow built:
`db/migrations/0022_password_reset.sql`, `api/src/auth/password-reset.service.ts`,
`/auth/forgot-password` + `/auth/reset-password`, and the `/forgot-password` and
`/reset-password` screens. Real delivery still needs a verified sending domain — see
Cross-cutting dependencies. Until then `LogMailer` prints the link to the API console.

Users will forget passwords easily and there is no way to recover an account.

_Grounding:_ no forgot-password / reset-password / reset-token code exists anywhere in the repo
(API, app, or admin). This is a from-scratch build: reset request, delivery channel, expiring
token, reset screen.

_Provider decided 2026-08-06: **Resend** (see Cross-cutting dependencies for the reasoning and
the verified-sending-domain prerequisite)._ Password reset goes over email. Whether item 4
additionally needs SMS is still open.

---

## 4. No input validation or authenticity checks on account creation

**INPUT GUARDS FIXED** — branch `claude/urgent-p0-fixes`,
`api/src/common/account-fields.ts` + `app/lib/shared/validators.dart`. The
authenticity-verification half (email/phone confirmation) is still open.

Users can type anything during signup. There is no guard on what goes into the fields, and no
way for an admin to verify that an email address or phone number is genuine.

Two separate pieces of work:

- **Input guards** — validation/format rules on the signup fields.
- **Authenticity verification** — email and/or phone confirmation (verification link or OTP), so
  admins can trust the contact details on an account.

_Related:_ shares the delivery-channel decision with item 3 — worth designing the two together.

---

## 5. Tutor can't edit course information

**FIXED** — branch `claude/urgent-p0-fixes`. `app/lib/features/tutor/edit_teaching_screen.dart`,
reached from Profile > Courses & rates. The API endpoint already existed and had no caller.

A tutor has no way to edit their course information after it's set. Courses/course codes are set
at tutor signup (per `PeerTute missing features.md` item 5) and are then effectively frozen.

---

## 6. Remove screenshotting and video recording

**FIXED — reading (a), per owner decision 2026-08-06.** `FLAG_SECURE` set in
`app/android/app/src/main/kotlin/com/peertute/peertute/MainActivity.kt`. Android only;
there is no web equivalent. Reading (b) was not chosen, so the roadmap is unchanged.

_Grounding:_ no screenshot or screen-recording code exists in the app — the only matches in the
repo are documentation. So this is not removing shipped code.

_Needs owner decision — two readings, and they lead to completely different work:_

- **(a) Block them:** prevent users from screenshotting or screen-recording inside the app
  (Android `FLAG_SECURE`), as a privacy protection for chats and sessions.
- **(b) Drop them from the roadmap:** remove "video/screen-share/whiteboard" and "session
  recording" from the future-features backlog (they're listed in the strategy doc §14 and
  referenced in `PROJECT_STATUS_2026-07-18.md`).

Ask before building either.

---

## 7. Attachment viewing and downloading is broken

**FIXED** — branch `claude/urgent-p0-fixes`. Root cause was three separate gaps, see below.

- PNG and JPEG attachments can only be **viewed**, not downloaded.
- PDF, DOCX and PPT attachments can be **neither viewed nor downloaded**.

Both the viewer and the download path need fixing, for images and documents alike.

_Root cause — three independent gaps, which is why it presented as two different symptoms:_

1. **There was no download path at all, for any type.** `AttachmentBubble` only ever
   rendered bytes into a dialog; nothing in the app could write a file to the device. That
   is the whole of the "images can only be viewed" symptom.
2. **The preview handled only `image/*` and `text/plain`.** Everything else hit a dead-end
   dialog reading "Preview isn't available for this file type yet" — the PDF/DOCX symptom.
3. **PowerPoint was rejected at upload.** `application/vnd.ms-powerpoint` and its `pptx`
   equivalent were absent from `MessageAttachmentsService.MIME_TO_EXT`, so a `.ppt` never
   reached storage in the first place. It was not that PPT could not be *viewed*; it could
   not be *sent*.

_Fix:_ PPT/PPTX added server-side and to the client picker allowlist; the download endpoints
now send `Content-Disposition` with the original filename; and the app stops trying to be a
document viewer — **Open** hands the file to whatever app the phone already uses for that
type (`open_filex`), **Save** goes through the system share sheet (`share_plus`), which is
what "download" means on Android without a broad storage permission. Images and text keep
their in-app preview, now with a Save button beside it.

_Related:_ attachments are also the centerpiece of the proposed Student+ tier in
`PROJECT_STATUS_2026-07-18.md` — that tier is meaningless until this works.

---

## 8. Session timer must not start without both parties agreeing

**FIXED.** The mutual-start rule itself already existed — the session has only ever gone
`in_progress` once both parties start. What was missing was that the other party was never
*told*: one person tapped Start and then watched a timer that was not running, with nothing
explaining it was waiting on the person opposite them. The client also rendered a lone start
as "Running", which actively contradicted the rule.

Now: a `session_start_awaiting` notification fires on the first start, the timer row reads
"Ready · waiting for <name>" rather than "Running", and the phase copy says the timer will not
run until both start.

Starting the timer must be a two-sided handshake:

- Neither party's timer runs until **both** have agreed to start.
- When one party starts without the other's knowledge, alert the unaware party that the other
  party is awaiting their confirmation to begin.

---

## 9. Session timer stop, pause, alerting, and auto-end

**FIXED.** All parts. Notes on two decisions that were not spelled out in the report:

- **"Paused" is derived, not stored.** From the moment the first party stops, the session's
  elapsed time is pinned to that instant, so the other party's clock stops accruing. That is
  what the first stop timestamp already means; adding a `paused` column would have been a
  second source of truth for the same fact. The clock on screen visibly freezes and turns
  amber, so the pause is something the user sees rather than only reads.
- **The absent party's end time is set to the first party's, not to the auto-end instant.**
  The session genuinely stopped when the first person stopped; billing the extra half hour of
  nobody being there would charge for the counterparty's inattention. Equal ends also mean the
  logged durations agree, so this resolves as `stop_agreed` rather than landing in the disputed
  path — nothing is in dispute, one person simply walked away from their phone.

"Neither party can begin a new session without ending the previous one" is enforced at
**timer start**, not at booking: booking ahead is legitimate, and it is a *running* timer that
makes a duration ambiguous. A session you have already stopped and are waiting on does not
block you — otherwise an inattentive counterparty could strand you.

The 3-second vibration lives on a dedicated Android notification channel. Channel settings are
frozen at creation, so the channel id is versioned (`peertute_session_urgent_v1`) — changing
the pattern later requires bumping the id or existing installs silently keep the old one.

When either the tutor or the student stops the timer:

- The other party's timer must be **paused** immediately.
- A notification pops up alerting the unaware party, with a **3-second vibration** and a
  notification sound.
- Neither party can begin a new session without ending the previous one.

If the unaware party does not confirm within **30 minutes**:

- Automatically stop the timer and end the session.
- Notify **both** parties that the session has ended.
- Show the **rating screen** (which also carries the **report** button — see item 10) to the
  party who stopped the timer.
- The other party gets a notification prompting them to rate the previous tutor.
- **Rating is not mandatory.**

_Related — no presence signal exists (items 8 and 9 both assume one):_ PeerTute cannot currently
tell whether the other party is online. There is no `last_active_at`, no presence table, and no
read receipts on chat messages — the only `last_seen_at` in the schema
(`api/prisma/schema.prisma:639`) is on the push-token table and is stamped when a **device**
registers its token (`api/src/notifications/notifications.service.ts:115`), which does not move
when a user opens the app or reads a message. `notification.read_at`
(`db/migrations/0020_notifications.sql:21`) covers notifications only, not messages.

This matters here because "alert the unaware party" and the 30-minute auto-end both quietly
assume the other person is reachable. Push notifications partly cover it — the alert fires
either way — so the 30-minute window is currently doing presence's job, bluntly. Presence would
let the UI explain *why* nothing is happening ("waiting on Sarah, last active 20 minutes ago")
instead of leaving someone watching a stalled timer.

The obstacle is structural: chat is still **polling, not WebSocket** (all three thread types
poll on a timer — see `PROJECT_STATUS_2026-07-18.md`). Real presence normally rides a persistent
connection, where connect/disconnect is the signal. Without one, the approximation is to stamp a
`last_active_at` on each poll or app-foreground and treat "within ~60s" as online — workable,
but it's a heartbeat on every poll cycle, and it goes stale silently when someone loses signal.

_Recommendation:_ treat presence as part of the WebSocket question rather than a standalone P0.
Both want the same connection, and building presence on top of polling first means paying for it
twice.

---

## 10. Report button must deliver full detail to the admin console

**FIXED.** The backend existed; there was no report UI in the app at all, and the admin list
showed only names plus free text.

Two decisions worth recording:

- **Violation categories are TEXT, not new `report_type` enum values.** Same reasoning as
  `0020_notifications.sql`: a moderation vocabulary changes as staff learn what actually gets
  reported, and every enum change is a migration. `report_type` is untouched and still drives
  strike weighting; the category is the finer-grained label, and the server *derives* the
  weighting bucket from it — a client cannot file "harassment" at a no-show's 0.5 weight. The
  list is served from the API so it can change without shipping a build.
- **Session detail is snapshotted onto the report, not joined at read time.** A report is
  evidence, and the rows it points at are mutable: a meetup spot gets renamed, a rate
  renegotiated, a name changed, an account deleted. Staff reviewing a complaint weeks later
  need what was true then. The reporter is never asked to retype facts the system holds.

The reported party is not notified. They may later get a strike notice (item 11), which names
no reporter, session or reason.

A report must reach the admin console carrying **who reported, why, and whom they are
reporting**.

Report UI:

- **Suggested violations as tappable tabs**, positioned **directly above the input field only**.
- A free-text input for the complaint message.
- A **Submit** button.

The report payload must include the full session context:

- Who they had the session with
- Where they met
- How much was agreed
- The reporter's username and email
- The reported party's username and email
- The reporter's complaint message

**The reported party must not be made aware of the report.**

_Grounding:_ a reports backend already exists (`api/src/reports/reports.service.ts`,
`api/test/reports.e2e-spec.ts`) with a `reason` field, weighted strikes, a `strike_record`
table, and a `BAN_THRESHOLD` auto-ban. The gaps are likely the violation-category tabs, the
denormalized session detail on the report payload, and the admin-console presentation — confirm
against the existing module before designing new schema.

---

## 11. Strike notification to the reported party

**FIXED** — branch `claude/urgent-p0-fixes`. `ReportsService.notifyStruckUser`, new
`strike_issued` / `account_banned` notification types.

When a strike is given, the reported party receives an automatic message stating that they
violated PeerTute's guidelines and were struck, and indicating **how many strikes remain before
a ban**.

_Grounding:_ strike weighting and the ban threshold already exist in `reports.service.ts` — the
missing piece is the outbound message to the struck user with the remaining-strikes count.

---

## 12. Community guidelines / terms and conditions gates

**FIXED.** Both documents written (`api/src/guidelines/guidelines.content.ts`), both gates
built, and the guidelines text held in version control rather than the database — an
acceptance records a `version`, and a given version must always mean exactly one text,
which is true of a git object and not of a table anyone with DB access can edit.

**"No way around the gate" is enforced server-side, not just in the UI.** A gate that only
exists in Flutter is not a gate: the API is public HTTP and a valid access token skips the
screen entirely. `GuidelinesGuard` is registered as a global `APP_GUARD`, deny-by-default,
so a controller written next month is covered without anyone remembering. Escaping it takes
an explicit `@AllowWithoutGuidelines()` marker, which is visible in review rather than an
omission nobody notices. Exempt: auth (you must be able to sign in, sign out and reset a
password from behind the gate), the guidelines endpoints themselves, and device-token
registration.

Consequence worth knowing: **this changed the API contract for every authenticated call**,
so 16 e2e specs needed a guidelines acceptance after signup (54 insertion points). There is
deliberately no test-only bypass flag — a backdoor that turns the gate off in tests is a
backdoor in production too.

Acceptances accumulate rather than overwrite: bumping a version is a new row, so "what did
they agree to in March" stays answerable. Bumping a version also puts every user back
through the gate, which makes changing this text a legal act rather than a copy edit.

Two separate one-time gates:

- **Student/user guidelines** — pops up **once**, after signup.
- **Tutor guidelines** — pops up **once**, after becoming a tutor.

Rules for both:

- Agreement is required to proceed. If not agreed, the user **cannot proceed**, no matter how
  long they wait or what they try — there must be no way around the gate.
- Agreement is triggered by a **checkbox at the bottom of the T&Cs**.

The guidelines documents themselves need to be written, not just the screens.

---

## 13. Email a PDF of violated guidelines on ban

**FIXED — as an email body rather than a PDF attachment, per owner decision 2026-08-06.**
Same content; the mail seam supports attachments either way, and an emailed body is more
likely to be read on a phone than a PDF is.

The notice cites the *specific* sections broken, resolved from the violation categories on
the reports that produced the strikes, and quotes the document **version the user actually
agreed to** — so the rules quoted are the rules they accepted, not whatever the text says
today. Where nothing resolves (every report filed as `other`, or strikes predating
categories) it falls back to the enforcement section rather than inventing a citation.

Wired into all three ban paths, not just the automatic one: the strike-threshold auto-ban,
a staff-issued strike that trips the threshold, and a direct admin ban. A ban explained only
when a threshold happened to trip it would be the same gap this item was filed about.

**Every notice is recorded locally** (`ban_notice`, migration 0025) with the body as sent.
Resend's free tier retains message history for 30 days, and a ban notice is exactly what
gets disputed after that — the provider dashboard cannot be the audit trail. The row is
written even when delivery fails, because a missing row would be indistinguishable from a
ban nobody was told about.

When a user is banned, automatically email them a PDF stating which guidelines they violated.

_Related:_ depends on the transactional-email capability from items 3/4, and on the guidelines
text from item 12.

---

## 14. Subscription tiers for BOTH tutors and students

**BUILT 2026-08-16** — branch `claude/item-14-subscription-tiers`, Tasks 1–9 of
`documentation/plans/2026-08-15-subscription-tiers-plan.md`. Spec:
`documentation/specs/2026-08-15-subscription-tiers-design.md`.

**Not marked FIXED, because no real money can move yet.** The whole tier system runs against
`MockMomoGateway`; the real rail is still blocked on Gate 0 in `LAUNCH_CHECKLIST.md` (whether
Google Play Billing is obliged for Student+, which sells in-app functionality). Everything else
is done and tested.

What landed:

- **Migration 0026** re-keys `subscription` and `payment_transaction` from tutor identity to
  user identity — a student could not previously hold a subscription row at all — and converts
  the inert `plan` string to a `plan_tier` enum. The conversion doubles as the grandfathering
  step: every existing tutor lands on `tutor_standard` at an unchanged amount.
- **`EntitlementsService`** is the single source of truth for what a user may do. Grace resolves
  to the *paid* tier (mobile money has no silent auto-renew, so grace is the normal path after a
  missed PIN prompt); a missing row resolves to `free` rather than erroring.
- **Attachment gating** on all three chat surfaces, with a per-thread-per-day counter whose day
  boundary comes from the database, not JavaScript.
- **Plan API for both roles**, per-tier pricing, and a Flutter plan screen — students had no
  billing screen before this at all.
- **Request-brief attachments** (migration 0027, child table): attaching is Student+, opening
  someone else's file is Tutor Pro, seeing that files exist is free.
- **Admin**: plan column and filter, tier-split dashboard counts, and a staff plan override
  audited under a new `subscription_plan_changed` action (migration 0028).
- **Tutor Pro badge** on search and detail. Ranking is deliberately untouched.

Deferred, with reasons recorded in the design doc:

- **Priority discovery for Tutor Pro** — paid search ranking on a two-sided marketplace steers
  students by who paid. Needs its own fairness design pass, not a feature flag.
- **Enhanced analytics for Pro** — nobody has defined what "enhanced" means yet.
- **Advanced request filters** — the entitlement flag ships and is enforced; the filter UI needs
  UX work independent of billing.
- **Proration on plan changes** — a change takes effect immediately and the new price applies at
  next renewal. On a downgrade that means losing the higher tier at once, mid-paid-month.
  Holding it to period end needs a pending-plan column. **This is the one behaviour here a user
  could reasonably call unfair — worth settling before real money flows.**
- **Voice notes / richer media** — separate feature; Student+ ships without them.

Still open for the owner:

- The **free-tier attachment limits** (2 MiB, images+PDF+txt, 5 per thread per day) are a
  proposal, not a decision. They live in one const in `entitlements.service.ts`.
- **Manual device verification has not happened.** The upgrade-at-refusal flow, the plan screen
  and the badge have been verified by e2e and `flutter analyze` only — nobody has picked a file
  on a real handset, hit the wall, and watched the limit lift. Every past feature in this project
  found at least one bug that way.

---

**Promoted to this queue 2026-08-06 by the project owner** — previously recorded as roadmap-only
in `PROJECT_STATUS_2026-07-18.md`. Students get a paid tier too, so the app has a "pro" version
on both sides rather than tutors only.

Full tier definitions (benefits, pricing, design philosophy) live in the **Future Monetization
Tiers** section of `PROJECT_STATUS_2026-07-18.md` — treat that as the spec and this entry as the
work item. In short:

- **Student+ — K10/month.** Core learning stays free (search, booking, group sessions, basic text
  chat). Paid tier unlocks attachments in tutor chats, attachments on tutoring requests, higher
  attachment limits and file sizes, and later premium comms (voice notes, richer media).
- **Tutor Pro — K99/month**, alongside the existing **Tutor Standard — K69/month**, which keeps
  everything needed to earn. Pro adds attachment previews on tutoring requests before expressing
  interest, advanced request filtering, enhanced analytics, priority discovery, later AI-assisted
  tools, and a Pro badge.

Guiding constraint, from the same section: premium buys convenience, productivity and
professional tools — it must never put core educational access behind a paywall.

_What this actually requires:_ today the schema and `subscriptions` module assume **one paid
plan, for tutors only**. This becomes a multi-tier, multi-role billing model — a plan concept on
the subscription record, per-tier entitlement checks at each gated feature, upgrade/downgrade
paths, and student-side subscription UI that does not exist at all. This is the largest item in
this file by implementation cost; it is not a bug fix.

_Ordering — two hard dependencies:_

- **Student+ is worthless until item 7 is fixed.** Its headline benefit is attachments, and
  attachments currently cannot be downloaded at all, with PDF/DOCX/PPT neither viewable nor
  downloadable. Do not ship a paid tier whose main feature is broken. Same for Tutor Pro's
  attachment previews.
- **Billing needs pawaPay**, which is blocked on PACRA business-name registration (see
  Cross-cutting dependencies). Entitlement logic can be built and tested against
  `MockMomoGateway` in the meantime, so this does not block starting.

_Needs owner decision:_ what happens to existing tutors on the current single K69 plan when Pro
launches — are they grandfathered onto Standard automatically? And does Student+ get a free
trial like tutors do (currently a hardcoded 30 days)?

---

## Cross-cutting dependencies

- **Items 3, 4, 13** all need a real transactional email (and possibly SMS) provider. None is
  configured in the pilot deployment yet — this is a single piece of infrastructure that
  unblocks three items.

  **DECIDED 2026-08-06: Resend.** Permanent free tier (not a trial). Chosen for integration cost
  rather than headroom: clean Node SDK for NestJS, and it supports file attachments, which item
  13's guidelines PDF requires. Runners-up were Brevo (300/day, also does SMS) and AWS SES
  (cheapest at scale, heaviest setup). SendGrid is no longer an option — its permanent free tier
  is gone for new direct signups.

  Free-tier limits, verified 2026-08-06: **3,000 emails/month but capped at 100/day**, 1 domain,
  30-day data retention, 10 API requests/second, 40MB max per email including attachments.

  **The binding constraint is the 100/day cap, not the monthly total.** Steady-state pilot usage
  is nowhere near it, but if item 4 makes email verification mandatory at signup, a registration
  spike — an orientation session, a campus launch push, a lecturer telling a class of 200 to sign
  up — blows through 100 in an afternoon and the remaining students silently cannot complete
  signup. Two mitigations, decide before launch: queue-and-retry verification sends across the
  day (bad UX — a student cannot log in while they wait), or upgrade to Pro ($20/mo, removes the
  daily cap) for the launch window. Do not discover this on registration day.

  **30-day data retention affects item 13.** Resend will not retain a record of the ban email
  beyond 30 days, so PeerTute must persist its own record of what was sent, to whom, and when —
  a ban notice is exactly the kind of thing that gets disputed later. Log it locally rather than
  relying on the provider dashboard as the audit trail.

  **Blocking prerequisite — a verified sending domain.** Resend (like every provider evaluated)
  needs SPF/DKIM records on a domain PeerTute controls before it will deliver to real inboxes.
  `onboarding@resend.dev` works for local testing only. If PeerTute has no domain yet, that is
  the actual first task, and it is provider-independent — switching providers would not avoid
  it. Needs the project owner's own account access, like the other deployment items.

  **Still open — does item 4 need SMS?** Phone-number verification cannot be done over email. If
  phone verification is in scope, that is a second provider integration alongside Resend (Brevo
  would have covered both channels under one account). Settle this before wiring anything up.
- **Items 8, 9, 10** are one coherent session-lifecycle change (start handshake → pause/stop
  alerting → auto-end → rate/report). Building them as one design pass will be cleaner than
  three separate ones.
- **Online/offline presence** — does not exist today, and **items 8 and 9 both assume it** (see
  the note under item 9). Deliberately *not* filed as its own P0: it wants the same persistent
  connection as the long-deferred WebSocket migration, so it should be decided with that, not
  bolted onto the current polling. Until then, push notifications plus the 30-minute auto-end
  are the stand-in.
- **Mobile-money aggregator — DECIDED 2026-08-06: pawaPay.** Not a bug-list item (subscriptions
  already work against `MockMomoGateway`), recorded here because it shares the
  business-registration and KYC prerequisite with the email work. 1% flat + MNO fee, no setup or
  monthly charge, covers MTN/Airtel/Zamtel — roughly K0.70 on a K69 subscription. Runners-up:
  MoneyUnify (Zambian, already named in the `momo.gateway.ts` doc comment) and Flutterwave
  (card-led pricing, 2.6–4.8%). Direct MTN/Airtel operator APIs were rejected: three
  integrations and three KYC processes to save pennies at pilot volume.

  Implementation is small — `api/src/subscriptions/momo/momo.gateway.ts` already defines the
  `MomoGateway` seam with async collections and webhook reconciliation, so this is one new class
  implementing `initiateCollection` plus a webhook mapping onto `momo-webhook.dto.ts`. The
  subscription logic does not change. **Blocked on PACRA business-name registration** (owner-only
  step, in progress as of 2026-08-06) before real credentials can be issued.

  **Design consequence worth confirming before launch:** mobile money has no card-style silent
  auto-renew — a collection requires the payer to approve each charge with a USSD PIN prompt.
  A monthly subscription is therefore a monthly push-and-approve, and tutors *will* miss it
  (phone off, no signal, prompt dismissed, in a lecture). That is the normal path, not an edge
  case. Check that `SUBSCRIPTION_GRACE_DAYS=5` is sized for PIN-prompt reality rather than card
  reality, and that a tutor gets a reminder *before* the charge attempt, not only a lapse notice
  after it.
- **Items 10, 11, 12, 13** form the trust-and-safety chain: report → strike → notice → ban →
  PDF. Item 12's guidelines text is the document the other three cite.

---

## 15. TEMPORARY LAUNCH SWITCHES — revert in December 2026

**Added 2026-08-16 at the project owner's request**, to get the app in front of users before the
new academic year. The first two are env flags, both opt-IN (a deployment that forgets them gets
the safe behaviour), and both print a warning on every API boot so they cannot be silently
forgotten. The third, added 2026-08-19, is compile-time and warns about nothing — it relies on
this document alone.

### `AUTO_APPROVE_TUTORS=true`

Every new tutor is approved the moment they register. **Nobody reviews their national ID, student
ID or result slip.** The "verified" badge currently means *registered*, not *vetted*.

This is a real trust-and-safety hole on a platform where students meet strangers in person, and
it is accepted deliberately and temporarily. The verification screens, document upload and the
whole staff review queue are untouched — only the initial state changes — so reverting is one env
var, not a rebuild.

**Revert before the platform carries real student-safety weight.** If in doubt, revert sooner: an
unvetted tutor meeting a student is the failure mode that ends a campus pilot.

### `BILLING_ENABLED=false`

Nobody is charged, no trial expires, no subscription lapses, no collection is attempted, no plan
can be bought, and tutors stay listed in search regardless of subscription state. Everyone
resolves to `free` with **full attachment limits** — deliberately not the metered free row, since
gating uploads during a user-acquisition push would make the app worse than it was the week
before.

The important half is the expiry immunity: without it the 30-day trial clock would keep running
and quietly drop every early tutor out of search a month after signup — precisely the cohort this
launch exists to attract, and precisely when the academic year starts.

**Turn on in December 2026** when the new academic year begins.

### `SCREENSHOT_PROTECTION_ENABLED = false` (Android, not an env var)

**Added 2026-08-19 at the project owner's request**, so testers can screenshot what they find.

`MainActivity.kt` no longer sets `FLAG_SECURE`, so screenshots and screen recording work
everywhere in the app. Previously the flag was skipped only in debuggable builds — which does not
help a tester, because the build they install from Play is a release build, and with the flag on
every screenshot of a bug came out a solid black frame.

Unlike the other two switches this is **compile-time, not an env var**: reverting it needs a
rebuild and a new upload, not a redeploy. It also prints no boot warning, which is exactly why it
is written down here.

While this is false the app does not protect chats, meetup locations, phone numbers or agreed
prices from capture. `web/privacy.html` was changed in the same commit to stop claiming that it
does — **change them back together**, or the policy becomes a false statement about a security
control.

**Revert before real students are on the platform**, alongside `AUTO_APPROVE_TUTORS`.

### Testing note

The e2e suite asserts the *billing-enabled* behaviour, because that is the real product. Run it
with the flags off:

```bash
BILLING_ENABLED=true AUTO_APPROVE_TUTORS=false node dist/main.js
```

With the launch flags active, 34 tests fail by design — they are correctly detecting that launch
mode is different. With billing enabled the suite is 214/214.
