# Student Budget Requests + Home Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a student budget-request marketplace (post a course/description/budget/deadline,
tutors browse and express interest, private per-tutor chat, manual close) and replace the empty
pre-course-selection state on both the student Find tab and tutor Home tab with a role-specific
activity dashboard, per `documentation/specs/2026-07-21-budget-requests-and-home-dashboard-design.md`.

**Architecture:** Three new tables (`tutoring_request`, `request_interest`, `request_message`) in
a new `api/src/tutoring-requests/` module, following the exact patterns established by
`api/src/group-sessions/` (raw-SQL browse query with eligibility conditions, a two-sided
participant-gated message table, `toBigId`/`CurrentUser`/`JwtAuthGuard` conventions). A new
lightweight `api/src/dashboard/` module adds one aggregated `GET /api/me/dashboard` endpoint for
the student side: it derives the student's own university server-side (from `student_profile`,
never trusting a client-supplied id for "my own" data) and composes its response by calling
`TutorsService.search()` and `GroupSessionsService.search()` internally for the "recommended
tutors" and "upcoming group sessions" cards (no raw-SQL duplication of those two queries), plus
two genuinely new lightweight SQL queries for "trending courses" and "testimonials". The tutor
side needs no new dashboard endpoint — it only gains one new "matching requests" section on the
already-existing `TutorHomeScreen`, which already independently fetches each section's own data.

**Tech Stack:** NestJS 11 + PostgreSQL 16 + Prisma 7 (queries-only) API; Flutter (provider +
go_router + http) app; raw SQL migrations in `db/migrations/` as schema source of truth.

## Global Constraints

- No counter-offer/rate-negotiation UI anywhere — all negotiation happens in the per-tutor chat
  thread, off the record. Do not add a "propose a rate" field or action.
- No automatic conversion of an interest into a real `booking_session` — booking still happens
  through the existing search/detail/booking flow, entirely unconnected to this feature's data
  model.
- No deadline-based auto-expiry. `tutoring_request.deadline` is informational/display only, same
  as `group_session.price_per_student` — never used in any WHERE clause that hides a request.
- No request editing after creation, no admin moderation surface for tutoring requests in V1.
- No new notification system (push or in-app) — everything here is pull-only, checked via the
  dashboard/messages screens, exactly like today's one-on-one messaging.
- No admin-curated testimonials — the testimonials card is genuine top-rated reviews pulled
  live from the `review` table, never a hand-curated/editable list.
- `request_message` is a new, standalone table — do not widen the existing one-on-one `message`
  table (hard-tied to a `booking_session` and its accept/decline/timer state machine, none of
  which applies before a booking exists) or the `group_message` table (scoped to a whole
  session's participant roster, not a single private thread).
- Every mutating endpoint that leads into another gated endpoint downstream must carry its own
  authorization/eligibility check, not rely on the downstream gate alone — this is the exact
  lesson from Group Sessions V1's final-review finding (the join endpoint originally trusted the
  review endpoint's status gate and that was a real bug). Apply this specifically to the
  interest-expression and messaging endpoints in this plan.

---

## Task 1: DB migration — tutoring_request, request_interest, request_message

**Files:**
- Create: `db/migrations/0014_tutoring_requests.sql`

**Interfaces:**
- Produces: three new tables consumed by every later backend task. Column names below are
  exact and must not be changed by later tasks.

- [ ] **Step 1: Write the migration**

```sql
-- PeerTute — Student budget requests + tutor matching (V1)
-- PostgreSQL 14+ · depends on 0001_init.sql
--
-- Students post a course/description/budget/deadline; tutors who teach that course at the
-- same university browse and express interest; each interested tutor gets a private chat
-- thread with the student (a new table, not a widened `message` or `group_message` — see
-- documentation/specs/2026-07-21-budget-requests-and-home-dashboard-design.md). No payment
-- tracking, no auto-booking-conversion, no deadline enforcement, no editing.

BEGIN;

CREATE TABLE tutoring_request (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    student_id   BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    course_id    BIGINT NOT NULL REFERENCES course(id),
    description  TEXT NOT NULL,
    budget_zmw   NUMERIC(10,2) NOT NULL CHECK (budget_zmw >= 0),
    deadline     DATE NULL,
    closed_at    TIMESTAMPTZ NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_tutoringrequest_student ON tutoring_request(student_id);
CREATE INDEX idx_tutoringrequest_course_open ON tutoring_request(course_id) WHERE closed_at IS NULL;

CREATE TABLE request_interest (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_id   BIGINT NOT NULL REFERENCES tutoring_request(id) ON DELETE CASCADE,
    tutor_id     BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (request_id, tutor_id)
);

CREATE INDEX idx_requestinterest_tutor ON request_interest(tutor_id);

CREATE TABLE request_message (
    id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_interest_id  BIGINT NOT NULL REFERENCES request_interest(id) ON DELETE CASCADE,
    sender_id            BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    body                 TEXT NOT NULL,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_requestmessage_interest ON request_message(request_interest_id);

COMMIT;
```

- [ ] **Step 2: Apply the migration and regenerate Prisma**

```bash
cd db && npm run migrate
cd ../api && npm run db:pull && npm run db:gen
```

Expected: migration applies cleanly (no errors), `schema.prisma` picks up `tutoring_request`,
`request_interest`, `request_message` models. Confirm the generated relation names by reading
`api/src/generated/prisma/schema.prisma` (or the client's `.d.ts`) after `db:gen` — each of
these three tables has at most one FK to `app_user` per table, so Prisma should name that
relation plainly `app_user` (not the disambiguated `app_user_..._idToapp_user` form the
existing `review` table needs for its two FKs to `app_user`). If Prisma names it differently,
use whatever it actually generated in every later task — do not assume the name in this step
overrides the generator's real output.

- [ ] **Step 3: Commit**

```bash
git add db/migrations/0014_tutoring_requests.sql api/src/generated/prisma
git commit -m "feat(db): add tutoring_request, request_interest, request_message tables"
```

(If `api/src/generated/prisma` is gitignored in this repo, as it was for the Group Sessions V1
migration, omit it from the `git add` — check `git status` first and only add what it reports
as untracked/modified and not already ignored.)

---

## Task 2: Backend — create/close/mine endpoints (student side)

**Files:**
- Create: `api/src/tutoring-requests/dto/create-tutoring-request.dto.ts`
- Create: `api/src/tutoring-requests/dto/list-my-tutoring-requests.dto.ts`
- Create: `api/src/tutoring-requests/tutoring-requests.service.ts`
- Create: `api/src/tutoring-requests/tutoring-requests.controller.ts`
- Create: `api/src/tutoring-requests/tutoring-requests.module.ts`
- Modify: `api/src/app.module.ts` (register the new module)
- Test: `api/test/tutoring-requests.e2e-spec.ts`

**Interfaces:**
- Produces: `TutoringRequestsService.createRequest(studentId, dto)`,
  `.listMine(studentId, dto)`, `.closeRequest(studentId, requestId)` — consumed directly by this
  task's own controller, and the response shape (below) is consumed by Task 8's Flutter request
  detail screen.
- Response shape for a single request (used by `create`, `listMine`, and reused in Task 3/4):
  ```
  {
    id: string,
    course: { id: string, code: string, title: string },
    description: string,
    budgetZmw: number,
    deadline: string | null,        // "YYYY-MM-DD" or null
    closedAt: string | null,        // ISO datetime or null
    createdAt: string,
    interestedTutors: [{ interestId: string, tutor: { id: string, name: string, averageRating: number, reviewCount: number } }]
  }
  ```

- [ ] **Step 1: Write the create DTO**

```typescript
// api/src/tutoring-requests/dto/create-tutoring-request.dto.ts
import { Type } from 'class-transformer';
import { IsDateString, IsNumber, IsNumberString, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class CreateTutoringRequestDto {
  @IsNumberString()
  courseId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  description!: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000)
  budgetZmw!: number;

  @IsOptional()
  @IsDateString({ strict: true })
  deadline?: string;
}
```

- [ ] **Step 2: Write the list-mine DTO**

```typescript
// api/src/tutoring-requests/dto/list-my-tutoring-requests.dto.ts
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class ListMyTutoringRequestsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 20;
}
```

- [ ] **Step 3: Write the service**

```typescript
// api/src/tutoring-requests/tutoring-requests.service.ts
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { toBigId } from '../common/ids';
import { CreateTutoringRequestDto } from './dto/create-tutoring-request.dto';
import { ListMyTutoringRequestsDto } from './dto/list-my-tutoring-requests.dto';

const requestInclude = {
  course: true,
  request_interest: {
    include: { app_user: { select: { id: true, name: true } } },
    orderBy: { created_at: 'asc' as const },
  },
} as const;

@Injectable()
export class TutoringRequestsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Create a budget request. Any authenticated student; no course-teaching restriction
   *  (unlike tutor-side group-session creation) — a student may need help in any course. */
  async createRequest(studentId: string, dto: CreateTutoringRequestDto) {
    const uid = toBigId(studentId);
    const courseId = toBigId(dto.courseId, 'courseId');
    const created = await this.prisma.tutoring_request.create({
      data: {
        student_id: uid,
        course_id: courseId,
        description: dto.description,
        budget_zmw: dto.budgetZmw,
        deadline: dto.deadline ? new Date(dto.deadline) : null,
      },
      include: requestInclude,
    });
    return this.mapRequest(created);
  }

  /** The student's own requests (open and closed), each with its interested-tutor list. */
  async listMine(studentId: string, dto: ListMyTutoringRequestsDto) {
    const uid = toBigId(studentId);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.tutoring_request.count({ where: { student_id: uid } }),
      this.prisma.tutoring_request.findMany({
        where: { student_id: uid },
        include: requestInclude,
        orderBy: { created_at: 'desc' },
        skip: (dto.page - 1) * dto.pageSize,
        take: dto.pageSize,
      }),
    ]);
    return {
      items: rows.map((r) => this.mapRequestWithAvgRating(r)),
      page: dto.page,
      pageSize: dto.pageSize,
      total,
    };
  }

  /** Close a request (owner-only, idempotent — closing an already-closed request just
   *  re-confirms closed_at rather than erroring, matching the "no error on repeat benign
   *  action" pattern used elsewhere in this codebase). */
  async closeRequest(studentId: string, requestId: string) {
    const uid = toBigId(studentId);
    const rid = toBigId(requestId, 'requestId');
    const existing = await this.prisma.tutoring_request.findUnique({ where: { id: rid } });
    if (!existing) {
      throw new NotFoundException('Request not found');
    }
    if (existing.student_id !== uid) {
      throw new ForbiddenException('Not your request');
    }
    const updated = await this.prisma.tutoring_request.update({
      where: { id: rid },
      data: { closed_at: existing.closed_at ?? new Date() },
      include: requestInclude,
    });
    return this.mapRequestWithAvgRating(updated);
  }

  /** Fetches average rating/review count for the interested tutors on one request — a
   *  small N+1-shaped helper kept simple since a request realistically has few interested
   *  tutors; consistent with how group-session detail computes a single tutor's aggregate. */
  private async mapRequestWithAvgRating(
    r: Parameters<typeof this.mapRequest>[0],
  ): Promise<ReturnType<typeof this.mapRequest>> {
    const base = this.mapRequest(r);
    const tutorIds = base.interestedTutors.map((it) => BigInt(it.tutor.id));
    if (tutorIds.length === 0) return base;
    const aggs = await this.prisma.review.groupBy({
      by: ['target_id'],
      where: { target_id: { in: tutorIds } },
      _avg: { rating: true },
      _count: { _all: true },
    });
    const byTutor = new Map(aggs.map((a) => [a.target_id.toString(), a]));
    return {
      ...base,
      interestedTutors: base.interestedTutors.map((it) => {
        const agg = byTutor.get(it.tutor.id);
        return {
          ...it,
          tutor: {
            ...it.tutor,
            averageRating: agg?._avg.rating == null ? 0 : Math.round(Number(agg._avg.rating) * 100) / 100,
            reviewCount: agg?._count._all ?? 0,
          },
        };
      }),
    };
  }

  private mapRequest(r: {
    id: bigint;
    course: { id: bigint; code: string; title: string };
    description: string;
    budget_zmw: unknown;
    deadline: Date | null;
    closed_at: Date | null;
    created_at: Date;
    request_interest: { id: bigint; app_user: { id: bigint; name: string } }[];
  }) {
    return {
      id: r.id.toString(),
      course: { id: r.course.id.toString(), code: r.course.code, title: r.course.title },
      description: r.description,
      budgetZmw: Number(r.budget_zmw),
      deadline: r.deadline ? r.deadline.toISOString().slice(0, 10) : null,
      closedAt: r.closed_at ? r.closed_at.toISOString() : null,
      createdAt: r.created_at.toISOString(),
      interestedTutors: r.request_interest.map((ri) => ({
        interestId: ri.id.toString(),
        tutor: { id: ri.app_user.id.toString(), name: ri.app_user.name, averageRating: 0, reviewCount: 0 },
      })),
    };
  }
}
```

- [ ] **Step 4: Write the controller**

```typescript
// api/src/tutoring-requests/tutoring-requests.controller.ts
import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { TutoringRequestsService } from './tutoring-requests.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { CreateTutoringRequestDto } from './dto/create-tutoring-request.dto';
import { ListMyTutoringRequestsDto } from './dto/list-my-tutoring-requests.dto';
import type { AuthUser } from '../auth/types';

@UseGuards(JwtAuthGuard)
@Controller('tutoring-requests')
export class TutoringRequestsController {
  constructor(private readonly requests: TutoringRequestsService) {}

  @Post()
  @HttpCode(201)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateTutoringRequestDto) {
    return this.requests.createRequest(user.userId, dto);
  }

  @Get('mine')
  mine(@CurrentUser() user: AuthUser, @Query() dto: ListMyTutoringRequestsDto) {
    return this.requests.listMine(user.userId, dto);
  }

  @Patch(':id/close')
  close(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.requests.closeRequest(user.userId, id);
  }
}
```

Note: `mine` must stay registered before any later task adds a `:id`-shaped route on this same
controller (e.g. a future `GET :id` detail route), exactly as `group-sessions.controller.ts`'s
`mine` precedes its `:id` route — this task does not add a `:id` detail GET, but Task 3/4 will
add more routes to this same controller, so keep this ordering rule in mind when editing it.

- [ ] **Step 5: Write the module and register it**

```typescript
// api/src/tutoring-requests/tutoring-requests.module.ts
import { Module } from '@nestjs/common';
import { TutoringRequestsController } from './tutoring-requests.controller';
import { TutoringRequestsService } from './tutoring-requests.service';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule],
  controllers: [TutoringRequestsController],
  providers: [TutoringRequestsService],
  exports: [TutoringRequestsService],
})
export class TutoringRequestsModule {}
```

In `api/src/app.module.ts`, add the import and register `TutoringRequestsModule` in the
`imports` array (alongside `GroupSessionsModule`).

- [ ] **Step 6: Write the e2e test**

```typescript
// api/test/tutoring-requests.e2e-spec.ts
import request from 'supertest';
import { Client } from 'pg';

const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL = process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';
const password = 'SuperSecret123';
const tag = `reqcrud_${Date.now()}`;

describe('Tutoring requests — create/mine/close (e2e)', () => {
  let db: Client;
  let studentTok: string;
  let courseId: string;

  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${name}@peertute.test`, password, name, phone: '+260970005000' })
      .expect(201);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();
    const s = await signup('Student');
    studentTok = s.token;
    const bearer = { Authorization: `Bearer ${studentTok}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    const schools = await request(BASE).get(`/api/universities/${unis.body[0].id}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    courseId = courses.body[0].id;
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  const auth = (tok: string) => ({ Authorization: `Bearer ${tok}` });

  it('requires auth', () => request(BASE).post('/api/tutoring-requests').send({}).expect(401));

  it('creates a request and returns it in mine', async () => {
    const created = await request(BASE)
      .post('/api/tutoring-requests')
      .set(auth(studentTok))
      .send({ courseId, description: 'Need help before Friday', budgetZmw: 80, deadline: '2030-01-01' })
      .expect(201);
    expect(created.body.budgetZmw).toBe(80);
    expect(created.body.deadline).toBe('2030-01-01');
    expect(created.body.closedAt).toBeNull();
    expect(created.body.interestedTutors).toEqual([]);

    const mine = await request(BASE).get('/api/tutoring-requests/mine').set(auth(studentTok)).expect(200);
    expect(mine.body.items.some((r: { id: string }) => r.id === created.body.id)).toBe(true);
  });

  it('creates a request with no deadline (optional field)', async () => {
    const created = await request(BASE)
      .post('/api/tutoring-requests')
      .set(auth(studentTok))
      .send({ courseId, description: 'Any time works', budgetZmw: 50 })
      .expect(201);
    expect(created.body.deadline).toBeNull();
  });

  it('closes a request (owner-only) and it stays visible in mine with closedAt set', async () => {
    const created = await request(BASE)
      .post('/api/tutoring-requests')
      .set(auth(studentTok))
      .send({ courseId, description: 'To be closed', budgetZmw: 60 })
      .expect(201);

    const other = await signup('Other');
    await request(BASE)
      .patch(`/api/tutoring-requests/${created.body.id}/close`)
      .set(auth(other.token))
      .expect(403);

    const closed = await request(BASE)
      .patch(`/api/tutoring-requests/${created.body.id}/close`)
      .set(auth(studentTok))
      .expect(200);
    expect(closed.body.closedAt).not.toBeNull();

    const mine = await request(BASE).get('/api/tutoring-requests/mine').set(auth(studentTok)).expect(200);
    const found = mine.body.items.find((r: { id: string }) => r.id === created.body.id);
    expect(found.closedAt).not.toBeNull();
  });

  it('closing an unknown request 404s', () =>
    request(BASE).patch('/api/tutoring-requests/999999999/close').set(auth(studentTok)).expect(404));
});
```

- [ ] **Step 7: Build, apply migration if not already done, start the server, run the test**

```bash
cd api && npm run build
node dist/main.js &
npx jest --config ./test/jest-e2e.json test/tutoring-requests.e2e-spec.ts
```

Expected: all tests in this file pass.

- [ ] **Step 8: Commit**

```bash
git add api/src/tutoring-requests api/src/app.module.ts api/test/tutoring-requests.e2e-spec.ts
git commit -m "feat(api): add tutoring request create/mine/close endpoints"
```

---

## Task 3: Backend — matching + express-interest endpoints (tutor side)

**Files:**
- Create: `api/src/tutoring-requests/dto/search-tutoring-requests.dto.ts`
- Modify: `api/src/tutoring-requests/tutoring-requests.service.ts`
- Modify: `api/src/tutoring-requests/tutoring-requests.controller.ts`
- Modify: `api/test/tutoring-requests.e2e-spec.ts`

**Interfaces:**
- Consumes: `requestInclude`/`mapRequest`/`mapRequestWithAvgRating` from Task 2 (same file).
- Produces: `TutoringRequestsService.matching(tutorId, dto)`, `.expressInterest(tutorId, requestId)`
  — consumed by Task 4 (messaging, needs to resolve a `request_interest` row) and Task 9
  (Flutter tutor dashboard section).

- [ ] **Step 1: Write the search DTO**

```typescript
// api/src/tutoring-requests/dto/search-tutoring-requests.dto.ts
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class SearchTutoringRequestsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 20;
}
```

No filters beyond pagination — matching is always scoped to "this tutor's own courses at this
tutor's own university," derived server-side, never client-supplied (same reasoning as the
dashboard's own-university derivation).

- [ ] **Step 2: Add `matching` and `expressInterest` to the service**

Add these imports to the top of `tutoring-requests.service.ts` (alongside the existing ones):

```typescript
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, verification_status } from '../generated/prisma/client';
import { SearchTutoringRequestsDto } from './dto/search-tutoring-requests.dto';
```

Add these methods to the `TutoringRequestsService` class:

```typescript
  /** Open requests matching this tutor's own taught courses, at this tutor's own
   *  university — same course-teaching + same-university + approved/subscribed eligibility
   *  pattern as group-session creation. Each row is flagged with whether this tutor has
   *  already expressed interest, so the tutor can jump back into an existing thread rather
   *  than the request disappearing from their feed. */
  async matching(tutorId: string, dto: SearchTutoringRequestsDto) {
    const tid = toBigId(tutorId);
    const tp = await this.prisma.tutor_profile.findUnique({
      where: { user_id: tid },
      select: { verification_state: true, subscription_state: true, university_id: true },
    });
    if (
      !tp ||
      tp.verification_state !== verification_status.approved ||
      !['trial', 'active', 'grace'].includes(tp.subscription_state) ||
      tp.university_id == null
    ) {
      return { items: [], page: dto.page, pageSize: dto.pageSize, total: 0 };
    }

    const rows = await this.prisma.$queryRaw<
      { id: bigint; total_count: number; already_interested: boolean }[]
    >(Prisma.sql`
      SELECT tr.id, COUNT(*) OVER()::int AS total_count,
        EXISTS (
          SELECT 1 FROM request_interest ri2 WHERE ri2.request_id = tr.id AND ri2.tutor_id = ${tid}
        ) AS already_interested
      FROM tutoring_request tr
      JOIN app_user su ON su.id = tr.student_id
      JOIN student_profile sp ON sp.user_id = tr.student_id
      JOIN tutor_specialization ts ON ts.course_id = tr.course_id AND ts.tutor_id = ${tid}
      WHERE tr.closed_at IS NULL
        AND sp.university_id = ${tp.university_id}
      ORDER BY tr.created_at DESC
      LIMIT ${dto.pageSize} OFFSET ${(dto.page - 1) * dto.pageSize}
    `);

    if (rows.length === 0) {
      return { items: [], page: dto.page, pageSize: dto.pageSize, total: 0 };
    }
    const full = await this.prisma.tutoring_request.findMany({
      where: { id: { in: rows.map((r) => r.id) } },
      include: requestInclude,
    });
    const byId = new Map(full.map((r) => [r.id, r]));
    const alreadyInterestedById = new Map(rows.map((r) => [r.id.toString(), r.already_interested]));

    return {
      items: rows.map((r) => {
        const full = byId.get(r.id)!;
        const mapped = this.mapRequest(full);
        return { ...mapped, alreadyInterested: alreadyInterestedById.get(mapped.id) ?? false };
      }),
      page: dto.page,
      pageSize: dto.pageSize,
      total: rows[0].total_count,
    };
  }

  /** Express interest in an open request (tutor). Own status gate here (open, tutor
   *  teaches the course, same university) — do NOT rely solely on the `matching` browse
   *  query already filtering to eligible rows, since a stale client could call this
   *  directly with an ineligible/closed request id. This mirrors the lesson from Group
   *  Sessions V1's join-endpoint gap: every mutating endpoint gates itself. */
  async expressInterest(tutorId: string, requestId: string) {
    const tid = toBigId(tutorId);
    const rid = toBigId(requestId, 'requestId');

    // tutoring_request has no direct Prisma relation to student_profile (both are keyed off
    // app_user.id independently) — the student's university is looked up separately below.
    const request = await this.prisma.tutoring_request.findUnique({ where: { id: rid } });
    if (!request) {
      throw new NotFoundException('Request not found');
    }
    if (request.closed_at != null) {
      throw new ConflictException('This request is closed');
    }
    const tp = await this.prisma.tutor_profile.findUnique({
      where: { user_id: tid },
      select: { verification_state: true, subscription_state: true, university_id: true },
    });
    if (!tp || tp.verification_state !== verification_status.approved || !['trial', 'active', 'grace'].includes(tp.subscription_state)) {
      throw new ForbiddenException('Only an approved, active tutor can express interest');
    }
    const teaches = await this.prisma.tutor_specialization.findUnique({
      where: { tutor_id_course_id: { tutor_id: tid, course_id: request.course_id } },
    });
    if (!teaches) {
      throw new BadRequestException('You do not teach this course');
    }
    const sp = await this.prisma.student_profile.findUnique({
      where: { user_id: request.student_id },
      select: { university_id: true },
    });
    if (!sp || sp.university_id == null || sp.university_id !== tp.university_id) {
      throw new BadRequestException('This request is not at your university');
    }

    try {
      const created = await this.prisma.request_interest.create({
        data: { request_id: rid, tutor_id: tid },
      });
      return { interestId: created.id.toString(), requestId: rid.toString() };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await this.prisma.request_interest.findUnique({
          where: { request_id_tutor_id: { request_id: rid, tutor_id: tid } },
        });
        return { interestId: existing!.id.toString(), requestId: rid.toString() };
      }
      throw err;
    }
  }
```


- [ ] **Step 3: Add routes to the controller**

Add to `tutoring-requests.controller.ts` (import `SearchTutoringRequestsDto` at the top):

```typescript
  @Get('matching')
  matching(@CurrentUser() user: AuthUser, @Query() dto: SearchTutoringRequestsDto) {
    return this.requests.matching(user.userId, dto);
  }

  @Post(':id/interest')
  @HttpCode(201)
  expressInterest(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.requests.expressInterest(user.userId, id);
  }
```

Route order note: `mine` and `matching` are both static segments and must stay registered
before this controller ever gains a `:id`-shaped GET route (it doesn't yet, but keep this in
mind — same rule as `group-sessions.controller.ts`).

- [ ] **Step 4: Add e2e tests**

Append to `api/test/tutoring-requests.e2e-spec.ts`, inside a new `describe` block in the same
file (reuse the file's existing `signup`/`db`/`auth` helpers from Task 2 — do not redefine
them):

```typescript
describe('Tutoring requests — matching + express interest (e2e)', () => {
  let db: Client;
  let studentTok: string;
  let tutorTok: string;
  let otherCourseTutorTok: string;
  let courseId: string;
  let otherCourseId: string;
  let universityId: string;

  const signup2 = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}2_${name}@peertute.test`, password, name, phone: '+260970006000' })
      .expect(201);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const s = await signup2('Student');
    studentTok = s.token;
    const bearer = { Authorization: `Bearer ${studentTok}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    universityId = unis.body[0].id;
    const schools = await request(BASE).get(`/api/universities/${universityId}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    courseId = courses.body[0].id;
    otherCourseId = courses.body[1]?.id ?? courses.body[0].id;

    const t = await signup2('Tutor');
    tutorTok = t.token;
    const reg = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseId] })
      .expect(201);
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [reg.body.userId]);

    const t2 = await signup2('OtherCourseTutor');
    otherCourseTutorTok = t2.token;
    const reg2 = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t2.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [otherCourseId] })
      .expect(201);
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [reg2.body.userId]);
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}2_%`]);
    await db.end();
  });

  const auth = (tok: string) => ({ Authorization: `Bearer ${tok}` });

  it('matching only shows requests for courses the tutor teaches, at their own university', async () => {
    const created = await request(BASE)
      .post('/api/tutoring-requests')
      .set(auth(studentTok))
      .send({ courseId, description: 'Matching test', budgetZmw: 70 })
      .expect(201);

    const matches = await request(BASE).get('/api/tutoring-requests/matching').set(auth(tutorTok)).expect(200);
    expect(matches.body.items.some((r: { id: string }) => r.id === created.body.id)).toBe(true);

    if (otherCourseId !== courseId) {
      const noMatch = await request(BASE).get('/api/tutoring-requests/matching').set(auth(otherCourseTutorTok)).expect(200);
      expect(noMatch.body.items.some((r: { id: string }) => r.id === created.body.id)).toBe(false);
    }
  });

  it('expresses interest, is idempotent, and closed requests are rejected', async () => {
    const created = await request(BASE)
      .post('/api/tutoring-requests')
      .set(auth(studentTok))
      .send({ courseId, description: 'Interest test', budgetZmw: 70 })
      .expect(201);

    const first = await request(BASE).post(`/api/tutoring-requests/${created.body.id}/interest`).set(auth(tutorTok)).expect(201);
    const second = await request(BASE).post(`/api/tutoring-requests/${created.body.id}/interest`).set(auth(tutorTok)).expect(201);
    expect(second.body.interestId).toBe(first.body.interestId);

    await request(BASE).patch(`/api/tutoring-requests/${created.body.id}/close`).set(auth(studentTok)).expect(200);
    await request(BASE).post(`/api/tutoring-requests/${created.body.id}/interest`).set(auth(otherCourseTutorTok)).expect(409);
  });

  it('rejects interest from a tutor who does not teach the course', async () => {
    if (otherCourseId === courseId) return; // only one course seeded in this environment
    const created = await request(BASE)
      .post('/api/tutoring-requests')
      .set(auth(studentTok))
      .send({ courseId, description: 'Course mismatch test', budgetZmw: 70 })
      .expect(201);
    await request(BASE).post(`/api/tutoring-requests/${created.body.id}/interest`).set(auth(otherCourseTutorTok)).expect(400);
  });
});
```

- [ ] **Step 5: Rebuild, restart the server, run the tests**

```bash
cd api && npm run build
# restart the running node dist/main.js process so it picks up the new build
npx jest --config ./test/jest-e2e.json test/tutoring-requests.e2e-spec.ts
```

Expected: all tests (Task 2's + this task's) pass.

- [ ] **Step 6: Commit**

```bash
git add api/src/tutoring-requests api/test/tutoring-requests.e2e-spec.ts
git commit -m "feat(api): add tutoring request matching + express-interest endpoints"
```

---

## Task 4: Backend — interest messaging (two-sided gate)

**Files:**
- Create: `api/src/tutoring-requests/dto/send-request-message.dto.ts`
- Modify: `api/src/tutoring-requests/tutoring-requests.service.ts`
- Modify: `api/src/tutoring-requests/tutoring-requests.controller.ts`
- Modify: `api/test/tutoring-requests.e2e-spec.ts`

**Interfaces:**
- Consumes: `request_interest` rows from Task 3.
- Produces: `TutoringRequestsService.sendRequestMessage(userId, interestId, dto)`,
  `.listRequestMessages(userId, interestId)` — consumed by Task 8's Flutter chat screen.

- [ ] **Step 1: Write the DTO**

```typescript
// api/src/tutoring-requests/dto/send-request-message.dto.ts
import { IsString, MaxLength, MinLength } from 'class-validator';

export class SendRequestMessageDto {
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body!: string;
}
```

- [ ] **Step 2: Add messaging methods to the service**

Add to `tutoring-requests.service.ts`:

```typescript
  /** Post a message on one interest's private thread. Sender must be either the request's
   *  student or that specific interest's tutor — a *different* interested tutor on the
   *  same request must be rejected (this is the whole reason request_message is scoped by
   *  request_interest_id rather than request_id). */
  async sendRequestMessage(userId: string, interestId: string, dto: SendRequestMessageDto) {
    const uid = toBigId(userId);
    const iid = toBigId(interestId, 'interestId');
    await this.assertRequestMessageParticipant(uid, iid);

    const message = await this.prisma.request_message.create({
      data: { request_interest_id: iid, sender_id: uid, body: dto.body },
      include: { app_user: { select: { id: true, name: true } } },
    });
    return this.mapRequestMessage(message);
  }

  /** List one interest's thread, chronological (ascending). Same two-sided gate as send. */
  async listRequestMessages(userId: string, interestId: string) {
    const uid = toBigId(userId);
    const iid = toBigId(interestId, 'interestId');
    await this.assertRequestMessageParticipant(uid, iid);

    const rows = await this.prisma.request_message.findMany({
      where: { request_interest_id: iid },
      orderBy: { id: 'asc' },
      include: { app_user: { select: { id: true, name: true } } },
    });
    return { items: rows.map((m) => this.mapRequestMessage(m)) };
  }

  private async assertRequestMessageParticipant(userId: bigint, interestId: bigint) {
    const interest = await this.prisma.request_interest.findUnique({
      where: { id: interestId },
      include: { tutoring_request: { select: { student_id: true } } },
    });
    if (!interest) {
      throw new NotFoundException('Thread not found');
    }
    if (interest.tutor_id === userId || interest.tutoring_request.student_id === userId) return;
    throw new ForbiddenException('You are not part of this conversation');
  }

  private mapRequestMessage(m: {
    id: bigint;
    request_interest_id: bigint;
    sender_id: bigint;
    body: string;
    created_at: Date;
    app_user: { id: bigint; name: string };
  }) {
    return {
      id: m.id.toString(),
      interestId: m.request_interest_id.toString(),
      senderId: m.sender_id.toString(),
      senderName: m.app_user.name,
      body: m.body,
      createdAt: m.created_at.toISOString(),
    };
  }
```

Add `import { SendRequestMessageDto } from './dto/send-request-message.dto';` to the top of the
service file.

- [ ] **Step 3: Add routes to the controller**

```typescript
  @Post('interests/:interestId/messages')
  @HttpCode(201)
  sendMessage(
    @CurrentUser() user: AuthUser,
    @Param('interestId') interestId: string,
    @Body() dto: SendRequestMessageDto,
  ) {
    return this.requests.sendRequestMessage(user.userId, interestId, dto);
  }

  @Get('interests/:interestId/messages')
  listMessages(@CurrentUser() user: AuthUser, @Param('interestId') interestId: string) {
    return this.requests.listRequestMessages(user.userId, interestId);
  }
```

Import `SendRequestMessageDto` at the top of the controller file.

- [ ] **Step 4: Add e2e tests**

Append a new `describe` block to `api/test/tutoring-requests.e2e-spec.ts` (reuse existing
helpers):

```typescript
describe('Tutoring requests — interest messaging (e2e)', () => {
  let db: Client;
  let studentTok: string;
  let tutorTok: string;
  let otherTutorTok: string;
  let courseId: string;
  let universityId: string;
  let interestId: string;

  const signup3 = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}3_${name}@peertute.test`, password, name, phone: '+260970007000' })
      .expect(201);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const s = await signup3('Student');
    studentTok = s.token;
    const bearer = { Authorization: `Bearer ${studentTok}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    universityId = unis.body[0].id;
    const schools = await request(BASE).get(`/api/universities/${universityId}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    courseId = courses.body[0].id;

    const t = await signup3('Tutor');
    tutorTok = t.token;
    const reg = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseId] })
      .expect(201);
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [reg.body.userId]);

    const t2 = await signup3('OtherTutor');
    otherTutorTok = t2.token;
    const reg2 = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t2.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseId] })
      .expect(201);
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [reg2.body.userId]);

    const req = await request(BASE)
      .post('/api/tutoring-requests')
      .set(bearer)
      .send({ courseId, description: 'Messaging test', budgetZmw: 70 })
      .expect(201);
    const interest = await request(BASE)
      .post(`/api/tutoring-requests/${req.body.id}/interest`)
      .set('Authorization', `Bearer ${tutorTok}`)
      .expect(201);
    interestId = interest.body.interestId;
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}3_%`]);
    await db.end();
  });

  const auth = (tok: string) => ({ Authorization: `Bearer ${tok}` });

  it('student and the interested tutor can both send and read; a different tutor cannot', async () => {
    await request(BASE)
      .post(`/api/tutoring-requests/interests/${interestId}/messages`)
      .set(auth(studentTok))
      .send({ body: 'Hi, when are you free?' })
      .expect(201);
    await request(BASE)
      .post(`/api/tutoring-requests/interests/${interestId}/messages`)
      .set(auth(tutorTok))
      .send({ body: 'Tomorrow at 2pm works' })
      .expect(201);

    const list = await request(BASE)
      .get(`/api/tutoring-requests/interests/${interestId}/messages`)
      .set(auth(studentTok))
      .expect(200);
    expect(list.body.items.length).toBe(2);

    await request(BASE)
      .post(`/api/tutoring-requests/interests/${interestId}/messages`)
      .set(auth(otherTutorTok))
      .send({ body: 'Can I jump in?' })
      .expect(403);
    await request(BASE)
      .get(`/api/tutoring-requests/interests/${interestId}/messages`)
      .set(auth(otherTutorTok))
      .expect(403);
  });

  it('unknown interest id 404s', () =>
    request(BASE)
      .get('/api/tutoring-requests/interests/999999999/messages')
      .set(auth(studentTok))
      .expect(404));
});
```

- [ ] **Step 5: Rebuild, restart the server, run the tests**

```bash
cd api && npm run build
npx jest --config ./test/jest-e2e.json test/tutoring-requests.e2e-spec.ts
```

Expected: all tests in the file pass (Tasks 2, 3, and 4's `describe` blocks).

- [ ] **Step 6: Commit**

```bash
git add api/src/tutoring-requests api/test/tutoring-requests.e2e-spec.ts
git commit -m "feat(api): add tutoring request interest messaging"
```

---

## Task 5: Backend — student dashboard aggregated endpoint

**Files:**
- Create: `api/src/dashboard/dashboard.service.ts`
- Create: `api/src/dashboard/dashboard.controller.ts`
- Create: `api/src/dashboard/dashboard.module.ts`
- Modify: `api/src/app.module.ts`
- Test: `api/test/dashboard.e2e-spec.ts`

**Interfaces:**
- Consumes: `TutorsService.search()` (`api/src/tutors/tutors.service.ts`, already exists —
  accepts a `SearchTutorsDto`-shaped object; call it with `{ universityId, page: 1, pageSize: 5 }`
  and all other optional fields omitted) and `GroupSessionsService.search()`
  (`api/src/group-sessions/group-sessions.service.ts`, already exists — call it with
  `{ universityId, page: 1, pageSize: 5 }`).
- Produces the response shape consumed by Task 6/7's Flutter dashboard widget:
  ```
  {
    university: { id: string, name: string } | null,
    recommendedTutors: TutorSummary[],       // reuses the exact shape /api/tutors already returns
    upcomingGroupSessions: GroupSessionSummary[],  // reuses the exact shape /api/group-sessions already returns
    trendingCourses: [{ course: { id, code, title }, sessionCount: number }],
    testimonials: [{ rating: number, comment: string, tutorName: string, courseTitle: string | null }]
  }
  ```
  If the student has no `university_id` set on their profile, every field falls back to an
  empty/neutral state rather than erroring (`recommendedTutors: []`, etc.) — a student who
  hasn't completed their profile yet should still see *something* (trending courses and
  testimonials are platform-wide, not university-scoped, so those two still populate).

- [ ] **Step 1: Write the service**

```typescript
// api/src/dashboard/dashboard.service.ts
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { toBigId } from '../common/ids';
import { TutorsService } from '../tutors/tutors.service';
import { GroupSessionsService } from '../group-sessions/group-sessions.service';
import { Prisma } from '../generated/prisma/client';

interface TrendingCourseRow {
  course_id: string;
  code: string;
  title: string;
  session_count: number;
}

interface TestimonialRow {
  rating: number;
  comment: string;
  tutor_name: string;
  course_title: string | null;
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tutors: TutorsService,
    private readonly groupSessions: GroupSessionsService,
  ) {}

  /** The student home-tab dashboard: recommended tutors + upcoming group sessions at the
   *  student's own university (derived server-side from student_profile, never trusted from
   *  the client), plus platform-wide trending courses and testimonials. */
  async studentDashboard(studentId: string) {
    const uid = toBigId(studentId);
    const sp = await this.prisma.student_profile.findUnique({
      where: { user_id: uid },
      include: { university: true },
    });

    const universityId = sp?.university_id?.toString();
    const [recommendedTutors, upcomingGroupSessions, trendingCourses, testimonials] = await Promise.all([
      universityId
        ? this.tutors.search({ universityId, page: 1, pageSize: 5 } as never).then((r) => r.items)
        : Promise.resolve([]),
      universityId
        ? this.groupSessions.search({ universityId, page: 1, pageSize: 5 } as never).then((r) => r.items)
        : Promise.resolve([]),
      this.trendingCourses(),
      this.testimonials(),
    ]);

    return {
      university: sp?.university ? { id: sp.university.id.toString(), name: sp.university.name } : null,
      recommendedTutors,
      upcomingGroupSessions,
      trendingCourses,
      testimonials,
    };
  }

  /** Top courses by completed-session count (one-on-one `closed`/`completed` bookings plus
   *  group sessions whose scheduled end has passed) over the last 30 days. Platform-wide —
   *  not scoped by university, since course popularity is a signal worth surfacing broadly. */
  private async trendingCourses() {
    const rows = await this.prisma.$queryRaw<TrendingCourseRow[]>(Prisma.sql`
      SELECT c.id::text AS course_id, c.code, c.title, COUNT(*)::int AS session_count
      FROM course c
      JOIN (
        SELECT course_id FROM booking_session
        WHERE status IN ('completed', 'closed') AND updated_at > now() - interval '30 days'
        UNION ALL
        SELECT course_id FROM group_session
        WHERE scheduled_start_at + (duration_minutes || ' minutes')::interval < now()
          AND scheduled_start_at > now() - interval '30 days'
      ) recent ON recent.course_id = c.id
      GROUP BY c.id, c.code, c.title
      ORDER BY session_count DESC
      LIMIT 5
    `);
    return rows.map((r) => ({
      course: { id: r.course_id, code: r.code, title: r.title },
      sessionCount: r.session_count,
    }));
  }

  /** A handful of genuine top-rated reviews (rating 5, non-empty comment), platform-wide —
   *  no admin curation in V1 (see plan Global Constraints). Covers both one-on-one
   *  (`booking_session.course_id`) and group-session (`group_session.course_id`) reviews via
   *  the widened `review` table from Group Sessions V1. */
  private async testimonials() {
    const rows = await this.prisma.$queryRaw<TestimonialRow[]>(Prisma.sql`
      SELECT r.rating::int AS rating, r.comment, u.name AS tutor_name,
        COALESCE(bc.title, gc.title) AS course_title
      FROM review r
      JOIN app_user u ON u.id = r.target_id
      LEFT JOIN booking_session bs ON bs.id = r.session_id
      LEFT JOIN course bc ON bc.id = bs.course_id
      LEFT JOIN group_session gs ON gs.id = r.group_session_id
      LEFT JOIN course gc ON gc.id = gs.course_id
      WHERE r.rating = 5 AND r.comment IS NOT NULL AND length(trim(r.comment)) > 0
      ORDER BY r.created_at DESC
      LIMIT 5
    `);
    return rows.map((r) => ({
      rating: r.rating,
      comment: r.comment,
      tutorName: r.tutor_name,
      courseTitle: r.course_title,
    }));
  }
}
```

**Implementer note**: `TutorsService.search()` and `GroupSessionsService.search()` expect a DTO
instance/shape with specific optional fields; passing a plain object literal cast `as never`
works at runtime since both services only read plain properties off their `dto` parameter (no
class-validator decorators run outside the HTTP pipe) — but double-check both services' actual
parameter type before assuming the cast compiles cleanly; if TypeScript complains, construct a
proper instance of `SearchTutorsDto`/`SearchGroupSessionsDto` and assign fields instead of a bare
object literal.

- [ ] **Step 2: Write the controller**

```typescript
// api/src/dashboard/dashboard.controller.ts
import { Controller, Get, UseGuards } from '@nestjs/common';
import { DashboardService } from './dashboard.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthUser } from '../auth/types';

@UseGuards(JwtAuthGuard)
@Controller('me')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('dashboard')
  studentDashboard(@CurrentUser() user: AuthUser) {
    return this.dashboard.studentDashboard(user.userId);
  }
}
```

- [ ] **Step 3: Write the module and register it**

```typescript
// api/src/dashboard/dashboard.module.ts
import { Module } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { AuthModule } from '../auth/auth.module';
import { TutorsModule } from '../tutors/tutors.module';
import { GroupSessionsModule } from '../group-sessions/group-sessions.module';

@Module({
  imports: [AuthModule, TutorsModule, GroupSessionsModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
```

Confirmed: neither `TutorsModule` nor `GroupSessionsModule` currently exports its service (both
only list it in `providers`). Add `exports: [TutorsService]` to `tutors.module.ts` and
`exports: [GroupSessionsService]` to `group-sessions.module.ts` as part of this task — otherwise
Nest's DI will fail to resolve `TutorsService`/`GroupSessionsService` in `DashboardService`'s
constructor with a "not found in the context" error at boot.

Also confirmed: `TutorsService.search()` has no side effects (no analytics/view-count writes —
that tracking, if any, lives in the controller layer or a separate endpoint, not in `search()`
itself), so calling it internally from the dashboard is safe and won't inflate any
"search appearance" or "profile view" counters meant for real student-initiated searches.

In `api/src/app.module.ts`, import and register `DashboardModule` in `imports`.

- [ ] **Step 4: Write the e2e test**

```typescript
// api/test/dashboard.e2e-spec.ts
import request from 'supertest';

const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const password = 'SuperSecret123';
const tag = `dash_${Date.now()}`;

describe('Student dashboard (e2e)', () => {
  let studentTok: string;

  beforeAll(async () => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_student@peertute.test`, password, name: 'Student', phone: '+260970008000' })
      .expect(201);
    studentTok = r.body.accessToken;
  });

  it('requires auth', () => request(BASE).get('/api/me/dashboard').expect(401));

  it('returns all four sections, even with no university set on the profile', async () => {
    const r = await request(BASE).get('/api/me/dashboard').set('Authorization', `Bearer ${studentTok}`).expect(200);
    expect(r.body).toHaveProperty('recommendedTutors');
    expect(r.body).toHaveProperty('upcomingGroupSessions');
    expect(r.body).toHaveProperty('trendingCourses');
    expect(r.body).toHaveProperty('testimonials');
    expect(Array.isArray(r.body.trendingCourses)).toBe(true);
    expect(Array.isArray(r.body.testimonials)).toBe(true);
    // No university set yet on a brand-new signup -> university-scoped cards are empty,
    // platform-wide cards (trending courses / testimonials) still attempt to populate.
    expect(r.body.university).toBeNull();
    expect(r.body.recommendedTutors).toEqual([]);
    expect(r.body.upcomingGroupSessions).toEqual([]);
  });
});
```

- [ ] **Step 5: Rebuild, restart, run the test**

```bash
cd api && npm run build
npx jest --config ./test/jest-e2e.json test/dashboard.e2e-spec.ts
```

Expected: both tests pass.

- [ ] **Step 6: Commit**

```bash
git add api/src/dashboard api/src/app.module.ts api/test/dashboard.e2e-spec.ts
git commit -m "feat(api): add student dashboard aggregated endpoint"
```

---

## Task 6: Flutter — data layer (models + API client)

**Files:**
- Modify: `app/lib/core/models.dart`
- Modify: `app/lib/core/peer_api.dart`

**Interfaces:**
- Produces: `TutoringRequest`, `InterestedTutor`, `RequestMessage`, `TrendingCourse`,
  `Testimonial`, `StudentDashboard` model classes, and `PeerApi` methods
  `createTutoringRequest`, `myTutoringRequests`, `closeTutoringRequest`, `matchingRequests`,
  `expressInterest`, `requestMessages`, `sendRequestMessage`, `studentDashboard` — consumed by
  Tasks 7, 8, 9.

- [ ] **Step 1: Add model classes to `models.dart`**

Append to the end of `app/lib/core/models.dart`:

```dart
/// Deliberately its own small shape, not a reused TutorSummary — the backend's
/// interested-tutor payload only has id/name/averageRating/reviewCount, and TutorSummary's
/// other fields (experienceLevel, occupied, etc.) would silently default to misleading
/// values ('new', false) rather than erroring if shoehorned through TutorSummary.fromJson.
class InterestedTutorInfo {
  InterestedTutorInfo({required this.id, required this.name, required this.averageRating, required this.reviewCount});
  final String id;
  final String name;
  final double averageRating;
  final int reviewCount;

  factory InterestedTutorInfo.fromJson(Map<String, dynamic> j) => InterestedTutorInfo(
        id: j['id'] as String,
        name: j['name'] as String,
        averageRating: (j['averageRating'] as num?)?.toDouble() ?? 0,
        reviewCount: j['reviewCount'] as int? ?? 0,
      );
}

class InterestedTutor {
  InterestedTutor({required this.interestId, required this.tutor});
  final String interestId;
  final InterestedTutorInfo tutor;

  factory InterestedTutor.fromJson(Map<String, dynamic> j) => InterestedTutor(
        interestId: j['interestId'] as String,
        tutor: InterestedTutorInfo.fromJson(j['tutor'] as Map<String, dynamic>),
      );
}

class TutoringRequest {
  TutoringRequest({
    required this.id,
    required this.course,
    required this.description,
    required this.budgetZmw,
    required this.deadline,
    required this.closedAt,
    required this.createdAt,
    required this.interestedTutors,
    this.alreadyInterested = false,
  });

  final String id;
  final Course course;
  final String description;
  final double budgetZmw;
  final String? deadline;
  final String? closedAt;
  final String createdAt;
  final List<InterestedTutor> interestedTutors;
  final bool alreadyInterested;

  bool get isOpen => closedAt == null;

  factory TutoringRequest.fromJson(Map<String, dynamic> j) => TutoringRequest(
        id: j['id'] as String,
        course: Course.fromJson(j['course'] as Map<String, dynamic>),
        description: j['description'] as String,
        budgetZmw: (j['budgetZmw'] as num).toDouble(),
        deadline: j['deadline'] as String?,
        closedAt: j['closedAt'] as String?,
        createdAt: j['createdAt'] as String,
        interestedTutors: (j['interestedTutors'] as List<dynamic>? ?? [])
            .map((e) => InterestedTutor.fromJson(e as Map<String, dynamic>))
            .toList(),
        alreadyInterested: j['alreadyInterested'] as bool? ?? false,
      );
}

class RequestMessage {
  RequestMessage({
    required this.id,
    required this.interestId,
    required this.senderId,
    required this.senderName,
    required this.body,
    required this.createdAt,
  });

  final String id;
  final String interestId;
  final String senderId;
  final String senderName;
  final String body;
  final String createdAt;

  factory RequestMessage.fromJson(Map<String, dynamic> j) => RequestMessage(
        id: j['id'] as String,
        interestId: j['interestId'] as String,
        senderId: j['senderId'] as String,
        senderName: j['senderName'] as String,
        body: j['body'] as String,
        createdAt: j['createdAt'] as String,
      );
}

class TrendingCourse {
  TrendingCourse({required this.course, required this.sessionCount});
  final Course course;
  final int sessionCount;

  factory TrendingCourse.fromJson(Map<String, dynamic> j) => TrendingCourse(
        course: Course.fromJson(j['course'] as Map<String, dynamic>),
        sessionCount: j['sessionCount'] as int,
      );
}

class Testimonial {
  Testimonial({required this.rating, required this.comment, required this.tutorName, required this.courseTitle});
  final int rating;
  final String comment;
  final String tutorName;
  final String? courseTitle;

  factory Testimonial.fromJson(Map<String, dynamic> j) => Testimonial(
        rating: j['rating'] as int,
        comment: j['comment'] as String,
        tutorName: j['tutorName'] as String,
        courseTitle: j['courseTitle'] as String?,
      );
}

class StudentDashboard {
  StudentDashboard({
    required this.university,
    required this.recommendedTutors,
    required this.upcomingGroupSessions,
    required this.trendingCourses,
    required this.testimonials,
  });

  final Ref? university;
  final List<TutorSummary> recommendedTutors;
  final List<GroupSessionSummary> upcomingGroupSessions;
  final List<TrendingCourse> trendingCourses;
  final List<Testimonial> testimonials;

  factory StudentDashboard.fromJson(Map<String, dynamic> j) => StudentDashboard(
        university: j['university'] == null ? null : Ref.fromJson(j['university'] as Map<String, dynamic>),
        recommendedTutors: (j['recommendedTutors'] as List<dynamic>)
            .map((e) => TutorSummary.fromJson(e as Map<String, dynamic>))
            .toList(),
        upcomingGroupSessions: (j['upcomingGroupSessions'] as List<dynamic>)
            .map((e) => GroupSessionSummary.fromJson(e as Map<String, dynamic>))
            .toList(),
        trendingCourses: (j['trendingCourses'] as List<dynamic>)
            .map((e) => TrendingCourse.fromJson(e as Map<String, dynamic>))
            .toList(),
        testimonials: (j['testimonials'] as List<dynamic>)
            .map((e) => Testimonial.fromJson(e as Map<String, dynamic>))
            .toList(),
      );
}
```

Note the backend's `interestedTutors[].tutor` shape from Task 2 is
`{ id, name, averageRating, reviewCount }` — matches `InterestedTutorInfo.fromJson` above
exactly, no adjustment needed.

- [ ] **Step 2: Add a `patch` method to `ApiClient`**

`ApiClient` (`app/lib/core/api_client.dart`) currently has `get`/`post`/`put` but no `patch`,
and the backend's close-request route is `@Patch`. Add, alongside the existing `get`/`post`/`put`
one-liners (around line 60-62):

```dart
  Future<dynamic> patch(String path, [Object? body]) => _send('PATCH', path, body);
```

- [ ] **Step 3: Add `PeerApi` methods**

Append to the `PeerApi` class in `app/lib/core/peer_api.dart` (follow the exact call pattern
already used by `createGroupSession`/`myGroupSessions`/`sendGroupMessage` etc. in this same
file — `_client.get(...)`/`_client.post(...)` return `dynamic` decoded JSON, per
`api_client.dart`):

```dart
  Future<TutoringRequest> createTutoringRequest({
    required String courseId,
    required String description,
    required double budgetZmw,
    String? deadline,
  }) async {
    final r = await _client.post('/tutoring-requests', {
      'courseId': courseId,
      'description': description,
      'budgetZmw': budgetZmw,
      if (deadline != null) 'deadline': deadline,
    });
    return TutoringRequest.fromJson(r as Map<String, dynamic>);
  }

  Future<Paged<TutoringRequest>> myTutoringRequests({int page = 1, int pageSize = 20}) async {
    final r = await _client.get('/tutoring-requests/mine?page=$page&pageSize=$pageSize');
    return Paged.fromJson(r as Map<String, dynamic>, TutoringRequest.fromJson);
  }

  Future<TutoringRequest> closeTutoringRequest(String requestId) async {
    final r = await _client.patch('/tutoring-requests/$requestId/close', {});
    return TutoringRequest.fromJson(r as Map<String, dynamic>);
  }

  Future<Paged<TutoringRequest>> matchingRequests({int page = 1, int pageSize = 20}) async {
    final r = await _client.get('/tutoring-requests/matching?page=$page&pageSize=$pageSize');
    return Paged.fromJson(r as Map<String, dynamic>, TutoringRequest.fromJson);
  }

  Future<Map<String, String>> expressInterest(String requestId) async {
    final r = await _client.post('/tutoring-requests/$requestId/interest', {});
    final m = r as Map<String, dynamic>;
    return {'interestId': m['interestId'] as String, 'requestId': m['requestId'] as String};
  }

  Future<List<RequestMessage>> requestMessages(String interestId) async {
    final r = await _client.get('/tutoring-requests/interests/$interestId/messages');
    return ((r as Map<String, dynamic>)['items'] as List<dynamic>)
        .map((e) => RequestMessage.fromJson(e as Map<String, dynamic>))
        .toList();
  }

  Future<RequestMessage> sendRequestMessage(String interestId, String body) async {
    final r = await _client.post('/tutoring-requests/interests/$interestId/messages', {'body': body});
    return RequestMessage.fromJson(r as Map<String, dynamic>);
  }

  Future<StudentDashboard> studentDashboard() async {
    final r = await _client.get('/me/dashboard');
    return StudentDashboard.fromJson(r as Map<String, dynamic>);
  }
```

`Paged.fromJson(Map<String, dynamic> j, T Function(Map<String, dynamic>) fromJson)` is confirmed
(see `models.dart`'s existing `Paged<T>` class) — the calling convention above matches it exactly.

- [ ] **Step 4: Run analyze**

```bash
export PATH="/c/Users/Administrator/flutter/bin:$PATH"
cd app && flutter analyze
```

Expected: no new errors (these are pure data-layer additions with no UI yet, so nothing should
reference them and analyze should stay clean).

- [ ] **Step 5: Commit**

```bash
git add app/lib/core/models.dart app/lib/core/peer_api.dart app/lib/core/api_client.dart
git commit -m "feat(app): add tutoring request + dashboard data layer"
```

---

## Task 7: Flutter — student dashboard + create-request form

**Files:**
- Modify: `app/lib/features/search/search_screen.dart`
- Create: `app/lib/features/search/create_request_screen.dart`

**Interfaces:**
- Consumes: `PeerApi.studentDashboard()`, `PeerApi.createTutoringRequest()` from Task 6.
- Produces: nothing new consumed by later tasks in this plan (Task 8 owns request-detail/chat
  navigation independently, reached from Task 8's own screen, not from this one directly —
  though this task's dashboard's "My requests" card does navigate into Task 8's detail screen,
  so this task's code references `RequestDetailScreen`, created in Task 8; if implementing
  strictly in plan order, add a `// TODO(Task 8): navigate to RequestDetailScreen` placeholder
  comment in this task and wire the real navigation in Task 8 instead of blocking on it).

- [ ] **Step 1: Write the create-request form screen**

```dart
// app/lib/features/search/create_request_screen.dart
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';

/// Student creates a budget request: course, description, budget, optional deadline.
class CreateRequestScreen extends StatefulWidget {
  const CreateRequestScreen({super.key});
  @override
  State<CreateRequestScreen> createState() => _CreateRequestScreenState();
}

class _CreateRequestScreenState extends State<CreateRequestScreen> {
  late final PeerApi _api = context.read<PeerApi>();

  List<Ref> _unis = [];
  List<Ref> _schools = [];
  List<Ref> _programs = [];
  List<Course> _courses = [];
  String? _uniId, _schoolId, _programId, _courseId;
  final _descriptionCtrl = TextEditingController();
  final _budgetCtrl = TextEditingController();
  DateTime? _deadline;
  bool _loadingPicker = true;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _loadUnis();
  }

  @override
  void dispose() {
    _descriptionCtrl.dispose();
    _budgetCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadUnis() async {
    final unis = await _api.universities();
    setState(() {
      _unis = unis;
      _loadingPicker = false;
      if (unis.length == 1) {
        _uniId = unis.first.id;
        _loadSchools(unis.first.id);
      }
    });
  }

  Future<void> _loadSchools(String uniId) async {
    final schools = await _api.schools(uniId);
    setState(() {
      _schools = schools;
      _schoolId = null;
      _programs = [];
      _programId = null;
      _courses = [];
      _courseId = null;
      if (schools.length == 1) _loadPrograms(schools.first.id);
    });
  }

  Future<void> _loadPrograms(String schoolId) async {
    final programs = await _api.programs(schoolId);
    setState(() {
      _schoolId = schoolId;
      _programs = programs;
      _programId = null;
      _courses = [];
      _courseId = null;
      if (programs.length == 1) _loadCourses(programs.first.id);
    });
  }

  Future<void> _loadCourses(String programId) async {
    final courses = await _api.courses(programId);
    setState(() {
      _programId = programId;
      _courses = courses;
      _courseId = courses.length == 1 ? courses.first.id : null;
    });
  }

  bool get _canSubmit =>
      _courseId != null && _descriptionCtrl.text.trim().isNotEmpty && double.tryParse(_budgetCtrl.text.trim()) != null;

  Future<void> _submit() async {
    setState(() => _submitting = true);
    try {
      await _api.createTutoringRequest(
        courseId: _courseId!,
        description: _descriptionCtrl.text.trim(),
        budgetZmw: double.parse(_budgetCtrl.text.trim()),
        deadline: _deadline == null ? null : DateFormat('yyyy-MM-dd').format(_deadline!),
      );
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('New request')),
      body: _loadingPicker
          ? const LoadingView()
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                _dropdown('University', _uniId, _unis.map((u) => (u.id, u.name)), (v) => v == null ? null : _loadSchools(v)),
                if (_schools.length > 1)
                  _dropdown('School', _schoolId, _schools.map((s) => (s.id, s.name)), (v) => v == null ? null : _loadPrograms(v)),
                if (_programs.length > 1)
                  _dropdown('Program', _programId, _programs.map((p) => (p.id, p.name)), (v) => v == null ? null : _loadCourses(v)),
                if (_courses.length > 1)
                  _dropdown('Course', _courseId, _courses.map((c) => (c.id, '${c.code} — ${c.title}')), (v) => setState(() => _courseId = v)),
                const SizedBox(height: 12),
                TextField(
                  controller: _descriptionCtrl,
                  maxLines: 4,
                  decoration: const InputDecoration(labelText: 'What do you need help with?', hintText: 'e.g. Need help with Statistics before Friday'),
                  onChanged: (_) => setState(() {}),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _budgetCtrl,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(labelText: 'Budget (ZMW)', prefixText: 'K '),
                  onChanged: (_) => setState(() {}),
                ),
                const SizedBox(height: 12),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(_deadline == null ? 'No deadline (optional)' : 'Needed by ${_deadline!.toLocal()}'.split(' ').first),
                  trailing: TextButton(
                    onPressed: () async {
                      final picked = await showDatePicker(
                        context: context,
                        initialDate: DateTime.now(),
                        firstDate: DateTime.now(),
                        lastDate: DateTime.now().add(const Duration(days: 365)),
                      );
                      if (picked != null) setState(() => _deadline = picked);
                    },
                    child: const Text('Pick date'),
                  ),
                ),
                const SizedBox(height: 24),
                FilledButton(
                  onPressed: _canSubmit && !_submitting ? _submit : null,
                  child: _submitting ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Text('Post request'),
                ),
              ],
            ),
    );
  }

  Widget _dropdown(String label, String? value, Iterable<(String, String)> items, void Function(String?) onChanged) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: DropdownButtonFormField<String>(
        initialValue: value,
        isExpanded: true,
        decoration: InputDecoration(labelText: label, isDense: true),
        items: [for (final (id, name) in items) DropdownMenuItem(value: id, child: Text(name, overflow: TextOverflow.ellipsis))],
        onChanged: onChanged,
      ),
    );
  }
}
```

`PeerApi.universities()`/`.schools(uniId)`/`.programs(schoolId)`/`.courses(programId)` are
confirmed to exist with exactly these signatures (see `peer_api.dart`'s existing
`universities`/`schools`/`programs`/`courses` methods, the same ones `search_screen.dart`'s own
cascading picker already calls) — no adjustment needed.

- [ ] **Step 2: Add the dashboard widget to `search_screen.dart`**

Add new state fields to `_SearchScreenState` (alongside the existing `_showGroupSessions` etc.
fields):

```dart
  Future<StudentDashboard>? _dashboardFuture;
```

Add a method:

```dart
  void _loadDashboard() {
    setState(() => _dashboardFuture = _api.studentDashboard());
  }
```

Replace the `_resultsArea()` method's course-not-selected branch:

```dart
  Widget _resultsArea() {
    if (_courseId == null) {
      _dashboardFuture ??= _api.studentDashboard();
      return _StudentDashboard(future: _dashboardFuture!, onRefresh: _loadDashboard);
    }
```

(keep the rest of `_resultsArea()` unchanged below this point).

Add the `_StudentDashboard` widget to the bottom of the file (as a new private widget class,
alongside the file's existing `_TutorCard`/`_GroupSessionCard` private widgets):

```dart
class _StudentDashboard extends StatelessWidget {
  const _StudentDashboard({required this.future, required this.onRefresh});
  final Future<StudentDashboard> future;
  final VoidCallback onRefresh;

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<StudentDashboard>(
      future: future,
      builder: (context, snap) {
        if (snap.connectionState != ConnectionState.done) return const LoadingView();
        if (snap.hasError) return ErrorView(snap.error.toString(), onRetry: onRefresh);
        final d = snap.data!;
        return RefreshIndicator(
          onRefresh: () async => onRefresh(),
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              _SectionHeader('My requests'),
              _MyRequestsCard(),
              const SizedBox(height: 20),
              if (d.upcomingGroupSessions.isNotEmpty) ...[
                _SectionHeader('Upcoming group sessions'),
                for (final s in d.upcomingGroupSessions) _GroupSessionCard(session: s, onTap: () {}),
                const SizedBox(height: 20),
              ],
              if (d.recommendedTutors.isNotEmpty) ...[
                _SectionHeader('Recommended tutors'),
                for (final t in d.recommendedTutors) _TutorCard(tutor: t, onTap: () {}),
                const SizedBox(height: 20),
              ],
              if (d.trendingCourses.isNotEmpty) ...[
                _SectionHeader('Trending courses'),
                Wrap(
                  spacing: 8,
                  children: [for (final tc in d.trendingCourses) Chip(label: Text('${tc.course.code} · ${tc.sessionCount}'))],
                ),
                const SizedBox(height: 20),
              ],
              if (d.testimonials.isNotEmpty) ...[
                _SectionHeader('Success stories'),
                for (final t in d.testimonials)
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('★' * t.rating),
                          const SizedBox(height: 4),
                          Text(t.comment),
                          const SizedBox(height: 4),
                          Text('— ${t.tutorName}${t.courseTitle != null ? ' · ${t.courseTitle}' : ''}', style: Theme.of(context).textTheme.bodySmall),
                        ],
                      ),
                    ),
                  ),
              ],
            ],
          ),
        );
      },
    );
  }
}

class _SectionHeader extends StatelessWidget {
  const _SectionHeader(this.title);
  final String title;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Text(title, style: Theme.of(context).textTheme.titleMedium),
      );
}
```

**Implementer note**: `_MyRequestsCard` is referenced but not defined in this snippet — it needs
its own `FutureBuilder<Paged<TutoringRequest>>` calling `PeerApi.myTutoringRequests()`, a list of
open requests with interested-tutor counts, and a floating-action-button-style "New request"
entry point pushing `CreateRequestScreen` (from Step 1) and calling `onRefresh` when it pops
`true`. Tapping into a request should navigate to `RequestDetailScreen`, which does not exist
yet until Task 8 — since this plan's tasks execute in order, either stub this tap as a no-op
`onTap: () {}` for now and Task 8 replaces it with real navigation, or implement Task 8's screen
first if executing tasks out of strict order (not recommended — follow the plan's task order).
Also double-check `_GroupSessionCard` and `_TutorCard`'s actual constructor signatures in this
same file before reusing them here (this task assumes `onTap` is a required named parameter on
both, matching their existing use elsewhere in this file).

- [ ] **Step 3: Run analyze**

```bash
export PATH="/c/Users/Administrator/flutter/bin:$PATH"
cd app && flutter analyze
```

Fix any errors from the implementer notes above before proceeding.

- [ ] **Step 4: Commit**

```bash
git add app/lib/features/search/search_screen.dart app/lib/features/search/create_request_screen.dart
git commit -m "feat(app): add student home dashboard + create-request form"
```

---

## Task 8: Flutter — request detail + chat screens

**Files:**
- Create: `app/lib/features/search/request_detail_screen.dart`
- Create: `app/lib/features/search/request_chat_screen.dart`
- Modify: `app/lib/features/search/search_screen.dart` (wire `_MyRequestsCard`'s tap target to
  the new `RequestDetailScreen`, replacing Task 7's `onTap: () {}` stub)

**Interfaces:**
- Consumes: `PeerApi.myTutoringRequests`, `.closeTutoringRequest`, `.requestMessages`,
  `.sendRequestMessage` from Task 6.

- [ ] **Step 1: Write the request detail screen**

```dart
// app/lib/features/search/request_detail_screen.dart
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import 'request_chat_screen.dart';

/// Student's view of one of their own budget requests: the interested-tutor list (each
/// opens its own private chat) and a close action.
class RequestDetailScreen extends StatefulWidget {
  const RequestDetailScreen({super.key, required this.request});
  final TutoringRequest request;

  @override
  State<RequestDetailScreen> createState() => _RequestDetailScreenState();
}

class _RequestDetailScreenState extends State<RequestDetailScreen> {
  late final PeerApi _api = context.read<PeerApi>();
  late TutoringRequest _request = widget.request;
  bool _closing = false;

  Future<void> _close() async {
    setState(() => _closing = true);
    try {
      final updated = await _api.closeTutoringRequest(_request.id);
      setState(() => _request = updated);
      if (mounted) showOk(context, 'Request closed');
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _closing = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final r = _request;
    return Scaffold(
      appBar: AppBar(title: Text(r.course.code)),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(r.description, style: Theme.of(context).textTheme.bodyLarge),
          const SizedBox(height: 8),
          Text('Budget: K${r.budgetZmw.toStringAsFixed(0)}'),
          if (r.deadline != null) Text('Needed by: ${r.deadline}'),
          Text(r.isOpen ? 'Status: Open' : 'Status: Closed'),
          const SizedBox(height: 16),
          if (r.isOpen)
            OutlinedButton(
              onPressed: _closing ? null : _close,
              child: _closing ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Text('Close request'),
            ),
          const SizedBox(height: 20),
          Text('Interested tutors', style: Theme.of(context).textTheme.titleMedium),
          if (r.interestedTutors.isEmpty)
            const Padding(padding: EdgeInsets.only(top: 8), child: Text('No tutors have expressed interest yet.'))
          else
            for (final it in r.interestedTutors)
              Card(
                child: ListTile(
                  title: Text(it.tutor.name),
                  subtitle: Text('★ ${it.tutor.averageRating.toStringAsFixed(1)} (${it.tutor.reviewCount})'),
                  trailing: const Icon(Icons.chevron_right_rounded),
                  onTap: () => Navigator.of(context).push(MaterialPageRoute(
                    builder: (_) => RequestChatScreen(interestId: it.interestId, tutorName: it.tutor.name),
                  )),
                ),
              ),
        ],
      ),
    );
  }
}
```

- [ ] **Step 2: Write the chat screen**

```dart
// app/lib/features/search/request_chat_screen.dart
import 'dart:async';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../auth/auth_service.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';

/// The private negotiation chat between a student and one interested tutor on a budget
/// request. Reuses the same bubble UI pattern as the one-on-one/group session chats.
class RequestChatScreen extends StatefulWidget {
  const RequestChatScreen({super.key, required this.interestId, required this.tutorName});
  final String interestId;
  final String tutorName;

  @override
  State<RequestChatScreen> createState() => _RequestChatScreenState();
}

class _RequestChatScreenState extends State<RequestChatScreen> {
  late final PeerApi _api = context.read<PeerApi>();
  late final String _myId = context.read<AuthService>().user!.id;
  List<RequestMessage> _messages = [];
  bool _loading = true;
  bool _sending = false;
  final _controller = TextEditingController();
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    _load();
    _poll = Timer.periodic(const Duration(seconds: 4), (_) => _load());
  }

  @override
  void dispose() {
    _poll?.cancel();
    _controller.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final msgs = await _api.requestMessages(widget.interestId);
      if (mounted) setState(() { _messages = msgs; _loading = false; });
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _send() async {
    final body = _controller.text.trim();
    if (body.isEmpty) return;
    setState(() => _sending = true);
    try {
      await _api.sendRequestMessage(widget.interestId, body);
      _controller.clear();
      await _load();
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(widget.tutorName)),
      body: Column(
        children: [
          Expanded(
            child: _loading
                ? const LoadingView()
                : _messages.isEmpty
                    ? const EmptyView(icon: Icons.chat_bubble_outline_rounded, title: 'No messages yet', message: 'Say hello to get started.')
                    : ListView.builder(
                        padding: const EdgeInsets.all(12),
                        itemCount: _messages.length,
                        itemBuilder: (_, i) {
                          final m = _messages[i];
                          final isMe = m.senderId == _myId;
                          return Align(
                            alignment: isMe ? Alignment.centerRight : Alignment.centerLeft,
                            child: Container(
                              margin: const EdgeInsets.symmetric(vertical: 4),
                              padding: const EdgeInsets.all(10),
                              decoration: BoxDecoration(
                                color: isMe ? Theme.of(context).colorScheme.primaryContainer : Theme.of(context).colorScheme.surfaceContainerHighest,
                                borderRadius: BorderRadius.circular(12),
                              ),
                              child: Text(m.body),
                            ),
                          );
                        },
                      ),
          ),
          SafeArea(
            child: Padding(
              padding: const EdgeInsets.all(8),
              child: Row(
                children: [
                  Expanded(child: TextField(controller: _controller, decoration: const InputDecoration(hintText: 'Message'))),
                  IconButton(onPressed: _sending ? null : _send, icon: const Icon(Icons.send_rounded)),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
```

- [ ] **Step 3: Wire the dashboard's "My requests" card to this screen**

In `search_screen.dart`'s `_MyRequestsCard` (added in Task 7), replace the stubbed
`onTap: () {}` with:

```dart
onTap: () async {
  await Navigator.of(context).push(MaterialPageRoute(builder: (_) => RequestDetailScreen(request: item)));
  onRefresh();
},
```

Add `import 'request_detail_screen.dart';` to the top of `search_screen.dart`.

- [ ] **Step 4: Run analyze**

```bash
export PATH="/c/Users/Administrator/flutter/bin:$PATH"
cd app && flutter analyze
```

- [ ] **Step 5: Commit**

```bash
git add app/lib/features/search/request_detail_screen.dart app/lib/features/search/request_chat_screen.dart app/lib/features/search/search_screen.dart
git commit -m "feat(app): add request detail + chat screens"
```

---

## Task 9: Flutter — tutor "Matching requests" section

**Files:**
- Modify: `app/lib/features/tutor/tutor_home_screen.dart`

**Interfaces:**
- Consumes: `PeerApi.matchingRequests()`, `.expressInterest()` from Task 6; `RequestChatScreen`
  from Task 8.

- [ ] **Step 1: Add state + section to `tutor_home_screen.dart`**

Add a new field to `_TutorHomeScreenState` (alongside `_groupSessionsFuture`):

```dart
  late Future<Paged<TutoringRequest>> _matchingRequestsFuture = _api.matchingRequests();
```

Add it to `_reload()`:

```dart
  void _reload() {
    setState(() {
      _future = _api.sessions(role: 'tutor');
      _groupSessionsFuture = _api.myGroupSessions(role: 'tutor');
      _matchingRequestsFuture = _api.matchingRequests();
    });
  }
```

Add an express-interest handler:

```dart
  Future<void> _expressInterest(TutoringRequest r) async {
    setState(() => _busy = true);
    try {
      final result = await _api.expressInterest(r.id);
      if (!mounted) return;
      await Navigator.of(context).push(MaterialPageRoute(
        builder: (_) => RequestChatScreen(interestId: result['interestId']!, tutorName: r.description),
      ));
      _reload();
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }
```

Add `import '../search/request_chat_screen.dart';` and
`import '../../core/models.dart';` (if not already imported — `models.dart` is already imported
per the existing file header shown earlier) to the top of the file.

Add a new section to the `build()` method's list, following the exact same
`FutureBuilder`/`Card`/`InkWell` pattern already used for the "Group sessions" section added in
the previous feature — read that section's real code in this file first and mirror its
structure exactly rather than inventing a new layout. The section header should read "Matching
requests", each row shows the request's course code, description (truncated), and budget, with
a trailing action: if `alreadyInterested` is true, tapping opens the existing thread (you'll
need the interest id for that tutor on that request — if the backend response doesn't already
include it for the tutor's own already-expressed interest, call `expressInterest` again, which
Task 3's backend made idempotent and returns the existing `interestId`); if false, tapping calls
`_expressInterest(r)`.

- [ ] **Step 2: Run analyze**

```bash
export PATH="/c/Users/Administrator/flutter/bin:$PATH"
cd app && flutter analyze
```

- [ ] **Step 3: Commit**

```bash
git add app/lib/features/tutor/tutor_home_screen.dart
git commit -m "feat(app): add tutor matching-requests section"
```

---

## Final: manual verification + whole-branch review + finish branch

Not a numbered implementation task — after Task 9 is reviewed clean, run the same closing
sequence used for Group Sessions V1: full backend e2e regression (`npm run test:e2e` in `api/`,
compare against the pre-existing `subscriptions.e2e-spec.ts` baseline gap, expect zero new
failures), `flutter analyze` clean, a consolidated manual verification pass (student dashboard's
five cards with real data, create-request flow, tutor matching-requests + express-interest +
chat, close-request flow, both light/dark mode — note in the report if screenshot-based
pixel-verification tooling is unavailable, same caveat as Group Sessions V1's final report),
then a final whole-branch review on the most capable available model, then
`superpowers:finishing-a-development-branch`.
