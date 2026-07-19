# Tutor Analytics Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give tutors a dashboard showing profile views, booking response time, completed sessions, and rating.

**Architecture:** One new Postgres table (`tutor_analytics_event`) logs profile-view events; a new NestJS `AnalyticsModule` exposes `GET /api/me/tutor-analytics` computing all four metrics (profile views + completed sessions from range-bounded queries, rating from an all-time aggregate, response time from existing `booking_session` timestamps); `TutorsService.getTutorDetail()` is instrumented to record a profile-view event, excluding self-views; a new Flutter screen reads the endpoint and is reached from the tutor's Profile tab.

**Tech Stack:** NestJS 11 + Prisma 7 (queries-only, raw SQL migrations own the schema) + PostgreSQL 16 on the backend; Flutter (provider + http) on the client. No new dependencies.

## Global Constraints

- Golden rule: raw SQL migrations in `db/migrations/` own the schema. Never hand-edit `api/src/generated/prisma/schema.prisma` — after the migration, regenerate with `db:pull` + `db:gen`. The generated client is gitignored; never commit it.
- Migration files are immutable once applied (`db/scripts/migrate.js` hard-fails on checksum mismatch) and forward-only — there is no down-migration mechanism.
- e2e tests run with `cd api && npm run test:e2e` against a **live running server** (`POST /api/auth/signup` etc. via `supertest`), not Nest's `TestingModule`. They need Postgres running (`powershell -File db/scripts/pg-dev.ps1 start`) and the API built and running (`cd api; npm run build; node dist/main.js`) before the test command.
- Prisma model/field names mirror the DB table/column names verbatim (snake_case) — e.g. `this.prisma.booking_session`, not a camelCase alias.
- `AuthUser.userId` is a decimal string at the API boundary; convert with `toBigId()` from `api/src/common/ids.ts` before using in Prisma/raw SQL.
- Flutter: colors via `AppColors` static getters (`app/lib/theme/app_theme.dart`), never raw `Theme.of(context)`. Screen navigation uses `Navigator.of(context).push(MaterialPageRoute(...))`, not go_router (go_router here only handles the top-level auth gate). `PeerApi` (`app/lib/core/peer_api.dart`) is the single typed API façade — new calls go there, not ad hoc `http` calls in the screen.

---

### Task 1: Database migration — `tutor_analytics_event` table

**Files:**
- Create: `db/migrations/0009_tutor_analytics.sql`

**Interfaces:**
- Produces: table `tutor_analytics_event(id, tutor_id, event_type, actor_user_id, occurred_at)`, enum type `analytics_event_type` with value `'profile_view'`. After Prisma regeneration (Task 2 depends on this), the generated client exposes `prisma.tutor_analytics_event` and `analytics_event_type.profile_view`.

- [ ] **Step 1: Write the migration file**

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

- [ ] **Step 2: Confirm Postgres is running and check current migration status**

Run: `powershell -File db/scripts/pg-dev.ps1 status`
Expected: reports the dev Postgres instance is running on port 5433. If not running, run `powershell -File db/scripts/pg-dev.ps1 start` first.

Run: `cd db && npm run migrate:status`
Expected: `0001_init.sql` through `0008_google_auth.sql` show as applied, `0009_tutor_analytics.sql` shows as pending.

- [ ] **Step 3: Apply the migration**

Run: `cd db && npm run migrate`
Expected: output confirms `0009_tutor_analytics.sql` applied successfully, no checksum errors.

- [ ] **Step 4: Verify the new table exists**

Run:
```bash
cd db
node -e "const {Client}=require('pg');const c=new Client({connectionString:'postgresql://peertute:peertute@127.0.0.1:5433/peertute'});c.connect().then(()=>c.query(\"SELECT column_name FROM information_schema.columns WHERE table_name='tutor_analytics_event' ORDER BY ordinal_position\")).then(r=>{console.log(r.rows);return c.end();})"
```
Expected: prints 5 rows — `id, tutor_id, event_type, actor_user_id, occurred_at`.

- [ ] **Step 5: Regenerate the Prisma client**

Run: `cd api && npm run db:pull && npm run db:gen`
Expected: both commands succeed; `api/src/generated/prisma/models/tutor_analytics_event.ts` now exists (gitignored, not committed).

- [ ] **Step 6: Commit**

```bash
git add db/migrations/0009_tutor_analytics.sql
git commit -m "feat(db): add tutor_analytics_event table for profile-view tracking"
```

---

### Task 2: Analytics module — `GET /api/me/tutor-analytics`

**Files:**
- Create: `api/src/analytics/dto/analytics-range.dto.ts`
- Create: `api/src/analytics/analytics.service.ts`
- Create: `api/src/analytics/analytics.controller.ts`
- Create: `api/src/analytics/analytics.module.ts`
- Modify: `api/src/app.module.ts` (register `AnalyticsModule`)
- Test: `api/test/tutor-analytics.e2e-spec.ts`

**Interfaces:**
- Consumes: `PrismaService` (`api/src/prisma/prisma.service.ts`, injected as `private readonly prisma: PrismaService`), `JwtAuthGuard` (`api/src/auth/jwt-auth.guard.ts`), `CurrentUser` decorator + `AuthUser` type (`api/src/auth/current-user.decorator.ts`, `api/src/auth/types.ts` — `AuthUser = { userId: string; isStudent: boolean; isTutor: boolean }`), `toBigId` (`api/src/common/ids.ts`), the `tutor_analytics_event` table and `analytics_event_type` enum from Task 1.
- Produces: `AnalyticsService.recordProfileView(tutorId: bigint, actorUserId: bigint): Promise<void>` (consumed by Task 3) and `AnalyticsService.getTutorAnalytics(tutorId: bigint, range: AnalyticsRange): Promise<{ profileViews: number; completedSessions: number; avgRating: number; reviewCount: number; avgResponseTimeMinutes: number | null; respondedCount: number }>`. `AnalyticsModule` exports `AnalyticsService` for `TutorsModule` (Task 3) to import.

- [ ] **Step 1: Write the DTO**

`api/src/analytics/dto/analytics-range.dto.ts`:
```ts
import { IsIn, IsOptional } from 'class-validator';

export type AnalyticsRange = '7d' | '30d' | '90d' | 'all';

/** Query params for GET /api/me/tutor-analytics. */
export class AnalyticsRangeDto {
  @IsOptional()
  @IsIn(['7d', '30d', '90d', 'all'])
  range: AnalyticsRange = '30d';
}
```

- [ ] **Step 2: Write the service**

`api/src/analytics/analytics.service.ts`:
```ts
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma, analytics_event_type, session_status } from '../generated/prisma/client';
import type { AnalyticsRange } from './dto/analytics-range.dto';

interface ResponseTimeRow {
  responded_count: number;
  avg_seconds: number;
}

function rangeStart(range: AnalyticsRange): Date | null {
  const msPerDay = 24 * 60 * 60 * 1000;
  switch (range) {
    case '7d':
      return new Date(Date.now() - 7 * msPerDay);
    case '30d':
      return new Date(Date.now() - 30 * msPerDay);
    case '90d':
      return new Date(Date.now() - 90 * msPerDay);
    case 'all':
      return null;
  }
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Fired from TutorsService.getTutorDetail() when the viewer isn't the tutor themselves. */
  async recordProfileView(tutorId: bigint, actorUserId: bigint): Promise<void> {
    await this.prisma.tutor_analytics_event.create({
      data: { tutor_id: tutorId, event_type: analytics_event_type.profile_view, actor_user_id: actorUserId },
    });
  }

  /**
   * Tutor-facing analytics summary. `range` bounds profile views, completed sessions, and
   * response time by created_at/occurred_at. avgRating/reviewCount are all-time — the same
   * figures shown in tutor search — not range-scoped.
   *
   * Response time: for status='confirmed' rows, confirmed_at - created_at (confirmed_at is
   * set exactly once, on accept). For status='declined' rows, updated_at - created_at
   * ('declined' is a terminal state, so updated_at is stable). Bookings in any other status
   * are excluded from the average — either not yet responded to, or lacking a reliable
   * second timestamp.
   */
  async getTutorAnalytics(tutorId: bigint, range: AnalyticsRange) {
    const since = rangeStart(range);
    const sinceCreated = since ? Prisma.sql`AND created_at >= ${since}` : Prisma.empty;

    const [profileViews, completedSessions, ratingAgg, responseTimeRows] = await Promise.all([
      this.prisma.tutor_analytics_event.count({
        where: {
          tutor_id: tutorId,
          event_type: analytics_event_type.profile_view,
          ...(since ? { occurred_at: { gte: since } } : {}),
        },
      }),
      this.prisma.booking_session.count({
        where: {
          tutor_id: tutorId,
          status: session_status.completed,
          ...(since ? { created_at: { gte: since } } : {}),
        },
      }),
      this.prisma.review.aggregate({
        where: { target_id: tutorId },
        _avg: { rating: true },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<ResponseTimeRow[]>(Prisma.sql`
        SELECT
          COUNT(*)::int                              AS responded_count,
          COALESCE(AVG(duration_seconds), 0)::float   AS avg_seconds
        FROM (
          SELECT EXTRACT(EPOCH FROM (confirmed_at - created_at)) AS duration_seconds
          FROM booking_session
          WHERE tutor_id = ${tutorId} AND status = 'confirmed' AND confirmed_at IS NOT NULL ${sinceCreated}
          UNION ALL
          SELECT EXTRACT(EPOCH FROM (updated_at - created_at)) AS duration_seconds
          FROM booking_session
          WHERE tutor_id = ${tutorId} AND status = 'declined' ${sinceCreated}
        ) t
      `),
    ]);

    const rt = responseTimeRows[0];
    return {
      profileViews,
      completedSessions,
      avgRating:
        ratingAgg._avg.rating == null ? 0 : Math.round(Number(ratingAgg._avg.rating) * 100) / 100,
      reviewCount: ratingAgg._count._all,
      avgResponseTimeMinutes:
        rt.responded_count > 0 ? Math.round((rt.avg_seconds / 60) * 10) / 10 : null,
      respondedCount: rt.responded_count,
    };
  }
}
```

- [ ] **Step 3: Write the controller**

`api/src/analytics/analytics.controller.ts`:
```ts
import { Controller, ForbiddenException, Get, Query, UseGuards } from '@nestjs/common';
import { AnalyticsService } from './analytics.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AnalyticsRangeDto } from './dto/analytics-range.dto';
import { toBigId } from '../common/ids';
import type { AuthUser } from '../auth/types';

@UseGuards(JwtAuthGuard)
@Controller('me')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  // GET /api/me/tutor-analytics?range=7d|30d|90d|all
  @Get('tutor-analytics')
  getMyAnalytics(@CurrentUser() user: AuthUser, @Query() dto: AnalyticsRangeDto) {
    if (!user.isTutor) {
      throw new ForbiddenException('Only tutors have analytics');
    }
    return this.analytics.getTutorAnalytics(toBigId(user.userId), dto.range);
  }
}
```

- [ ] **Step 4: Write the module**

`api/src/analytics/analytics.module.ts`:
```ts
import { Module } from '@nestjs/common';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule], // for JwtAuthGuard
  controllers: [AnalyticsController],
  providers: [AnalyticsService],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
```

- [ ] **Step 5: Register the module in `app.module.ts`**

In `api/src/app.module.ts`, add the import alongside the other feature modules:
```ts
import { AnalyticsModule } from './analytics/analytics.module';
```
And add `AnalyticsModule,` to the `imports` array (next to `TutorsModule,`).

- [ ] **Step 6: Write the failing e2e test**

`api/test/tutor-analytics.e2e-spec.ts`:
```ts
import request from 'supertest';
import { Client } from 'pg';

/**
 * GET /api/me/tutor-analytics against a RUNNING server. Response-time and completed-session
 * figures are seeded directly via SQL (deterministic timestamps) rather than driving the
 * full booking state machine through HTTP — see tutors.e2e-spec.ts for the same convention.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';

const password = 'SuperSecret123';
const tag = `analytics_${Date.now()}`;

describe('Tutor analytics (e2e)', () => {
  let db: Client;
  let studentToken: string;
  let studentId: string;
  let tutorToken: string;
  let tutorId: string;
  let courseId: string;

  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${name}@peertute.test`, password, name, phone: '+260970002000' })
      .expect(201);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const s = await signup('Student');
    studentToken = s.token;
    studentId = s.id;
    const bearer = { Authorization: `Bearer ${studentToken}` };

    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    const universityId = unis.body[0].id;
    const schools = await request(BASE)
      .get(`/api/universities/${universityId}/schools`)
      .set(bearer)
      .expect(200);
    const programs = await request(BASE)
      .get(`/api/schools/${schools.body[0].id}/programs`)
      .set(bearer)
      .expect(200);
    const courses = await request(BASE)
      .get(`/api/programs/${programs.body[0].id}/courses`)
      .set(bearer)
      .expect(200);
    courseId = courses.body[0].id;

    const t = await signup('Tutor');
    const tutorEmail = `${tag}_Tutor@peertute.test`;
    const reg = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t.token}`)
      .send({ universityId, defaultRate: 100, defaultHours: 2, courseIds: [courseId] })
      .expect(201);
    tutorId = reg.body.userId;
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      tutorId,
    ]);
    // The signup token's `isTutor` claim is fixed at issuance and tutor-registration doesn't
    // reissue it, so re-login to get a fresh token that reflects is_tutor=true.
    const relogin = await request(BASE)
      .post('/api/auth/login')
      .send({ email: tutorEmail, password })
      .expect(200);
    tutorToken = relogin.body.accessToken as string;

    // One confirmed booking, responded in 10 minutes. Backdated 10 days so it falls outside
    // a 7-day range window but inside 30d/90d/all — see the range=7d test below.
    await db.query(
      `INSERT INTO booking_session (student_id, tutor_id, course_id, status, created_at, confirmed_at, updated_at)
       VALUES ($1, $2, $3, 'confirmed', now() - interval '10 days', now() - interval '10 days' + interval '10 minutes', now())`,
      [studentId, tutorId, courseId],
    );
    // One declined booking, responded in 20 minutes. Also backdated 10 days.
    await db.query(
      `INSERT INTO booking_session (student_id, tutor_id, course_id, status, created_at, updated_at)
       VALUES ($1, $2, $3, 'declined', now() - interval '10 days', now() - interval '10 days' + interval '20 minutes')`,
      [studentId, tutorId, courseId],
    );
    // One still-pending request — excluded from the response-time average.
    await db.query(
      `INSERT INTO booking_session (student_id, tutor_id, course_id, status, created_at)
       VALUES ($1, $2, $3, 'requested', now())`,
      [studentId, tutorId, courseId],
    );
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  it('requires auth', () => request(BASE).get('/api/me/tutor-analytics').expect(401));

  it('rejects a student caller', () =>
    request(BASE)
      .get('/api/me/tutor-analytics')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(403));

  it('averages response time across confirmed and declined bookings only', () =>
    request(BASE)
      .get('/api/me/tutor-analytics?range=all')
      .set('Authorization', `Bearer ${tutorToken}`)
      .expect(200)
      .then((r) => {
        expect(r.body.respondedCount).toBe(2);
        expect(r.body.avgResponseTimeMinutes).toBe(15); // (10 + 20) / 2
      }));

  it('returns null response time and zero responded count when range excludes all data', () =>
    request(BASE)
      .get('/api/me/tutor-analytics?range=7d')
      .set('Authorization', `Bearer ${tutorToken}`)
      .expect(200)
      .then((r) => {
        expect(r.body.respondedCount).toBe(0);
        expect(r.body.avgResponseTimeMinutes).toBeNull();
      }));

  it('rejects an invalid range value', () =>
    request(BASE)
      .get('/api/me/tutor-analytics?range=bogus')
      .set('Authorization', `Bearer ${tutorToken}`)
      .expect(400));
});
```

- [ ] **Step 7: Run the test to verify it fails**

Run (with Postgres running and `cd api && npm run build && node dist/main.js` running in another terminal):
```bash
cd api && npm run test:e2e -- tutor-analytics
```
Expected: FAIL — `404` on `GET /api/me/tutor-analytics` (route doesn't exist yet) if Steps 1–5 weren't done first, or a compile error if they were but the module isn't registered. Since Steps 1–5 above are written before this step, the realistic expected failure at this point is none — the route should already work. If the test module was written correctly, skip ahead: this step exists to catch drafting mistakes, e.g. a typo in the SQL or a wrong URL.

- [ ] **Step 8: Fix any failures, then run again to confirm all pass**

Run: `cd api && npm run test:e2e -- tutor-analytics`
Expected: PASS — all 5 tests green.

- [ ] **Step 9: Commit**

```bash
git add api/src/analytics api/src/app.module.ts api/test/tutor-analytics.e2e-spec.ts
git commit -m "feat(api): add GET /api/me/tutor-analytics endpoint"
```

---

### Task 3: Instrument profile views on the tutor-detail endpoint

**Files:**
- Modify: `api/src/tutors/tutors.controller.ts`
- Modify: `api/src/tutors/tutors.service.ts`
- Modify: `api/src/tutors/tutors.module.ts`
- Test: `api/test/tutor-analytics.e2e-spec.ts` (append)

**Interfaces:**
- Consumes: `AnalyticsService.recordProfileView(tutorId: bigint, actorUserId: bigint): Promise<void>` (from Task 2).
- Produces: `TutorsService.getTutorDetail(id: string, viewerUserId: string)` — signature changes from single-arg to two-arg; no other consumer of `getTutorDetail` exists outside `TutorsController`.

- [ ] **Step 1: Append the failing e2e test**

Append to `api/test/tutor-analytics.e2e-spec.ts`, inside the existing `describe` block, after the last `it(...)`:
```ts
  it('records a profile view when viewed by another user, excludes self-views', async () => {
    const before = await request(BASE)
      .get('/api/me/tutor-analytics?range=all')
      .set('Authorization', `Bearer ${tutorToken}`)
      .expect(200);
    const startCount = before.body.profileViews;

    // Self-view: must not increment.
    await request(BASE)
      .get(`/api/tutors/${tutorId}`)
      .set('Authorization', `Bearer ${tutorToken}`)
      .expect(200);
    const afterSelf = await request(BASE)
      .get('/api/me/tutor-analytics?range=all')
      .set('Authorization', `Bearer ${tutorToken}`)
      .expect(200);
    expect(afterSelf.body.profileViews).toBe(startCount);

    // Other-user view: must increment by exactly one.
    await request(BASE)
      .get(`/api/tutors/${tutorId}`)
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    const afterOther = await request(BASE)
      .get('/api/me/tutor-analytics?range=all')
      .set('Authorization', `Bearer ${tutorToken}`)
      .expect(200);
    expect(afterOther.body.profileViews).toBe(startCount + 1);
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd api && npm run test:e2e -- tutor-analytics`
Expected: FAIL on the new test — `profileViews` doesn't change at all (instrumentation not wired yet).

- [ ] **Step 3: Update `TutorsModule` to import `AnalyticsModule`**

`api/src/tutors/tutors.module.ts`:
```ts
import { Module } from '@nestjs/common';
import { TutorsController } from './tutors.controller';
import { TutorsService } from './tutors.service';
import { AuthModule } from '../auth/auth.module';
import { AnalyticsModule } from '../analytics/analytics.module';

@Module({
  imports: [AuthModule, AnalyticsModule], // AuthModule for JwtAuthGuard, AnalyticsModule for view tracking
  controllers: [TutorsController],
  providers: [TutorsService],
})
export class TutorsModule {}
```

- [ ] **Step 4: Update `TutorsService` to accept a viewer and record the event**

In `api/src/tutors/tutors.service.ts`, add the import and constructor dependency:
```ts
import { AnalyticsService } from '../analytics/analytics.service';
```
```ts
  constructor(
    private readonly prisma: PrismaService,
    private readonly analytics: AnalyticsService,
  ) {}
```
Change the `getTutorDetail` signature and add the recording call right after the not-found check (still before the parallel `Promise.all` fetch, so a failed insert never blocks or races the response body):
```ts
  async getTutorDetail(id: string, viewerUserId: string) {
    const uid = toBigId(id);
    const tp = await this.prisma.tutor_profile.findUnique({
      where: { user_id: uid },
      include: {
        app_user: true,
        university: true,
        tutor_specialization: { include: { course: true }, orderBy: { course_id: 'asc' } },
      },
    });
    if (!tp || !tp.app_user.is_tutor || tp.app_user.is_banned) {
      throw new NotFoundException('Tutor not found');
    }

    const viewerId = toBigId(viewerUserId);
    if (viewerId !== uid) {
      // Best-effort: a logging failure must never break profile viewing.
      await this.analytics.recordProfileView(uid, viewerId).catch(() => undefined);
    }

    const [agg, reviews, occupiedSession] = await Promise.all([
```
(The rest of the method body — the `Promise.all` block and the return statement — is unchanged.)

- [ ] **Step 5: Update `TutorsController` to pass the viewer**

`api/src/tutors/tutors.controller.ts`:
```ts
import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { TutorsService } from './tutors.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { SearchTutorsDto } from './dto/search-tutors.dto';
import type { AuthUser } from '../auth/types';

@UseGuards(JwtAuthGuard)
@Controller('tutors')
export class TutorsController {
  constructor(private readonly tutors: TutorsService) {}

  // GET /api/tutors?courseId=&minRate=&maxRate=&universityId=&q=&availableOnly=&page=&pageSize=
  @Get()
  search(@Query() dto: SearchTutorsDto) {
    return this.tutors.search(dto);
  }

  @Get(':id')
  detail(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.tutors.getTutorDetail(id, user.userId);
  }
}
```

- [ ] **Step 6: Rebuild and restart the running server, then run the test**

Run: `cd api && npm run build` then restart `node dist/main.js` (kill the previous instance first).
Run: `cd api && npm run test:e2e -- tutor-analytics`
Expected: PASS — all 6 tests green (5 from Task 2 + this one).

- [ ] **Step 7: Run the full existing e2e suite to check for regressions**

Run: `cd api && npm run test:e2e`
Expected: PASS — in particular `tutors.e2e-spec.ts`'s existing detail tests still pass (the signature change is internal; the HTTP contract of `GET /api/tutors/:id` is unchanged).

- [ ] **Step 8: Commit**

```bash
git add api/src/tutors api/test/tutor-analytics.e2e-spec.ts
git commit -m "feat(api): record profile-view events on tutor detail, excluding self-views"
```

---

### Task 4: Flutter — API client method and model

**Files:**
- Modify: `app/lib/core/peer_api.dart`
- Create: `app/lib/features/tutor/tutor_analytics.dart`

**Interfaces:**
- Consumes: `ApiClient.get(String path)` (existing method on the `_api` field already wrapped by `PeerApi`, returns decoded JSON as `dynamic`).
- Produces: `class TutorAnalytics` with fields `profileViews, completedSessions, avgRating, reviewCount, avgResponseTimeMinutes (double?), respondedCount`, and `TutorAnalytics.fromJson(Map<String, dynamic>)`; `PeerApi.tutorAnalytics({String range = '30d'})` returning `Future<TutorAnalytics>`. Consumed by Task 5.

- [ ] **Step 1: Write the model file**

`app/lib/features/tutor/tutor_analytics.dart`:
```dart
class TutorAnalytics {
  final int profileViews;
  final int completedSessions;
  final double avgRating;
  final int reviewCount;
  final double? avgResponseTimeMinutes;
  final int respondedCount;

  const TutorAnalytics({
    required this.profileViews,
    required this.completedSessions,
    required this.avgRating,
    required this.reviewCount,
    required this.avgResponseTimeMinutes,
    required this.respondedCount,
  });

  factory TutorAnalytics.fromJson(Map<String, dynamic> json) {
    return TutorAnalytics(
      profileViews: json['profileViews'] as int,
      completedSessions: json['completedSessions'] as int,
      avgRating: (json['avgRating'] as num).toDouble(),
      reviewCount: json['reviewCount'] as int,
      avgResponseTimeMinutes: json['avgResponseTimeMinutes'] == null
          ? null
          : (json['avgResponseTimeMinutes'] as num).toDouble(),
      respondedCount: json['respondedCount'] as int,
    );
  }
}
```

- [ ] **Step 2: Add the API method to `PeerApi`**

In `app/lib/core/peer_api.dart`, add the import at the top:
```dart
import '../features/tutor/tutor_analytics.dart';
```
And add this method inside the `PeerApi` class (alongside the other tutor-facing methods):
```dart
  Future<TutorAnalytics> tutorAnalytics({String range = '30d'}) async {
    final json = await _api.get('/me/tutor-analytics?range=$range') as Map<String, dynamic>;
    return TutorAnalytics.fromJson(json);
  }
```

- [ ] **Step 3: Verify it compiles**

Run: `cd app && "C:\Users\Administrator\flutter\bin\flutter" analyze lib/core/peer_api.dart lib/features/tutor/tutor_analytics.dart`
Expected: `No issues found!`

- [ ] **Step 4: Commit**

```bash
git add app/lib/core/peer_api.dart app/lib/features/tutor/tutor_analytics.dart
git commit -m "feat(app): add tutor analytics API client method and model"
```

---

### Task 5: Flutter — Tutor Analytics screen

**Files:**
- Create: `app/lib/features/tutor/tutor_analytics_screen.dart`

**Interfaces:**
- Consumes: `PeerApi.tutorAnalytics({String range})` and `TutorAnalytics` (Task 4), `AppColors` (`app/lib/theme/app_theme.dart`), shared widgets `LoadingView`/`ErrorView` (`app/lib/shared/widgets.dart` — same widgets used by `tutor_home_screen.dart`).
- Produces: `class TutorAnalyticsScreen extends StatefulWidget` — a plain pushable screen with its own `Scaffold`, no constructor arguments. Consumed by Task 6.

- [ ] **Step 1: Write the screen**

`app/lib/features/tutor/tutor_analytics_screen.dart`:
```dart
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';
import 'tutor_analytics.dart';

class TutorAnalyticsScreen extends StatefulWidget {
  const TutorAnalyticsScreen({super.key});

  @override
  State<TutorAnalyticsScreen> createState() => _TutorAnalyticsScreenState();
}

class _TutorAnalyticsScreenState extends State<TutorAnalyticsScreen> {
  late final PeerApi _api = context.read<PeerApi>();
  String _range = '30d';
  bool _loading = true;
  String? _error;
  TutorAnalytics? _data;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await _api.tutorAnalytics(range: _range);
      setState(() {
        _data = data;
        _loading = false;
      });
    } catch (e) {
      setState(() {
        _error = e.toString();
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Analytics')),
      body: SafeArea(
        child: RefreshIndicator(
          onRefresh: _load,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              Center(
                child: SegmentedButton<String>(
                  style: SegmentedButton.styleFrom(
                    visualDensity: VisualDensity.compact,
                    textStyle: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                  ),
                  segments: const [
                    ButtonSegment(value: '7d', label: Text('7d')),
                    ButtonSegment(value: '30d', label: Text('30d')),
                    ButtonSegment(value: '90d', label: Text('90d')),
                    ButtonSegment(value: 'all', label: Text('All')),
                  ],
                  selected: {_range},
                  onSelectionChanged: (s) {
                    setState(() => _range = s.first);
                    _load();
                  },
                  showSelectedIcon: false,
                ),
              ),
              const SizedBox(height: 20),
              if (_loading) const LoadingView(),
              if (_error != null) ErrorView(message: _error!, onRetry: _load),
              if (!_loading && _error == null && _data != null) _buildStats(_data!),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildStats(TutorAnalytics data) {
    return GridView.count(
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      crossAxisCount: 2,
      mainAxisSpacing: 12,
      crossAxisSpacing: 12,
      childAspectRatio: 1.3,
      children: [
        _StatTile(label: 'Profile Views', value: '${data.profileViews}'),
        _StatTile(
          label: 'Avg. Response Time',
          value: data.respondedCount == 0
              ? 'No data yet'
              : '${data.avgResponseTimeMinutes!.toStringAsFixed(1)} min',
        ),
        _StatTile(label: 'Completed Sessions', value: '${data.completedSessions}'),
        _StatTile(
          label: 'Avg. Rating',
          value: data.reviewCount == 0 ? 'No ratings yet' : data.avgRating.toStringAsFixed(1),
          subtitle: data.reviewCount == 0 ? null : '${data.reviewCount} reviews',
        ),
      ],
    );
  }
}

class _StatTile extends StatelessWidget {
  final String label;
  final String value;
  final String? subtitle;

  const _StatTile({required this.label, required this.value, this.subtitle});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppColors.card,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppColors.line),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Text(
            label,
            style: TextStyle(fontSize: 12.5, color: AppColors.inkSoft, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 8),
          Text(
            value,
            style: TextStyle(fontSize: 20, color: AppColors.ink, fontWeight: FontWeight.w700),
          ),
          if (subtitle != null) ...[
            const SizedBox(height: 2),
            Text(subtitle!, style: TextStyle(fontSize: 11.5, color: AppColors.inkSoft)),
          ],
        ],
      ),
    );
  }
}
```

- [ ] **Step 2: Verify it compiles**

Run: `cd app && "C:\Users\Administrator\flutter\bin\flutter" analyze lib/features/tutor/tutor_analytics_screen.dart`
Expected: `No issues found!`. If `LoadingView`/`ErrorView` have a different constructor shape than assumed above (e.g. `ErrorView` not taking `onRetry`), fix the call site to match the actual widget in `app/lib/shared/widgets.dart` — read that file before fixing.

- [ ] **Step 3: Commit**

```bash
git add app/lib/features/tutor/tutor_analytics_screen.dart
git commit -m "feat(app): add tutor analytics screen"
```

---

### Task 6: Flutter — wire the nav entry point

**Files:**
- Modify: `app/lib/features/profile/profile_screen.dart`

**Interfaces:**
- Consumes: `TutorAnalyticsScreen` (Task 5).

- [ ] **Step 1: Add the nav entry**

In `app/lib/features/profile/profile_screen.dart`, inside the `if (user.isTutor)` block's "Tutoring" `Card`, add the import:
```dart
import 'tutor_analytics_screen.dart';
```
And add a third `ListTile` after the existing "Subscription" tile (following the exact pattern of the tile above it — a `Divider(height: 1)` then the `ListTile`):
```dart
                  const Divider(height: 1),
                  ListTile(
                    leading: Icon(Icons.insights_rounded, color: AppColors.teal),
                    title: const Text('Analytics'),
                    subtitle: const Text('Views, response time & ratings'),
                    trailing: const Icon(Icons.chevron_right_rounded),
                    onTap: () => Navigator.of(context).push(
                        MaterialPageRoute(builder: (_) => const TutorAnalyticsScreen())),
                  ),
```
Read the current file first to match indentation and confirm the exact `ListTile` styling used by the "Subscription" tile immediately above (icon, `leading`/`trailing` shape) so the new tile is visually consistent.

- [ ] **Step 2: Verify it compiles**

Run: `cd app && "C:\Users\Administrator\flutter\bin\flutter" analyze lib/features/profile/profile_screen.dart`
Expected: `No issues found!`

- [ ] **Step 3: Pixel-verify in the Browser pane**

Follow the "Flutter-web pixel-verification recipe" from `documentation/PROJECT_STATUS_2026-07-18.md`: fresh Browser-pane tab → resize to mobile → `flutter run -d web-server --release --web-port=<p>` → navigate → wait ~5s → reload once → wait again. Then:
1. Log in as a tutor account (or sign up + register as tutor if none exists in dev data).
2. Go to Profile → tap "Analytics".
3. Confirm the screen loads, shows four stat tiles, and the 7d/30d/90d/All segmented control switches data without error.
4. Toggle dark mode (per the existing theme feature) and confirm the stat tiles remain legible (no contrast regression, matching the two dark-mode bugs already caught by this project's manual-verification convention).

This is a real device check, not an automated test — record what you saw (screenshot or description) before calling this task done.

- [ ] **Step 4: Commit**

```bash
git add app/lib/features/profile/profile_screen.dart
git commit -m "feat(app): add Analytics entry to tutor profile menu"
```

---

## Final steps (after all tasks)

Per this project's convention, a final whole-branch review happens before merge (see `superpowers:subagent-driven-development`), covering:
- The `getTutorDetail` signature change doesn't break any other caller.
- The `recordProfileView` failure-swallowing (`.catch(() => undefined)`) doesn't hide a real bug — confirm a deliberately broken insert (e.g. temporarily wrong column name) still surfaces in server logs even though the HTTP response is unaffected.
- `Prisma.empty` in the raw SQL range clause behaves correctly for `range=all` (no `AND` clause silently breaking the query) — the e2e test in Task 2 Step 6 exercises this exact case.
- Full `cd api && npm run test:e2e` suite green, `cd app && flutter analyze` clean.
