# PeerTute — Architecture Sketch

*Draft v2 — July 2026 · Scope: Phase 1 MVP · Synced to Product Spec v2*

One-page overview of how PeerTute is built and how the pieces talk. The framework choices are the recommended defaults; anything marked *swappable* can be changed without touching the rest of the design.

---

## High-Level Shape

Three tiers, plus a few supporting services:

```
Flutter apps  ──HTTPS/REST──►  API server  ──SQL──►  PostgreSQL
(student/tutor,                 (NestJS)              (single source of truth)
 + admin web)                      │
                                   ├──► Object storage (verification docs)
                                   ├──► WebSocket gateway (in-app chat)
                                   └──► Push notifications (booking events)
```

- **Client:** one Flutter codebase serves both Student and Tutor roles (roles are account flags, not separate apps). Flutter Web or a lightweight React admin app covers Staff.
- **API:** a single stateless REST service owns all business logic and is the only thing that touches the database.
- **Database:** one PostgreSQL instance is the single source of truth, matching the ER data model exactly.

---

## Components

### 1. Flutter client (Student + Tutor)
- Single mobile codebase (iOS + Android) with role-based UI; a user with both flags switches modes in-app.
- Talks to the API over HTTPS with a JWT bearer token.
- Holds a persistent WebSocket for chat and live booking/session updates.
- Keeps timer state locally *and* on the server so a restart or dropped connection never loses billed time (**NFR-6**).

### 2. Admin app (Staff)
- A **responsive web app** — one build that runs in any browser on **both desktop and mobile** (full dashboard on a PC; screens collapse to stacked cards with priority actions on a phone). Not shipped in the user app.
- Front end is *swappable*: a small React dashboard, or Flutter Web to reuse the Flutter stack. Can be wrapped as a PWA for an installable mobile experience.
- Same backend, but staff-only endpoints guarded by a `StaffUser` role.
- Used to review reports, approve/reject verification documents, and manage strikes/bans.

### 3. API server — **NestJS (TypeScript)** *(swappable: Django REST / FastAPI)*
- Stateless REST API; scale horizontally behind a load balancer if needed.
- Responsibilities: auth, search/filter, booking lifecycle state machine, the dual-timer agreement rule (incl. the **24h auto-resolve to lower duration**, v2 6.4), the **payment-acknowledgment gate** before review (v2 6.2), two-directional reviews, reports with `report_type`, the **weighted** three-strike logic (v2 6.6), and trial/subscription state (trial clock starts at first booking, v2 6.3).
- The **session state machine is enforced here**, not on the client — the client only requests transitions; the server decides if they're legal. The "tutor occupied" flag is server-set and only fires once **both** timers are mutually confirmed (v2 6.6).
- Layered structure (controllers → services → repositories) so business rules are testable in isolation.

### 4. PostgreSQL
- Relational schema straight from the ER diagram; foreign keys and a many-to-many join table (`tutor_specialization`) enforce integrity the client can't bypass.
- Migrations tracked in code (e.g. Prisma / TypeORM migrations, or Alembic if Python).

### 5. Supporting services
- **Object storage** (S3-compatible, e.g. AWS S3 / Cloudflare R2) for verification documents **and live-photo ID captures** (v2 6.1) — files live here, the DB stores only a `file_ref`. Access is signed/staff-restricted (**NFR-3/4**).
- **Reference data** — curated meetup locations and per-institution accepted credential types live in Postgres (v2 6.7/6.8), seeded per campus; a background job drives request/timer/stall timeouts (v2 6.4).
- **Realtime** via a WebSocket gateway for chat and live session status ("tutor occupied").
- **Push notifications** (FCM) for booking requests, accept/decline, and request-timeout events.
- **Session payments** stay off-platform (settled directly student↔tutor). But the **tutor subscription** is collected in-app via **mobile money** (MTN / Airtel / Zamtel), preferably through one **aggregator** (e.g. Flutterwave / Klasha / MoneyUnify). Flow: API sends a collection request to the tutor's registered number → aggregator returns *pending* → a **webhook/callback** confirms success/failure → the subscription and `payment_transaction` ledger are updated. A scheduled job drives renewals, the grace window, and reminders. Mobile money can't silently auto-charge, so each cycle is a fresh, tutor-approved collection. See `PeerTute_Monetization.md`.

---

## Key Cross-Cutting Decisions

- **Auth:** email/password → hashed with argon2/bcrypt; JWT access tokens + refresh tokens. Same auth for both client apps, role checks per endpoint.
- **Server-authoritative timers:** both timers and the `timer_agreement_status` live server-side; the client can't unilaterally lock a duration. This is what makes the dual-timer trust feature actually trustworthy.
- **Search/filter:** plain Postgres queries + indexes for the MVP (course, rate, availability). Only reach for a search engine later if needed.
- **One backend, two front ends:** the user app and admin app share the API — cheaper to maintain and keeps a single source of truth (**NFR-8**).

---

## Suggested Deployment (MVP)

| Layer | MVP choice | Why |
|-------|-----------|-----|
| Flutter apps | TestFlight / Play internal testing | Single-campus beta, no store friction |
| API | Single container on Railway / Render / Fly.io | Cheap, simple, scales later |
| Database | Managed Postgres (same provider or Supabase/Neon) | No self-hosting a DB for a solo project |
| Object storage | Cloudflare R2 / AWS S3 | Cheap, signed URLs for private docs |
| Admin app | Static host (Vercel / Netlify) | It's just a dashboard |

---

## Engagement & Ranking (design hooks in MVP, UI Phase 2)

The gamification layer (see `PeerTute_Engagement.md`) fits the same tiers without new infrastructure:

- **Write path (MVP):** the API appends an `xp_event` row whenever a session completes-and-pays, a review lands, or a fast response happens — an event ledger, so no history is lost before the UI exists.
- **Compute path (Phase 2):** a scheduled job rolls the ledger into `engagement_stats` (levels, weekly XP, streaks), resets weekly-league standings, and refreshes each tutor's cached, capped `engagement_boost`.
- **Read path:** the tutor search query adds `engagement_boost` as a small, capped modifier *after* quality/relevance — eligible XP only, verified tutors only — so it can never override a better-rated tutor (FR-8.2/8.3).

No new services: it's more tables, one background job, and one extra term in the search ranking.

---

## What This Buys You for the Portfolio

A clean tiered system with a real relational schema, a server-enforced state machine, JWT auth, file handling, and realtime — the exact things a reviewer wants to see. The framework is swappable, so the design is what you're demonstrating, not a single library.

## Still to Decide

1. REST vs GraphQL for the API (default: REST — simpler for this surface).
2. ORM/migration tool (Prisma vs TypeORM if NestJS).
3. Whether the admin app is Flutter Web or a separate React dashboard.
