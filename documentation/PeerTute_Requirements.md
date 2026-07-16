# PeerTute — Requirements

*Draft v2 — July 2026 · Scope: Phase 1 MVP (single campus)*
*Synced to Product Spec v2 (peer-review revisions, Section 6).*

This is a lean requirements list for the MVP build. Requirements are numbered so they can be traced to screens, tests, and diagrams. Phase 2/3 items are listed as **out of scope** so scope doesn't drift mid-build. Tags like *(v2: 6.x)* point to the fix in the Product Spec that drove the requirement.

---

## Functional Requirements

### FR-1 Accounts & Identity
- **FR-1.1** A user can sign up with email, password, name, and **phone number** (the phone doubles as the default mobile-money number for subscription payment prompts).
- **FR-1.2** A user can log in and log out.
- **FR-1.3** A single account can hold Student and/or Tutor roles via role flags.
- **FR-1.4** A user can set university, school, and program of study.

### FR-2 Student
- **FR-2.1** A student can select a course within their program.
- **FR-2.2** A student can search and filter tutors by course, specialization, rate, and availability.
- **FR-2.3** A student can view a tutor's profile (courses, rate, bio, rating).
- **FR-2.4** A student can send a booking request to a tutor for a specific course.
- **FR-2.5** A student can negotiate price and study period with the tutor (via messaging).
- **FR-2.6** A student can select a meetup location from a curated list of public, on-campus spots and confirm the session. *(v2: 6.8)*
- **FR-2.7** A student can start and stop their own session timer.
- **FR-2.8** A student can acknowledge that payment was settled (off-platform) after a session. *(v2: 6.2)*
- **FR-2.9** A student can leave a review (rating + comment) of the tutor after a completed, payment-acknowledged session.
- **FR-2.10** A student can report a tutor for misconduct, or raise a lightweight no-show flag. *(v2: 6.6)*
- **FR-2.11** A student can optionally share a session (tutor name, location, time window) with an outside contact. *(v2: 6.8)*
- **FR-2.12** A student has a profile/progress screen showing tutors-worked-with count, session count, most-frequent tutor, streak, level, and badges (all derived from existing session + engagement data).
- **FR-2.13** A student can view a session **history** — past bookings with status, filterable — as a view over `booking_session`.

### FR-3 Tutor
- **FR-3.1** A user can register as a tutor (a step beyond base signup).
- **FR-3.2** A tutor can select program(s)/specialization and the course(s) they teach.
- **FR-3.3** A tutor can set a default rate and default study hours.
- **FR-3.4** A tutor must pass MVP verification — a stamped result slip **and** a live-photo-to-ID selfie check — before the profile goes live. *(v2: 6.1)*
- **FR-3.5** A tutor can accept or decline an incoming booking request.
- **FR-3.6** A tutor can start and stop their own session timer.
- **FR-3.7** A tutor can set a preferred meetup location from the curated list. *(v2: 6.8)*
- **FR-3.8** A tutor can review/rate a student and report misconduct or a no-show. *(v2: 6.5, 6.6)*
- **FR-3.9** A tutor is shown as "occupied" in search results **only once both timers are mutually confirmed** (closes the fake-session loophole). *(v2: 6.6)*
- **FR-3.10** A tutor can optionally share a session with an outside contact. *(v2: 6.8)*
- **FR-3.11** A tutor has a session **history** and profile stats (sessions taught, distinct students, average rating, recent sessions) — a view over `booking_session` + reviews.

### FR-4 Booking & Session Lifecycle
- **FR-4.1** A booking request must be explicitly accepted by the tutor to become a confirmed session.
- **FR-4.2** An unanswered booking request auto-declines after a timeout (**default: 12 hours** — configurable) and prompts the student to pick another tutor.
- **FR-4.3** A session moves through: Requested → Confirmed → Timer Started (both) → In Progress → Completed → Payment Acknowledged (both) → Reviewed → Closed. *(v2: 2.2, 6.2)*
- **FR-4.4** The session timer only activates when **both** parties confirm start; a completed duration only locks when **both** confirm stop.
- **FR-4.5** If the two timers disagree and remain unresolved **24 hours** after both stop, the session auto-resolves to the **lower** of the two logged durations, is marked `stalled` (auto-resolved), and is flagged for staff review. Either party may still file a report to contest it. *(v2: 6.4)*
- **FR-4.6** Both parties must acknowledge payment before a session can move to Reviewed; a session with no payment ack from either side auto-flags for staff review instead of silently closing. *(v2: 6.2)*
- **FR-4.7** A session can be cancelled before it reaches In Progress.

### FR-5 Messaging
- **FR-5.1** Students and tutors can exchange in-app messages tied to a session or thread.

### FR-6 Trust & Safety
- **FR-6.1** Reviews are **two-directional** (student↔tutor), visible on profiles, and contribute to an aggregate rating. *(v2: 6.5)*
- **FR-6.2** A report captures a `report_type` (misconduct / no-show / other). *(v2: 6.6)*
- **FR-6.3** Strikes are **weighted**: reports between accounts with no shared session history carry less weight and require staff review before counting toward a ban. Three weighted strikes trigger an automatic ban pending staff review. *(v2: 6.6)*
- **FR-6.4** Staff review reports, verification documents, and strikes through a **separate internal admin app**.

### FR-7 Monetization
- **FR-7.1** A tutor's free 30-day trial clock starts at their **first confirmed booking**, not at signup. *(v2: 6.3)*
- **FR-7.2** A tutor who hasn't landed a booking within **60 days of signup** is deprioritized in search (not banned) and prompted with profile-improvement tips. *(v2: 6.3)*
- **FR-7.3** There is a **single paid tier**, billed **monthly**. After the trial, a tutor must hold an active (or in-grace) subscription to remain listed/discoverable; a lapsed tutor's profile is hidden from search but past students can still re-book from history.
- **FR-7.4** The student side is free (no per-booking fee in the MVP).
- **FR-7.6** A tutor has a **subscription screen** to: see trial/plan status and renewal date, choose the mobile-money **provider and number** to be charged (pre-filled from the signup phone, editable), pay/renew, toggle auto-renew, and view payment history.
- **FR-7.5** No commission is taken on tutor earnings; session payment stays off-platform (v2 §6.1). The subscription is the only fee PeerTute collects.

### FR-10 Subscription Payments (Mobile Money)
- **FR-10.1** A tutor registers a mobile-money **number and provider** (MTN / Airtel / Zamtel) to be charged; PeerTute stores a reference/token, not raw secrets.
- **FR-10.2** On each renewal, PeerTute sends a **collection request** to that number; payment is confirmed **asynchronously** via the aggregator's webhook — the subscription is never marked paid on the request alone.
- **FR-10.3** An unpaid renewal enters a **grace** window with reminders; if grace lapses, status → `expired` and the profile leaves search.
- **FR-10.4** Every collection attempt is recorded in a `payment_transaction` ledger (provider, amount, status, external ref) for receipts, reconciliation, and support.
- **FR-10.5** A tutor can cancel auto-renew; the subscription then runs to the end of the paid month and is not re-collected.

### FR-8 Engagement & Ranking *(design hooks in MVP; UI Phase 2 — see PeerTute_Engagement.md)*
- **FR-8.1 (MVP hook)** Every XP-earning action writes an append-only `xp_event` (user, optional session, type, bucket, points). All engagement features are computed from this ledger.
- **FR-8.2** XP is split into **eligible** (from completed, both-payment-acked, non-stalled sessions between accounts with shared history) and **cosmetic** (streaks, badges, responsiveness). Only eligible XP may influence search.
- **FR-8.3 (Phase 2)** Tutor search ranking may apply a **capped** engagement boost (verified tutors only, ceiling ≤ 0.10, activity-decayed) on top of quality/relevance — never enough to override a higher-rated tutor.
- **FR-8.4 (Phase 2)** Users have a level (lifetime XP), a per-campus **weekly league** with weekly reset, a **weekly-active streak** (with a grace/freeze week), and milestone **badges**.
- **FR-8.5** Stalled/auto-resolved (v2 6.4) or payment-ack-missing sessions earn **no** eligible XP.
- **FR-8.6** Eligible XP between the **same** student–tutor pair is rate-limited to prevent collusive farming.

### FR-9 Admin Console (internal staff app, separate from the user app)
- **FR-9.1** Staff see a metrics **dashboard**: active users, sessions/week, open flags, paid subscriptions, and basic trends.
- **FR-9.2** Staff can **manage users**: search, view a profile, adjust strikes, and **ban / unban** an account (misconduct handling).
- **FR-9.3** Staff can work a **moderation queue** of reports, no-show flags, and stalled/auto-resolved sessions, and issue weighted strikes. *(v2: 6.3, 6.4, 6.6)*
- **FR-9.4** Staff can review and **approve/reject verification** documents and live-photo checks. *(v2: 6.1, 6.7)*
- **FR-9.5** Staff can **manage subscriptions**: view plan/status/renewal, extend or comp a trial, and cancel.
- **FR-9.6** Staff can view **performance analytics** for tutors and students (rating, completion %, no-shows, XP) to spot top and problem accounts.
- **FR-9.7** Every state-changing staff action (ban, strike, subscription change, verification decision) is written to an **audit log** (`admin_action`): who did what, to whom, and when.
- **FR-9.8** Staff roles are scoped (moderator vs admin); destructive actions can be limited to `admin`.
- **FR-9.9** The admin console is a **responsive web app** usable on both desktop and mobile: the full multi-column dashboard on a PC, collapsing to stacked cards with priority actions on a phone so staff can action urgent items (approve verification, ban) on the go.

> Phasing: FR-9.2–9.4 and 9.7 are needed to operate even the MVP (you can't run a trust-and-safety marketplace without them). The richer dashboard/analytics (9.1, 9.6) can start basic in the MVP and deepen in Phase 2/3.

---

## Non-Functional Requirements

- **NFR-1 Platform.** Mobile-first (the primary client is a phone app); a responsive web view is acceptable for MVP.
- **NFR-2 Performance.** Search/filter results return in under ~2 seconds on a typical connection.
- **NFR-3 Security.** Passwords stored hashed (argon2/bcrypt); auth on every protected endpoint; uploaded verification documents and live-photo captures access-restricted to staff.
- **NFR-4 Privacy.** Personal data, ID documents, and live photos are visible only to the user and authorised staff, never to other users.
- **NFR-5 Usability.** A new student can go from signup to sending a first booking request in under 5 minutes with no external instructions.
- **NFR-6 Reliability.** Session timer state survives app restart / brief network loss (no lost billed time).
- **NFR-7 Scalability.** Data model is multi-campus-ready (University entity); verification uses a per-institution configurable credential type so onboarding a new campus is a config change, not a rebuild. *(v2: 6.7)*
- **NFR-8 Maintainability.** Clear client/API/DB separation so the internal admin app and the user app share one backend.
- **NFR-9 Safety.** In-person meetups default to curated public on-campus locations; the session-share feature is available on every booking. *(v2: 6.8)*

---

## Explicitly Out of Scope (Phase 2 / 3)

Full verification document set (admissions letter, union/institution stamp, national ID, student ID) · tutor subscription **billing** integration · commission tracking (only if in-app payment processing is added) · slot-level availability calendar · in-app payment processing · multi-campus rollout · boosted search placement · tutor analytics dashboard · referral incentives.

> Moved **into** the MVP in v2 (no longer out of scope): live-photo verification (6.1), two-directional reviews (6.5), payment acknowledgment (6.2), weighted strikes + no-show flag (6.6), curated meetup locations + session-share (6.8).

---

## Open Items to Decide Before / During Build

1. **Subscription price** — the actual monthly figure. *(still open)*
2. **Tech stack** — Flutter client + NestJS/Postgres API (see architecture sketch). *Resolved.*
3. **Booking-request timeout** — confirm the 12-hour default in FR-4.2. *(still open)*
4. **Curated location source** — how the on-campus location list is seeded and maintained per campus. *(new, v2: 6.8)*

> Resolved in v2 (previously open): the timer-stall fallback is now the 24h auto-resolve to lower value (FR-4.5, spec 6.4).
