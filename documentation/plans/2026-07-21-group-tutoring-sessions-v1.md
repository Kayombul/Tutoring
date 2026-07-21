# Group Tutoring Sessions (V1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a tutor schedule a group tutoring session (course, title, mode, price/seat, max seats) and let students browse, join, chat within, and rate it — as a new offering parallel to (not replacing) one-on-one bookings.

**Architecture:** Three new tables (`group_session`, `group_session_participant`, `group_message`) plus a widened `review` table (nullable `session_id`, new nullable `group_session_id`) so group-session ratings pool into the same tutor average as one-on-one ratings with no change to the existing average-rating query. Session status (`upcoming`/`in_progress`/`completed`, with `full` as a qualifier of `upcoming`) is computed at read time from `scheduled_start_at`/`duration_minutes`/seat count — never stored — the same pattern already used for tutor experience tiers in this codebase. A brand new NestJS module (`api/src/group-sessions/`) and, on the Flutter side, a toggle on the existing Find tab plus additions to the existing tutor home screen.

**Tech Stack:** NestJS 11 + PostgreSQL 16 + Prisma 7 (raw SQL for the browse/search query, Prisma Client elsewhere) for `api/`; Flutter (provider + http) for `app/`; React + Vite for the new admin page.

## Global Constraints

- No in-app payment tracking — `pricePerStudent` is informational/display only.
- No cancel or leave action anywhere in this plan — a joined student is committed, a tutor cannot cancel.
- No editing an existing group session after creation.
- No conflict checking against a student's other bookings/sessions.
- No XP/engagement events for group-session reviews in V1 (the existing `EngagementService.reviewXpOperations()` requires a `sessionId` that's a real `booking_session` FK — extending it to `group_session` would touch the `xp_event` table's shape, out of scope for this plan; group reviews still count toward the tutor's rating average, just not toward XP).
- Group-session ratings pool into the tutor's overall average rating alongside one-on-one ratings (one `GROUP BY target_id` query, unchanged).
- Admin gets a read-only list only — no moderation actions on group sessions in V1.
- Status is always computed from `scheduled_start_at`/`duration_minutes`/seat count at read time — never stored as a column, never set by a background job.
- Joining a session is one atomic transaction (row-locked seat count check + insert) — never a plain count-then-insert, which races under concurrent joins.
- A tutor may only create a group session for a course in their own `tutor_specialization` list, and must be `verification_state = 'approved'`.
- Browse (student-facing list) shows only `upcoming` (including `full`) sessions from eligible tutors (`is_banned = false`, `verification_state = 'approved'`, `subscription_state IN ('trial','active','grace')`) — the identical eligibility rule the one-on-one tutor search already applies.
- Backend e2e tests run as real HTTP calls against a running server, not mocks (this project's established constraint).
- Flutter has no HTTP-mocking test harness — Flutter tasks are verified with `flutter analyze` plus manual pixel-verification, not automated tests.
- Flutter SDK is at `C:\Users\Administrator\flutter`, not on PATH — prepend `C:\Users\Administrator\flutter\bin` (PowerShell) or `/c/Users/Administrator/flutter/bin` (bash) before any `flutter` command.

---

### Task 1: Database migration — group sessions, participants, group messages, widened reviews

**Files:**
- Create: `db/migrations/0013_group_tutoring_sessions.sql`
- Modify (regenerated, not hand-edited): `api/prisma/schema.prisma`
- Modify: `api/src/reviews/reviews.service.ts` (immediate, unavoidable consequence of `session_id` becoming nullable — see below)

**Interfaces:**
- Produces: `group_session`, `group_session_participant`, `group_message` tables; `review.session_id` (now nullable) and `review.group_session_id` (new, nullable). After Prisma regeneration, the `group_session` Prisma model gets relation fields for its three FKs (`tutor_id` → app_user, `course_id` → course, `meetup_location_id` → meetup_location) plus back-relations from `group_session_participant`, `group_message`, and `review`. This task's last step confirms the exact relation field names Prisma generates (same verification this project's migrations always do) — later tasks in this plan assume the names below, and must be corrected if Prisma introspects differently:
  - `group_session.app_user` (tutor FK — the model's only FK to `app_user`, so no disambiguation suffix expected)
  - `group_session.course`, `group_session.meetup_location`
  - `group_session_participant.group_session`, `group_session_participant.app_user` (student FK)
  - `group_message.group_session`, `group_message.app_user` (sender FK)
  - `review.group_session` (new, alongside the existing now-optional `review.booking_session`)

- [ ] **Step 1: Write the migration**

```sql
-- PeerTute — Group tutoring sessions (V1)
-- PostgreSQL 14+ · depends on 0001_init.sql, 0012_tutor_preferred_meetup_location.sql
--
-- Adds group tutoring sessions as a parallel offering to one-on-one bookings. Reviews are
-- pooled with one-on-one reviews (one tutor rating average across both session types) via a
-- widened `review` table; messaging stays a separate table since the one-on-one `message`
-- table's participant check is a hard two-party comparison a group thread can't reuse. No
-- payment tracking, no cancellation, no editing — see
-- documentation/specs/2026-07-21-group-tutoring-sessions-v1-design.md.

BEGIN;

CREATE TYPE group_session_mode AS ENUM ('online', 'in_person');

CREATE TABLE group_session (
    id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tutor_id            BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    course_id           BIGINT NOT NULL REFERENCES course(id),
    title               TEXT NOT NULL,
    description         TEXT NULL,
    mode                group_session_mode NOT NULL,
    meetup_location_id  BIGINT NULL REFERENCES meetup_location(id),
    scheduled_start_at  TIMESTAMPTZ NOT NULL,
    duration_minutes    INT NOT NULL CHECK (duration_minutes > 0),
    price_per_student   NUMERIC(10,2) NOT NULL CHECK (price_per_student >= 0),
    max_seats           INT NOT NULL CHECK (max_seats > 0),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_groupsession_tutor ON group_session(tutor_id);
CREATE INDEX idx_groupsession_course_start ON group_session(course_id, scheduled_start_at);

CREATE TABLE group_session_participant (
    group_session_id  BIGINT NOT NULL REFERENCES group_session(id) ON DELETE CASCADE,
    student_id        BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    joined_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (group_session_id, student_id)
);

CREATE INDEX idx_groupsessionparticipant_student ON group_session_participant(student_id);

CREATE TABLE group_message (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    group_session_id   BIGINT NOT NULL REFERENCES group_session(id) ON DELETE CASCADE,
    sender_id          BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    body               TEXT NOT NULL,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_groupmessage_session ON group_message(group_session_id);

-- Widen `review` to accept either a one-on-one session or a group session, so the tutor's
-- overall average rating (GROUP BY target_id, unchanged anywhere it's queried) pools both.
ALTER TABLE review
    ALTER COLUMN session_id DROP NOT NULL,
    ADD COLUMN group_session_id BIGINT NULL REFERENCES group_session(id) ON DELETE CASCADE,
    ADD CONSTRAINT review_exactly_one_session_type
        CHECK ((session_id IS NOT NULL) <> (group_session_id IS NOT NULL));

ALTER TABLE review DROP CONSTRAINT review_session_id_author_id_key;
CREATE UNIQUE INDEX review_session_author_unique
    ON review(session_id, author_id) WHERE session_id IS NOT NULL;
CREATE UNIQUE INDEX review_group_session_author_unique
    ON review(group_session_id, author_id) WHERE group_session_id IS NOT NULL;

COMMIT;
```

Save to `db/migrations/0013_group_tutoring_sessions.sql`.

- [ ] **Step 2: Ensure Postgres is running**

Run: `powershell -File db/scripts/pg-dev.ps1 status`
If not running: `powershell -File db/scripts/pg-dev.ps1 start`

- [ ] **Step 3: Apply the migration**

```bash
cd db && npm run migrate
```
Expected: `0013_group_tutoring_sessions.sql` listed as applied, no errors.

- [ ] **Step 4: Verify**

Run: `cd db && npm run migrate:status`
Expected: `0013_group_tutoring_sessions.sql` shown as applied (the last entry).

- [ ] **Step 5: Regenerate the Prisma schema and client**

```bash
cd api && npm run db:pull && npm run db:gen
```
Expected: both exit 0.

- [ ] **Step 6: Confirm the exact relation field names**

```bash
grep -n "model group_session" -A 20 api/prisma/schema.prisma
grep -n "model review" -A 20 api/prisma/schema.prisma
```
Confirm the names match the "Produces" list above. If Prisma introspected different names (e.g. due to an unexpected naming collision), substitute the actual names everywhere in Tasks 2–7 of this plan.

- [ ] **Step 7: Fix the immediate compile break in `reviews.service.ts`**

`session_id` is now nullable, so `review.booking_session` becomes an optional relation
(`booking_session?`). `reviews.service.ts`'s `listMyReceivedReviews()` unconditionally
includes `booking_session: { include: { course: true } }` and reads
`r.booking_session.course.id` — this is a compile-time (and, if somehow it slipped past
TypeScript, a runtime null-pointer) break the moment the schema regenerates, so it must be
fixed in this same task, not deferred. Read `api/src/reviews/reviews.service.ts` first, then
replace `listMyReceivedReviews()`:

```ts
  /** Reviews the current user has received (works for both roles; FR-2.12/3.11). */
  async listMyReceivedReviews(userId: string, dto: ListReviewsDto) {
    const uid = toBigId(userId);
    const where: Prisma.reviewWhereInput = { target_id: uid };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.review.count({ where }),
      this.prisma.review.findMany({
        where,
        orderBy: { created_at: 'desc' },
        skip: (dto.page - 1) * dto.pageSize,
        take: dto.pageSize,
        include: {
          ...reviewInclude,
          booking_session: { include: { course: true } },
          group_session: { include: { course: true } },
        },
      }),
    ]);
    return {
      items: rows.map((r) => {
        const course = r.booking_session?.course ?? r.group_session?.course;
        return {
          ...this.mapReview(r),
          course: course ? { id: course.id.toString(), code: course.code, title: course.title } : null,
        };
      }),
      page: dto.page,
      pageSize: dto.pageSize,
      total,
    };
  }
```

Replace `mapReview()` to expose which session type a review belongs to (nothing currently
consumes the old single `sessionId` field on the Flutter side, so this is a safe shape
change):

```ts
  private mapReview(r: ReviewWithParties) {
    const author = r.app_user_review_author_idToapp_user;
    const target = r.app_user_review_target_idToapp_user;
    return {
      id: r.id.toString(),
      sessionId: r.session_id == null ? null : r.session_id.toString(),
      groupSessionId: r.group_session_id == null ? null : r.group_session_id.toString(),
      author: { id: author.id.toString(), name: author.name },
      target: { id: target.id.toString(), name: target.name },
      rating: r.rating,
      comment: r.comment,
      createdAt: r.created_at.toISOString(),
    };
  }
```

`createReview()` and `listSessionReviews()` (the one-on-one paths) need no changes — they
already only ever set/query `session_id`, and `group_session_id` is simply left null by
Prisma's default.

- [ ] **Step 8: Confirm the build is green**

```bash
cd api && npm run build
```
Expected: exit 0, no TypeScript errors.

- [ ] **Step 9: Regression check on the existing reviews e2e suite**

Postgres must be running; rebuild and start the server (`cd api && npm run build`, then stop
any running `node dist/main.js` and start it again), then:

```bash
cd api && npx jest --config ./test/jest-e2e.json --testPathPattern="tutors|profiles|bookings"
```
(Run whichever existing spec files exercise `POST /bookings/:id/reviews` /
`GET /bookings/:id/reviews` in this repo — confirm by checking `api/test/*.e2e-spec.ts` for
`reviews` references; there is no dedicated `reviews.e2e-spec.ts` file today, so this is
almost certainly covered incidentally via `tutors.e2e-spec.ts`'s review fixture seeding.
Whatever suite covers it, it must still pass unchanged.)
Expected: PASS, no regressions from the widened table.

- [ ] **Step 10: Commit**

```bash
git add db/migrations/0013_group_tutoring_sessions.sql api/prisma/schema.prisma api/src/reviews/reviews.service.ts
git commit -m "feat(db): add group tutoring sessions schema, widen review table"
```

---

### Task 2: Backend — browse and detail endpoints with computed status

**Files:**
- Create: `api/src/group-sessions/group-sessions.module.ts`
- Create: `api/src/group-sessions/group-sessions.controller.ts`
- Create: `api/src/group-sessions/group-sessions.service.ts`
- Create: `api/src/group-sessions/dto/search-group-sessions.dto.ts`
- Modify: `api/src/app.module.ts`
- Test: `api/test/group-sessions.e2e-spec.ts`

**Interfaces:**
- Consumes: `toBigId` from `api/src/common/ids.ts`; the Prisma relation names confirmed in Task 1.
- Produces: `GroupSessionsService.search(dto)` and `.getGroupSessionDetail(id, userId)`. The
  detail/search response shape (both share the same core fields) is what Task 3 (create),
  Task 4 (join), and Task 8 (Flutter models) all consume:
  ```
  {
    id: string,
    tutor: { id: string, name: string, averageRating: number, reviewCount: number },
    course: { id: string, code: string, title: string },
    title: string,
    mode: 'online' | 'in_person',
    meetupLocation: { id: string, name: string } | null,
    scheduledStartAt: string (ISO),
    durationMinutes: number,
    pricePerStudent: number,
    maxSeats: number,
    seatsTaken: number,
    status: 'upcoming' | 'in_progress' | 'completed' | 'full',
  }
  ```
  Detail additionally includes `description: string | null`, `isParticipant: boolean`,
  `isTutor: boolean`, `participants: {id, name, joinedAt}[] | null` (populated only when
  `isParticipant || isTutor`, else `null`). `TutorsService`'s private
  `tierForCompletedSessions`-style "derive don't store" pattern is mirrored here as a private
  `computeStatus(scheduledStartAt: Date, durationMinutes: number, seatsTaken: number, maxSeats: number): string` method on `GroupSessionsService` — later tasks call it, never duplicate its logic.

- [ ] **Step 1: Write the failing e2e tests**

Create `api/test/group-sessions.e2e-spec.ts`:

```ts
import request from 'supertest';
import { Client } from 'pg';

/**
 * Group session browse + detail against a RUNNING server. Group sessions are seeded
 * directly via raw SQL in this task (the create endpoint doesn't exist until Task 3) — same
 * "seed via pg, verify via HTTP" pattern as tutors.e2e-spec.ts.
 */
const BASE = process.env.API_BASE_URL ?? 'http://localhost:3000';
const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://peertute:peertute@127.0.0.1:5433/peertute';

const password = 'SuperSecret123';
const tag = `grpsearch_${Date.now()}`;

describe('Group sessions — browse + detail (e2e)', () => {
  let db: Client;
  let token: string;
  let studentId: string;
  let tutorId: string;
  let courseId: string;
  let universityId: string;
  const groupSessions: Record<string, string> = {};

  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag}_${name}@peertute.test`, password, name, phone: '+260970004000' })
      .expect(201);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  const insertGroupSession = async (opts: {
    startOffsetMinutes: number;
    durationMinutes: number;
    maxSeats: number;
    seatCount: number;
  }) => {
    const start = new Date(Date.now() + opts.startOffsetMinutes * 60_000);
    const gs = await db.query(
      `INSERT INTO group_session
         (tutor_id, course_id, title, mode, scheduled_start_at, duration_minutes, price_per_student, max_seats)
       VALUES ($1,$2,'Test Group Session','online',$3,$4,50,$5) RETURNING id`,
      [tutorId, courseId, start, opts.durationMinutes, opts.maxSeats],
    );
    const id = gs.rows[0].id as string;
    for (let i = 0; i < opts.seatCount; i++) {
      const s = await signup(`seat${i}_${Math.random().toString(36).slice(2)}`);
      await db.query(
        `INSERT INTO group_session_participant (group_session_id, student_id) VALUES ($1,$2)`,
        [id, s.id],
      );
    }
    return id;
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const s = await signup('Searcher');
    token = s.token;
    studentId = s.id;
    const bearer = { Authorization: `Bearer ${token}` };

    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    universityId = unis.body[0].id;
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
    const reg = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseId] })
      .expect(201);
    tutorId = reg.body.userId as string;
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [tutorId]);

    // Upcoming, not full: starts in 1 day, 1/5 seats taken.
    groupSessions.upcoming = await insertGroupSession({
      startOffsetMinutes: 24 * 60, durationMinutes: 60, maxSeats: 5, seatCount: 1,
    });
    // Upcoming, full: starts in 1 day, all 2 seats taken.
    groupSessions.full = await insertGroupSession({
      startOffsetMinutes: 24 * 60, durationMinutes: 60, maxSeats: 2, seatCount: 2,
    });
    // In progress: started 10 minutes ago, 90-minute duration, all seats taken (must show
    // in_progress, NOT full — full is only a qualifier of upcoming).
    groupSessions.inProgressFull = await insertGroupSession({
      startOffsetMinutes: -10, durationMinutes: 90, maxSeats: 1, seatCount: 1,
    });
    // Completed: started 2 hours ago, 30-minute duration (long since ended).
    groupSessions.completed = await insertGroupSession({
      startOffsetMinutes: -120, durationMinutes: 30, maxSeats: 5, seatCount: 0,
    });
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag}_%`]);
    await db.end();
  });

  const get = (path: string) => request(BASE).get(path).set('Authorization', `Bearer ${token}`);

  it('requires auth', () => request(BASE).get('/api/group-sessions').expect(401));

  it('browse returns only upcoming (incl. full) sessions, not in_progress/completed', async () => {
    const r = await get(`/api/group-sessions?courseId=${courseId}`).expect(200);
    const ids = r.body.items.map((i: { id: string }) => i.id);
    expect(ids).toContain(groupSessions.upcoming);
    expect(ids).toContain(groupSessions.full);
    expect(ids).not.toContain(groupSessions.inProgressFull);
    expect(ids).not.toContain(groupSessions.completed);
  });

  it('computes upcoming vs full correctly', async () => {
    const notFull = await get(`/api/group-sessions/${groupSessions.upcoming}`).expect(200);
    expect(notFull.body.status).toBe('upcoming');
    expect(notFull.body.seatsTaken).toBe(1);

    const full = await get(`/api/group-sessions/${groupSessions.full}`).expect(200);
    expect(full.body.status).toBe('full');
    expect(full.body.seatsTaken).toBe(2);
  });

  it('a full session that has already started shows in_progress, not full', async () => {
    const r = await get(`/api/group-sessions/${groupSessions.inProgressFull}`).expect(200);
    expect(r.body.status).toBe('in_progress');
  });

  it('computes completed once duration has elapsed', async () => {
    const r = await get(`/api/group-sessions/${groupSessions.completed}`).expect(200);
    expect(r.body.status).toBe('completed');
  });

  it('hides the participant roster from a non-participant, shows it to the tutor', async () => {
    const asStudent = await get(`/api/group-sessions/${groupSessions.upcoming}`).expect(200);
    expect(asStudent.body.isParticipant).toBe(false);
    expect(asStudent.body.isTutor).toBe(false);
    expect(asStudent.body.participants).toBeNull();
  });

  it('404s for an unknown id', () => get('/api/group-sessions/99999999').expect(404));
});
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/group-sessions.e2e-spec.ts
```
Expected: FAIL — `GET /api/group-sessions` doesn't exist yet (404/route-not-found).

- [ ] **Step 3: Create the DTO**

`api/src/group-sessions/dto/search-group-sessions.dto.ts`:

```ts
import { Type } from 'class-transformer';
import { IsInt, IsNumberString, IsOptional, Max, Min } from 'class-validator';

/** Query params for browsing upcoming group sessions. All filters optional. */
export class SearchGroupSessionsDto {
  @IsOptional()
  @IsNumberString()
  courseId?: string;

  @IsOptional()
  @IsNumberString()
  universityId?: string;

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

- [ ] **Step 4: Implement the service**

`api/src/group-sessions/group-sessions.service.ts`:

```ts
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { toBigId } from '../common/ids';
import { SearchGroupSessionsDto } from './dto/search-group-sessions.dto';
import { Prisma } from '../generated/prisma/client';

/** One row from the browse SQL. Types are pinned by explicit ::casts in the query. */
interface GroupSessionRow {
  id: string;
  title: string;
  mode: string;
  meetup_location_id: string | null;
  meetup_location_name: string | null;
  scheduled_start_at: Date;
  duration_minutes: number;
  price_per_student: number;
  max_seats: number;
  tutor_id: string;
  tutor_name: string;
  course_id: string;
  course_code: string;
  course_title: string;
  avg_rating: number;
  review_count: number;
  seats_taken: number;
  total_count: number;
}

@Injectable()
export class GroupSessionsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Browse upcoming group sessions (V1). Eligibility mirrors one-on-one tutor search: an
   * approved, non-banned tutor with an active/trial/grace subscription. Only `upcoming`
   * sessions (including `full` ones) are browsable — matches "browse upcoming group
   * sessions" literally; in_progress/completed sessions don't appear here.
   */
  async search(dto: SearchGroupSessionsDto) {
    const conditions: Prisma.Sql[] = [
      Prisma.sql`gs.scheduled_start_at > now()`,
      Prisma.sql`u.is_banned = false`,
      Prisma.sql`tp.verification_state = 'approved'`,
      Prisma.sql`tp.subscription_state IN ('trial','active','grace')`,
    ];
    if (dto.courseId) {
      conditions.push(Prisma.sql`gs.course_id = ${toBigId(dto.courseId, 'courseId')}`);
    }
    if (dto.universityId) {
      conditions.push(Prisma.sql`tp.university_id = ${toBigId(dto.universityId, 'universityId')}`);
    }
    const where = Prisma.join(conditions, ' AND ');
    const offset = (dto.page - 1) * dto.pageSize;

    const rows = await this.prisma.$queryRaw<GroupSessionRow[]>(Prisma.sql`
      SELECT
        gs.id::text                                       AS id,
        gs.title                                          AS title,
        gs.mode::text                                     AS mode,
        gs.meetup_location_id::text                       AS meetup_location_id,
        pml.name                                          AS meetup_location_name,
        gs.scheduled_start_at                             AS scheduled_start_at,
        gs.duration_minutes                               AS duration_minutes,
        gs.price_per_student::float                       AS price_per_student,
        gs.max_seats                                      AS max_seats,
        u.id::text                                        AS tutor_id,
        u.name                                            AS tutor_name,
        c.id::text                                        AS course_id,
        c.code                                             AS course_code,
        c.title                                           AS course_title,
        COALESCE(rv.avg_rating, 0)::float                 AS avg_rating,
        COALESCE(rv.review_count, 0)::int                 AS review_count,
        COALESCE(gsp.seats_taken, 0)::int                 AS seats_taken,
        COUNT(*) OVER()::int                              AS total_count
      FROM group_session gs
      JOIN app_user u ON u.id = gs.tutor_id
      JOIN tutor_profile tp ON tp.user_id = gs.tutor_id
      JOIN course c ON c.id = gs.course_id
      LEFT JOIN meetup_location pml ON pml.id = gs.meetup_location_id
      LEFT JOIN (
        SELECT target_id, AVG(rating)::float AS avg_rating, COUNT(*)::int AS review_count
        FROM review GROUP BY target_id
      ) rv ON rv.target_id = u.id
      LEFT JOIN (
        SELECT group_session_id, COUNT(*)::int AS seats_taken
        FROM group_session_participant GROUP BY group_session_id
      ) gsp ON gsp.group_session_id = gs.id
      WHERE ${where}
      ORDER BY gs.scheduled_start_at ASC
      LIMIT ${dto.pageSize} OFFSET ${offset}
    `);

    return {
      items: rows.map((r) => this.mapRow(r)),
      page: dto.page,
      pageSize: dto.pageSize,
      total: rows.length > 0 ? rows[0].total_count : 0,
    };
  }

  /** Detail view (any authenticated user). Roster is only exposed to a participant or the
   *  session's own tutor. */
  async getGroupSessionDetail(id: string, userId: string) {
    const gsId = toBigId(id);
    const uid = toBigId(userId);
    const gs = await this.prisma.group_session.findUnique({
      where: { id: gsId },
      include: {
        app_user: { select: { id: true, name: true } },
        course: true,
        meetup_location: true,
        group_session_participant: {
          include: { app_user: { select: { id: true, name: true } } },
          orderBy: { joined_at: 'asc' },
        },
      },
    });
    if (!gs) {
      throw new NotFoundException('Group session not found');
    }
    const agg = await this.prisma.review.aggregate({
      where: { target_id: gs.tutor_id },
      _avg: { rating: true },
      _count: { _all: true },
    });
    const seatsTaken = gs.group_session_participant.length;
    const isParticipant = gs.group_session_participant.some((p) => p.student_id === uid);
    const isTutor = gs.tutor_id === uid;

    return {
      id: gs.id.toString(),
      tutor: {
        id: gs.app_user.id.toString(),
        name: gs.app_user.name,
        averageRating: agg._avg.rating == null ? 0 : Math.round(Number(agg._avg.rating) * 100) / 100,
        reviewCount: agg._count._all,
      },
      course: { id: gs.course.id.toString(), code: gs.course.code, title: gs.course.title },
      title: gs.title,
      description: gs.description,
      mode: gs.mode,
      meetupLocation: gs.meetup_location
        ? { id: gs.meetup_location.id.toString(), name: gs.meetup_location.name }
        : null,
      scheduledStartAt: gs.scheduled_start_at.toISOString(),
      durationMinutes: gs.duration_minutes,
      pricePerStudent: Number(gs.price_per_student),
      maxSeats: gs.max_seats,
      seatsTaken,
      status: this.computeStatus(gs.scheduled_start_at, gs.duration_minutes, seatsTaken, gs.max_seats),
      isParticipant,
      isTutor,
      participants:
        isParticipant || isTutor
          ? gs.group_session_participant.map((p) => ({
              id: p.app_user.id.toString(),
              name: p.app_user.name,
              joinedAt: p.joined_at.toISOString(),
            }))
          : null,
    };
  }

  /**
   * Computed, never stored — a background job flipping a status column would drift out of
   * sync with wall-clock time. `full` is a qualifier of `upcoming` only: a full session that
   * has already started reports `in_progress`, never `full`.
   */
  private computeStatus(
    scheduledStartAt: Date,
    durationMinutes: number,
    seatsTaken: number,
    maxSeats: number,
  ): string {
    const now = new Date();
    const end = new Date(scheduledStartAt.getTime() + durationMinutes * 60_000);
    if (now >= end) return 'completed';
    if (now >= scheduledStartAt) return 'in_progress';
    return seatsTaken >= maxSeats ? 'full' : 'upcoming';
  }

  private mapRow(r: GroupSessionRow) {
    return {
      id: r.id,
      tutor: {
        id: r.tutor_id,
        name: r.tutor_name,
        averageRating: Math.round(r.avg_rating * 100) / 100,
        reviewCount: r.review_count,
      },
      course: { id: r.course_id, code: r.course_code, title: r.course_title },
      title: r.title,
      mode: r.mode,
      meetupLocation: r.meetup_location_id
        ? { id: r.meetup_location_id, name: r.meetup_location_name }
        : null,
      scheduledStartAt: r.scheduled_start_at.toISOString(),
      durationMinutes: r.duration_minutes,
      pricePerStudent: r.price_per_student,
      maxSeats: r.max_seats,
      seatsTaken: r.seats_taken,
      status: this.computeStatus(r.scheduled_start_at, r.duration_minutes, r.seats_taken, r.max_seats),
    };
  }
}
```

- [ ] **Step 5: Create the controller**

`api/src/group-sessions/group-sessions.controller.ts`:

```ts
import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { GroupSessionsService } from './group-sessions.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { SearchGroupSessionsDto } from './dto/search-group-sessions.dto';
import type { AuthUser } from '../auth/types';

// GET /api/group-sessions?courseId=&universityId=&page=&pageSize=
@UseGuards(JwtAuthGuard)
@Controller('group-sessions')
export class GroupSessionsController {
  constructor(private readonly groupSessions: GroupSessionsService) {}

  @Get()
  search(@Query() dto: SearchGroupSessionsDto) {
    return this.groupSessions.search(dto);
  }

  @Get(':id')
  detail(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.groupSessions.getGroupSessionDetail(id, user.userId);
  }
}
```

**Note for Task 5's implementer:** a future `GET /group-sessions/mine` route must be declared
**above** `@Get(':id')` in this controller — Nest/Express matches routes in declaration order,
so a static segment declared after a param route can get shadowed by it.

- [ ] **Step 6: Create the module**

`api/src/group-sessions/group-sessions.module.ts`:

```ts
import { Module } from '@nestjs/common';
import { GroupSessionsController } from './group-sessions.controller';
import { GroupSessionsService } from './group-sessions.service';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule], // for JwtAuthGuard
  controllers: [GroupSessionsController],
  providers: [GroupSessionsService],
})
export class GroupSessionsModule {}
```

- [ ] **Step 7: Register the module**

In `api/src/app.module.ts`, add the import and include it in the `imports` array (anywhere
alongside the other feature modules, e.g. right after `MessagesModule`):

```ts
import { GroupSessionsModule } from './group-sessions/group-sessions.module';
```
```ts
    MessagesModule,
    GroupSessionsModule,
    SubscriptionsModule,
```

- [ ] **Step 8: Rebuild and restart the API server**

```bash
cd api && npm run build
```
Stop any running `node dist/main.js` process, then start it again.

- [ ] **Step 9: Run the tests to verify they pass**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/group-sessions.e2e-spec.ts
```
Expected: PASS, all tests green.

- [ ] **Step 10: Commit**

```bash
git add api/src/group-sessions api/src/app.module.ts api/test/group-sessions.e2e-spec.ts
git commit -m "feat(api): add group session browse and detail endpoints with computed status"
```

---

### Task 3: Backend — create a group session

**Files:**
- Modify: `api/src/group-sessions/group-sessions.service.ts`
- Modify: `api/src/group-sessions/group-sessions.controller.ts`
- Create: `api/src/group-sessions/dto/create-group-session.dto.ts`
- Test: `api/test/group-sessions.e2e-spec.ts`

**Interfaces:**
- Consumes: `GroupSessionsService.getGroupSessionDetail(id, userId)` (Task 2) — creation
  returns the newly created session via this same method, so the response shape is identical
  either way.
- Produces: `GroupSessionsService.createGroupSession(userId, dto)`.

- [ ] **Step 1: Write the failing e2e tests**

Add to `api/test/group-sessions.e2e-spec.ts`, a new top-level `describe` block (separate
fixtures from the browse/detail suite above — this one needs its own tutor with a real
`tutor_specialization` to test the eligibility check, and a second course the tutor does
*not* teach):

```ts
describe('Group sessions — create (e2e)', () => {
  let db: Client;
  let universityId: string;
  let courseIdTaught: string;
  let courseIdNotTaught: string;
  let locationId: string;
  let tutorToken: string;
  let unapprovedTutorToken: string;

  const tag2 = `grpcreate_${Date.now()}`;
  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag2}_${name}@peertute.test`, password, name, phone: '+260970004100' })
      .expect(201);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const helper = await signup('Helper');
    const bearer = { Authorization: `Bearer ${helper.token}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    universityId = unis.body[0].id;
    const schools = await request(BASE).get(`/api/universities/${universityId}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    courseIdTaught = courses.body[0].id;
    courseIdNotTaught = courses.body[1].id;
    const locs = await request(BASE)
      .get(`/api/universities/${universityId}/meetup-locations`)
      .set(bearer)
      .expect(200);
    locationId = locs.body[0].id;

    const t = await signup('Tutor');
    const reg = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseIdTaught] })
      .expect(201);
    tutorToken = t.token;
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      reg.body.userId,
    ]);

    const unapproved = await signup('Unapproved');
    await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${unapproved.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseIdTaught] })
      .expect(201);
    unapprovedTutorToken = unapproved.token; // stays unverified
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag2}_%`]);
    await db.end();
  });

  const validBody = () => ({
    courseId: courseIdTaught,
    title: 'Calculus Crash Course',
    mode: 'online',
    scheduledStartAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
    durationMinutes: 90,
    pricePerStudent: 40,
    maxSeats: 10,
  });

  it('creates a group session and returns it via the detail shape', async () => {
    const r = await request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${tutorToken}`)
      .send(validBody())
      .expect(201);
    expect(r.body.title).toBe('Calculus Crash Course');
    expect(r.body.status).toBe('upcoming');
    expect(r.body.seatsTaken).toBe(0);
    expect(r.body.isTutor).toBe(true);
  });

  it('rejects an unapproved tutor (403)', () =>
    request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${unapprovedTutorToken}`)
      .send(validBody())
      .expect(403));

  it('rejects a course the tutor does not teach (400)', () =>
    request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({ ...validBody(), courseId: courseIdNotTaught })
      .expect(400));

  it('requires meetupLocationId for an in-person session (400)', () =>
    request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({ ...validBody(), mode: 'in_person' })
      .expect(400));

  it('rejects meetupLocationId on an online session (400)', () =>
    request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({ ...validBody(), meetupLocationId: locationId })
      .expect(400));

  it('accepts a valid in-person session', async () => {
    const r = await request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({ ...validBody(), mode: 'in_person', meetupLocationId: locationId })
      .expect(201);
    expect(r.body.mode).toBe('in_person');
    expect(r.body.meetupLocation.id).toBe(locationId);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/group-sessions.e2e-spec.ts
```
Expected: FAIL — `POST /api/group-sessions` doesn't exist yet.

- [ ] **Step 3: Create the DTO**

`api/src/group-sessions/dto/create-group-session.dto.ts`:

```ts
import { Type } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsInt,
  IsNumber,
  IsNumberString,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateGroupSessionDto {
  @IsNumberString()
  courseId!: string;

  @IsString()
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsIn(['online', 'in_person'])
  mode!: 'online' | 'in_person';

  @IsOptional()
  @IsNumberString()
  meetupLocationId?: string;

  @IsISO8601()
  scheduledStartAt!: string;

  @IsInt()
  @Min(15)
  @Max(600)
  durationMinutes!: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000)
  pricePerStudent!: number;

  @IsInt()
  @Min(1)
  @Max(500)
  maxSeats!: number;
}
```

- [ ] **Step 4: Implement `createGroupSession` in the service**

Add these imports to the top of `api/src/group-sessions/group-sessions.service.ts`:

```ts
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, group_session_mode, verification_status } from '../generated/prisma/client';
import { CreateGroupSessionDto } from './dto/create-group-session.dto';
```

(This replaces the existing `import { Injectable, NotFoundException } from '@nestjs/common';`
and `import { Prisma } from '../generated/prisma/client';` lines from Task 2 — merge the
named imports rather than duplicating the lines.)

Add this method to `GroupSessionsService`, above `getGroupSessionDetail`:

```ts
  /** Create a group session (V1). Only an approved tutor who teaches the given course. */
  async createGroupSession(userId: string, dto: CreateGroupSessionDto) {
    const tutorId = toBigId(userId);
    const tp = await this.prisma.tutor_profile.findUnique({
      where: { user_id: tutorId },
      select: { verification_state: true },
    });
    if (!tp || tp.verification_state !== verification_status.approved) {
      throw new ForbiddenException('Only an approved tutor can create a group session');
    }

    const courseId = toBigId(dto.courseId, 'courseId');
    const teaches = await this.prisma.tutor_specialization.findUnique({
      where: { tutor_id_course_id: { tutor_id: tutorId, course_id: courseId } },
    });
    if (!teaches) {
      throw new BadRequestException('You do not teach this course');
    }

    let meetupLocationId: bigint | null = null;
    if (dto.mode === 'in_person') {
      if (!dto.meetupLocationId) {
        throw new BadRequestException('meetupLocationId is required for an in-person session');
      }
      meetupLocationId = toBigId(dto.meetupLocationId, 'meetupLocationId');
      const loc = await this.prisma.meetup_location.findUnique({ where: { id: meetupLocationId } });
      if (!loc || !loc.is_active) {
        throw new BadRequestException('Meetup location not found');
      }
    } else if (dto.meetupLocationId) {
      throw new BadRequestException('meetupLocationId must not be set for an online session');
    }

    const created = await this.prisma.group_session.create({
      data: {
        tutor_id: tutorId,
        course_id: courseId,
        title: dto.title,
        description: dto.description ?? null,
        mode: dto.mode as group_session_mode,
        meetup_location_id: meetupLocationId,
        scheduled_start_at: new Date(dto.scheduledStartAt),
        duration_minutes: dto.durationMinutes,
        price_per_student: dto.pricePerStudent,
        max_seats: dto.maxSeats,
      },
    });
    return this.getGroupSessionDetail(created.id.toString(), userId);
  }
```

- [ ] **Step 5: Add the route**

In `api/src/group-sessions/group-sessions.controller.ts`, add the imports and method:

```ts
import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { CreateGroupSessionDto } from './dto/create-group-session.dto';
```

(Merge with the existing `@nestjs/common` import line rather than duplicating it.)

```ts
  @Post()
  @HttpCode(201)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateGroupSessionDto) {
    return this.groupSessions.createGroupSession(user.userId, dto);
  }
```

Place it above the existing `@Get()` method.

- [ ] **Step 6: Rebuild and restart the API server**

```bash
cd api && npm run build
```
Stop any running `node dist/main.js` process, then start it again.

- [ ] **Step 7: Run the tests to verify they pass**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/group-sessions.e2e-spec.ts
```
Expected: PASS, all tests in the file green (both describe blocks).

- [ ] **Step 8: Commit**

```bash
git add api/src/group-sessions api/test/group-sessions.e2e-spec.ts
git commit -m "feat(api): add group session creation endpoint"
```

---

### Task 4: Backend — atomic join endpoint

**Files:**
- Modify: `api/src/group-sessions/group-sessions.service.ts`
- Modify: `api/src/group-sessions/group-sessions.controller.ts`
- Test: `api/test/group-sessions.e2e-spec.ts`

**Interfaces:**
- Produces: `GroupSessionsService.joinGroupSession(userId, groupSessionId)`, returning the
  updated detail (same shape as `getGroupSessionDetail`).

- [ ] **Step 1: Write the failing e2e tests**

Add a third `describe` block to `api/test/group-sessions.e2e-spec.ts`:

```ts
describe('Group sessions — join (e2e)', () => {
  let db: Client;
  let universityId: string;
  let courseId: string;
  let tutorToken: string;
  let sessionId: string;
  let fullSessionId: string;

  const tag3 = `grpjoin_${Date.now()}`;
  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag3}_${name}@peertute.test`, password, name, phone: '+260970004200' })
      .expect(201);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const helper = await signup('Helper');
    const bearer = { Authorization: `Bearer ${helper.token}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    universityId = unis.body[0].id;
    const schools = await request(BASE).get(`/api/universities/${universityId}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    courseId = courses.body[0].id;

    const t = await signup('Tutor');
    const reg = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseId] })
      .expect(201);
    tutorToken = t.token;
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      reg.body.userId,
    ]);

    const create = async (maxSeats: number) => {
      const r = await request(BASE)
        .post('/api/group-sessions')
        .set('Authorization', `Bearer ${tutorToken}`)
        .send({
          courseId,
          title: 'Join Test Session',
          mode: 'online',
          scheduledStartAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
          durationMinutes: 60,
          pricePerStudent: 20,
          maxSeats,
        })
        .expect(201);
      return r.body.id as string;
    };
    sessionId = await create(5);
    fullSessionId = await create(1);
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag3}_%`]);
    await db.end();
  });

  it('lets a student join and increments seatsTaken', async () => {
    const s = await signup('Joiner');
    const r = await request(BASE)
      .post(`/api/group-sessions/${sessionId}/join`)
      .set('Authorization', `Bearer ${s.token}`)
      .expect(201);
    expect(r.body.seatsTaken).toBe(1);
    expect(r.body.isParticipant).toBe(true);
  });

  it('rejects joining twice (409)', async () => {
    const s = await signup('DoubleJoiner');
    await request(BASE)
      .post(`/api/group-sessions/${sessionId}/join`)
      .set('Authorization', `Bearer ${s.token}`)
      .expect(201);
    await request(BASE)
      .post(`/api/group-sessions/${sessionId}/join`)
      .set('Authorization', `Bearer ${s.token}`)
      .expect(409);
  });

  it('rejects joining a full session (409)', async () => {
    const first = await signup('FirstSeat');
    await request(BASE)
      .post(`/api/group-sessions/${fullSessionId}/join`)
      .set('Authorization', `Bearer ${first.token}`)
      .expect(201);
    const second = await signup('SecondSeat');
    await request(BASE)
      .post(`/api/group-sessions/${fullSessionId}/join`)
      .set('Authorization', `Bearer ${second.token}`)
      .expect(409);
  });

  it('allows exactly one winner when two students race for the last seat', async () => {
    const raceSession = await request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({
        courseId,
        title: 'Race Test Session',
        mode: 'online',
        scheduledStartAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
        durationMinutes: 60,
        pricePerStudent: 20,
        maxSeats: 1,
      })
      .expect(201);
    const raceId = raceSession.body.id as string;

    const a = await signup('RacerA');
    const b = await signup('RacerB');
    const [ra, rb] = await Promise.all([
      request(BASE).post(`/api/group-sessions/${raceId}/join`).set('Authorization', `Bearer ${a.token}`),
      request(BASE).post(`/api/group-sessions/${raceId}/join`).set('Authorization', `Bearer ${b.token}`),
    ]);
    const statuses = [ra.status, rb.status].sort();
    expect(statuses).toEqual([201, 409]);

    const detail = await request(BASE)
      .get(`/api/group-sessions/${raceId}`)
      .set('Authorization', `Bearer ${tutorToken}`)
      .expect(200);
    expect(detail.body.seatsTaken).toBe(1);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/group-sessions.e2e-spec.ts
```
Expected: FAIL — `POST /api/group-sessions/:id/join` doesn't exist yet.

- [ ] **Step 3: Implement the atomic join**

Add `ConflictException` to the `@nestjs/common` import in
`api/src/group-sessions/group-sessions.service.ts`. Add this method, above
`getGroupSessionDetail`:

```ts
  /**
   * Join a group session (V1). Atomic: locks the group_session row, counts current
   * participants, and only inserts if still under max_seats — this is what prevents two
   * students racing for the last seat from both succeeding (a plain count-then-insert
   * outside a lock is a classic TOCTOU race).
   */
  async joinGroupSession(userId: string, groupSessionId: string) {
    const uid = toBigId(userId);
    const gsId = toBigId(groupSessionId, 'groupSessionId');

    const existing = await this.prisma.group_session_participant.findUnique({
      where: { group_session_id_student_id: { group_session_id: gsId, student_id: uid } },
    });
    if (existing) {
      throw new ConflictException('You have already joined this session');
    }

    await this.prisma.$transaction(async (txClient) => {
      const tx = txClient as unknown as PrismaService;
      const locked = await tx.$queryRaw<{ id: bigint; max_seats: number }[]>(
        Prisma.sql`SELECT id, max_seats FROM group_session WHERE id = ${gsId} FOR UPDATE`,
      );
      if (locked.length === 0) {
        throw new NotFoundException('Group session not found');
      }
      const seatCount = await tx.group_session_participant.count({
        where: { group_session_id: gsId },
      });
      if (seatCount >= locked[0].max_seats) {
        throw new ConflictException('This session is full');
      }
      await tx.group_session_participant.create({
        data: { group_session_id: gsId, student_id: uid },
      });
    });

    return this.getGroupSessionDetail(groupSessionId, userId);
  }
```

Add `import type { PrismaService } from '../prisma/prisma.service';`
— check first whether `PrismaService` is already imported as a value import at the top of
this file (it is, from Task 2's `constructor`); if so, no new import is needed — the existing
`import { PrismaService } from '../prisma/prisma.service';` line already covers the type-cast
usage above.

- [ ] **Step 4: Add the route**

In `api/src/group-sessions/group-sessions.controller.ts`, add above the existing `@Get(':id')`
method:

```ts
  @Post(':id/join')
  @HttpCode(201)
  join(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.groupSessions.joinGroupSession(user.userId, id);
  }
```

- [ ] **Step 5: Rebuild and restart the API server**

```bash
cd api && npm run build
```
Stop any running `node dist/main.js` process, then start it again.

- [ ] **Step 6: Run the tests to verify they pass**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/group-sessions.e2e-spec.ts
```
Expected: PASS, all tests in the file green.

- [ ] **Step 7: Commit**

```bash
git add api/src/group-sessions
git commit -m "feat(api): add atomic group session join endpoint"
```

---

### Task 5: Backend — a participant's own group sessions ("mine")

**Files:**
- Modify: `api/src/group-sessions/group-sessions.service.ts`
- Modify: `api/src/group-sessions/group-sessions.controller.ts`
- Create: `api/src/group-sessions/dto/list-my-group-sessions.dto.ts`
- Test: `api/test/group-sessions.e2e-spec.ts`

**Interfaces:**
- Produces: `GroupSessionsService.listMine(userId, role, dto)` returning
  `{ items: [...summary shape from Task 2...], page, pageSize, total }`, any computed status
  (not filtered to upcoming — a participant needs to see their completed sessions too, e.g.
  to leave a rating).

- [ ] **Step 1: Write the failing e2e tests**

Add a fourth `describe` block to `api/test/group-sessions.e2e-spec.ts`:

```ts
describe('Group sessions — mine (e2e)', () => {
  let db: Client;
  let universityId: string;
  let courseId: string;
  let tutorToken: string;
  let studentToken: string;
  let joinedSessionId: string;

  const tag4 = `grpmine_${Date.now()}`;
  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag4}_${name}@peertute.test`, password, name, phone: '+260970004300' })
      .expect(201);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const helper = await signup('Helper');
    const bearer = { Authorization: `Bearer ${helper.token}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    universityId = unis.body[0].id;
    const schools = await request(BASE).get(`/api/universities/${universityId}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    courseId = courses.body[0].id;

    const t = await signup('Tutor');
    const reg = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseId] })
      .expect(201);
    tutorToken = t.token;
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      reg.body.userId,
    ]);

    const created = await request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({
        courseId,
        title: 'Mine Test Session',
        mode: 'online',
        scheduledStartAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
        durationMinutes: 60,
        pricePerStudent: 20,
        maxSeats: 5,
      })
      .expect(201);
    joinedSessionId = created.body.id as string;

    const s = await signup('Student');
    studentToken = s.token;
    await request(BASE)
      .post(`/api/group-sessions/${joinedSessionId}/join`)
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(201);
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag4}_%`]);
    await db.end();
  });

  it("lists a student's joined sessions", async () => {
    const r = await request(BASE)
      .get('/api/group-sessions/mine?role=student')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(r.body.items.map((i: { id: string }) => i.id)).toContain(joinedSessionId);
  });

  it("lists a tutor's created sessions", async () => {
    const r = await request(BASE)
      .get('/api/group-sessions/mine?role=tutor')
      .set('Authorization', `Bearer ${tutorToken}`)
      .expect(200);
    expect(r.body.items.map((i: { id: string }) => i.id)).toContain(joinedSessionId);
  });

  it("does not list a session the requester has no relationship to", async () => {
    const outsider = await signup('Outsider');
    const r = await request(BASE)
      .get('/api/group-sessions/mine?role=student')
      .set('Authorization', `Bearer ${outsider.token}`)
      .expect(200);
    expect(r.body.items.map((i: { id: string }) => i.id)).not.toContain(joinedSessionId);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/group-sessions.e2e-spec.ts
```
Expected: FAIL — `GET /api/group-sessions/mine` doesn't exist yet (or 404s as if `mine` were
an `:id`, once the route-ordering note from Task 2 is respected this won't happen).

- [ ] **Step 3: Create the DTO**

`api/src/group-sessions/dto/list-my-group-sessions.dto.ts`:

```ts
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';

export class ListMyGroupSessionsDto {
  @IsIn(['student', 'tutor'])
  role!: 'student' | 'tutor';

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

- [ ] **Step 4: Implement `listMine`**

Add this method to `GroupSessionsService`, above `search`:

```ts
  /** A participant's own group sessions (any computed status), for the Sessions tab / tutor
   *  home screen. Reuses the same SearchGroupSessionsDto-shaped raw-SQL row mapping. */
  async listMine(userId: string, dto: ListMyGroupSessionsDto) {
    const uid = toBigId(userId);
    const offset = (dto.page - 1) * dto.pageSize;
    const roleCondition =
      dto.role === 'tutor'
        ? Prisma.sql`gs.tutor_id = ${uid}`
        : Prisma.sql`EXISTS (SELECT 1 FROM group_session_participant gsp2 WHERE gsp2.group_session_id = gs.id AND gsp2.student_id = ${uid})`;

    const rows = await this.prisma.$queryRaw<GroupSessionRow[]>(Prisma.sql`
      SELECT
        gs.id::text                                       AS id,
        gs.title                                          AS title,
        gs.mode::text                                     AS mode,
        gs.meetup_location_id::text                       AS meetup_location_id,
        pml.name                                          AS meetup_location_name,
        gs.scheduled_start_at                             AS scheduled_start_at,
        gs.duration_minutes                               AS duration_minutes,
        gs.price_per_student::float                       AS price_per_student,
        gs.max_seats                                      AS max_seats,
        u.id::text                                        AS tutor_id,
        u.name                                            AS tutor_name,
        c.id::text                                        AS course_id,
        c.code                                             AS course_code,
        c.title                                           AS course_title,
        COALESCE(rv.avg_rating, 0)::float                 AS avg_rating,
        COALESCE(rv.review_count, 0)::int                 AS review_count,
        COALESCE(gsp.seats_taken, 0)::int                 AS seats_taken,
        COUNT(*) OVER()::int                              AS total_count
      FROM group_session gs
      JOIN app_user u ON u.id = gs.tutor_id
      JOIN course c ON c.id = gs.course_id
      LEFT JOIN meetup_location pml ON pml.id = gs.meetup_location_id
      LEFT JOIN (
        SELECT target_id, AVG(rating)::float AS avg_rating, COUNT(*)::int AS review_count
        FROM review GROUP BY target_id
      ) rv ON rv.target_id = u.id
      LEFT JOIN (
        SELECT group_session_id, COUNT(*)::int AS seats_taken
        FROM group_session_participant GROUP BY group_session_id
      ) gsp ON gsp.group_session_id = gs.id
      WHERE ${roleCondition}
      ORDER BY gs.scheduled_start_at DESC
      LIMIT ${dto.pageSize} OFFSET ${offset}
    `);

    return {
      items: rows.map((r) => this.mapRow(r)),
      page: dto.page,
      pageSize: dto.pageSize,
      total: rows.length > 0 ? rows[0].total_count : 0,
    };
  }
```

(This deliberately does not filter on tutor eligibility/subscription state the way `search()`
does — a participant should still see their own past/upcoming sessions even if the tutor's
subscription later lapses; only the public browse listing applies that eligibility gate.)

- [ ] **Step 5: Add the route — above `@Get(':id')`, not below**

In `api/src/group-sessions/group-sessions.controller.ts`, add the import:

```ts
import { ListMyGroupSessionsDto } from './dto/list-my-group-sessions.dto';
```

Add the route **immediately above** the existing `@Get(':id')` method (this ordering is
required — see the note left in Task 2):

```ts
  @Get('mine')
  mine(@CurrentUser() user: AuthUser, @Query() dto: ListMyGroupSessionsDto) {
    return this.groupSessions.listMine(user.userId, dto);
  }

  @Get(':id')
  detail(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.groupSessions.getGroupSessionDetail(id, user.userId);
  }
```

- [ ] **Step 6: Rebuild and restart the API server**

```bash
cd api && npm run build
```
Stop any running `node dist/main.js` process, then start it again.

- [ ] **Step 7: Run the tests to verify they pass**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/group-sessions.e2e-spec.ts
```
Expected: PASS, all tests in the file green.

- [ ] **Step 8: Commit**

```bash
git add api/src/group-sessions api/test/group-sessions.e2e-spec.ts
git commit -m "feat(api): add group-sessions/mine endpoint"
```

---

### Task 6: Backend — group messaging

**Files:**
- Create: `api/src/group-sessions/dto/send-group-message.dto.ts`
- Modify: `api/src/group-sessions/group-sessions.service.ts`
- Modify: `api/src/group-sessions/group-sessions.controller.ts`
- Test: `api/test/group-sessions.e2e-spec.ts`

**Interfaces:**
- Consumes: `SendMessageDto`/`ListMessagesDto` shapes are duplicated here as
  `SendGroupMessageDto` (identical fields) rather than imported from `../messages/dto/` — the
  two modules stay decoupled per the design's "kept separate, not widened" decision; sharing a
  DTO class across modules would be a false coupling for what's otherwise intentionally
  independent code.
- Produces: `GroupSessionsService.sendGroupMessage(userId, groupSessionId, dto)` and
  `.listGroupMessages(userId, groupSessionId, dto)`, returning
  `{ id, groupSessionId, senderId, senderName, body, createdAt }` /
  `{ items: [...that shape...] }` respectively.

- [ ] **Step 1: Write the failing e2e tests**

Add a fifth `describe` block to `api/test/group-sessions.e2e-spec.ts`:

```ts
describe('Group sessions — messaging (e2e)', () => {
  let db: Client;
  let universityId: string;
  let courseId: string;
  let tutorToken: string;
  let participantToken: string;
  let outsiderToken: string;
  let groupSessionId: string;

  const tag5 = `grpmsg_${Date.now()}`;
  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag5}_${name}@peertute.test`, password, name, phone: '+260970004400' })
      .expect(201);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const helper = await signup('Helper');
    const bearer = { Authorization: `Bearer ${helper.token}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    universityId = unis.body[0].id;
    const schools = await request(BASE).get(`/api/universities/${universityId}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    courseId = courses.body[0].id;

    const t = await signup('Tutor');
    const reg = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseId] })
      .expect(201);
    tutorToken = t.token;
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      reg.body.userId,
    ]);

    const created = await request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({
        courseId,
        title: 'Messaging Test Session',
        mode: 'online',
        scheduledStartAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
        durationMinutes: 60,
        pricePerStudent: 20,
        maxSeats: 5,
      })
      .expect(201);
    groupSessionId = created.body.id as string;

    const p = await signup('Participant');
    participantToken = p.token;
    await request(BASE)
      .post(`/api/group-sessions/${groupSessionId}/join`)
      .set('Authorization', `Bearer ${participantToken}`)
      .expect(201);

    const o = await signup('Outsider');
    outsiderToken = o.token;
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag5}_%`]);
    await db.end();
  });

  it('lets the tutor and an enrolled participant send and read messages', async () => {
    await request(BASE)
      .post(`/api/group-sessions/${groupSessionId}/messages`)
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({ body: 'Welcome everyone!' })
      .expect(201);
    await request(BASE)
      .post(`/api/group-sessions/${groupSessionId}/messages`)
      .set('Authorization', `Bearer ${participantToken}`)
      .send({ body: 'Thanks, excited for this.' })
      .expect(201);

    const r = await request(BASE)
      .get(`/api/group-sessions/${groupSessionId}/messages`)
      .set('Authorization', `Bearer ${participantToken}`)
      .expect(200);
    expect(r.body.items).toHaveLength(2);
    expect(r.body.items[0].body).toBe('Welcome everyone!');
    expect(r.body.items[0].senderName).toBeTruthy();
  });

  it('rejects a non-participant, non-tutor from sending or reading (403)', async () => {
    await request(BASE)
      .post(`/api/group-sessions/${groupSessionId}/messages`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ body: 'Can I join in?' })
      .expect(403);
    await request(BASE)
      .get(`/api/group-sessions/${groupSessionId}/messages`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(403);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/group-sessions.e2e-spec.ts
```
Expected: FAIL — the messages routes don't exist yet.

- [ ] **Step 3: Create the DTO**

`api/src/group-sessions/dto/send-group-message.dto.ts`:

```ts
import { IsString, MaxLength, MinLength } from 'class-validator';

export class SendGroupMessageDto {
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body!: string;
}
```

- [ ] **Step 4: Implement the service methods**

`ForbiddenException` is already imported (Task 3 added it) — no import change needed for it.
Add `import { SendGroupMessageDto } from './dto/send-group-message.dto';` to
`api/src/group-sessions/group-sessions.service.ts`, and add these two
methods, above `getGroupSessionDetail`:

```ts
  /** Post a message to a group session's thread. Tutor or an enrolled participant only. */
  async sendGroupMessage(userId: string, groupSessionId: string, dto: SendGroupMessageDto) {
    const uid = toBigId(userId);
    const gsId = toBigId(groupSessionId, 'groupSessionId');
    await this.assertGroupMessageParticipant(uid, gsId);

    const message = await this.prisma.group_message.create({
      data: { group_session_id: gsId, sender_id: uid, body: dto.body },
      include: { app_user: { select: { id: true, name: true } } },
    });
    return this.mapGroupMessage(message);
  }

  /** List a group session's thread, chronological (ascending). Tutor or an enrolled
   *  participant only. */
  async listGroupMessages(userId: string, groupSessionId: string) {
    const uid = toBigId(userId);
    const gsId = toBigId(groupSessionId, 'groupSessionId');
    await this.assertGroupMessageParticipant(uid, gsId);

    const rows = await this.prisma.group_message.findMany({
      where: { group_session_id: gsId },
      orderBy: { id: 'asc' },
      include: { app_user: { select: { id: true, name: true } } },
    });
    return { items: rows.map((m) => this.mapGroupMessage(m)) };
  }

  private async assertGroupMessageParticipant(userId: bigint, groupSessionId: bigint) {
    const gs = await this.prisma.group_session.findUnique({
      where: { id: groupSessionId },
      select: { tutor_id: true },
    });
    if (!gs) {
      throw new NotFoundException('Group session not found');
    }
    if (gs.tutor_id === userId) return;
    const participant = await this.prisma.group_session_participant.findUnique({
      where: { group_session_id_student_id: { group_session_id: groupSessionId, student_id: userId } },
    });
    if (!participant) {
      throw new ForbiddenException('You are not a participant in this group session');
    }
  }

  private mapGroupMessage(m: {
    id: bigint;
    group_session_id: bigint;
    sender_id: bigint;
    body: string;
    created_at: Date;
    app_user: { id: bigint; name: string };
  }) {
    return {
      id: m.id.toString(),
      groupSessionId: m.group_session_id.toString(),
      senderId: m.sender_id.toString(),
      senderName: m.app_user.name,
      body: m.body,
      createdAt: m.created_at.toISOString(),
    };
  }
```

- [ ] **Step 5: Add the routes**

In `api/src/group-sessions/group-sessions.controller.ts`, add the import:

```ts
import { SendGroupMessageDto } from './dto/send-group-message.dto';
```

Add these two routes, anywhere after the `join` route (order relative to `mine`/`:id` doesn't
matter since `:id/messages` is a longer, more specific path than the bare `:id`):

```ts
  @Post(':id/messages')
  @HttpCode(201)
  sendMessage(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: SendGroupMessageDto,
  ) {
    return this.groupSessions.sendGroupMessage(user.userId, id, dto);
  }

  @Get(':id/messages')
  listMessages(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.groupSessions.listGroupMessages(user.userId, id);
  }
```

- [ ] **Step 6: Rebuild and restart the API server**

```bash
cd api && npm run build
```
Stop any running `node dist/main.js` process, then start it again.

- [ ] **Step 7: Run the tests to verify they pass**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/group-sessions.e2e-spec.ts
```
Expected: PASS, all tests in the file green.

- [ ] **Step 8: Commit**

```bash
git add api/src/group-sessions api/test/group-sessions.e2e-spec.ts
git commit -m "feat(api): add group session messaging endpoints"
```

---

### Task 7: Backend — group session reviews

**Files:**
- Modify: `api/src/group-sessions/group-sessions.service.ts`
- Modify: `api/src/group-sessions/group-sessions.controller.ts`
- Test: `api/test/group-sessions.e2e-spec.ts`

**Interfaces:**
- Consumes: the existing `CreateReviewDto` from `api/src/reviews/dto/create-review.dto.ts`
  (imported directly — identical `{rating, comment?}` shape, no need to duplicate it the way
  Task 6 duplicated the messaging DTOs, since this one has no risk of diverging).
- Produces: `GroupSessionsService.createGroupReview(userId, groupSessionId, dto)`.

- [ ] **Step 1: Write the failing e2e tests**

Add a sixth `describe` block to `api/test/group-sessions.e2e-spec.ts`:

```ts
describe('Group sessions — reviews (e2e)', () => {
  let db: Client;
  let universityId: string;
  let courseId: string;
  let tutorToken: string;
  let tutorUserId: string;
  let completedSessionId: string;
  let upcomingSessionId: string;
  let participantToken: string;
  let outsiderToken: string;

  const tag6 = `grpreview_${Date.now()}`;
  const signup = async (name: string) => {
    const r = await request(BASE)
      .post('/api/auth/signup')
      .send({ email: `${tag6}_${name}@peertute.test`, password, name, phone: '+260970004500' })
      .expect(201);
    return { token: r.body.accessToken as string, id: r.body.user.id as string };
  };

  beforeAll(async () => {
    db = new Client({ connectionString: DB_URL });
    await db.connect();

    const helper = await signup('Helper');
    const bearer = { Authorization: `Bearer ${helper.token}` };
    const unis = await request(BASE).get('/api/universities').set(bearer).expect(200);
    universityId = unis.body[0].id;
    const schools = await request(BASE).get(`/api/universities/${universityId}/schools`).set(bearer).expect(200);
    const programs = await request(BASE).get(`/api/schools/${schools.body[0].id}/programs`).set(bearer).expect(200);
    const courses = await request(BASE).get(`/api/programs/${programs.body[0].id}/courses`).set(bearer).expect(200);
    courseId = courses.body[0].id;

    const t = await signup('Tutor');
    const reg = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t.token}`)
      .send({ universityId, defaultRate: 100, courseIds: [courseId] })
      .expect(201);
    tutorToken = t.token;
    tutorUserId = reg.body.userId as string;
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      tutorUserId,
    ]);

    // Completed session, seeded directly (creation always sets a future start).
    const completed = await db.query(
      `INSERT INTO group_session
         (tutor_id, course_id, title, mode, scheduled_start_at, duration_minutes, price_per_student, max_seats)
       VALUES ($1,$2,'Completed Review Session','online', now() - interval '2 hours', 30, 20, 5)
       RETURNING id`,
      [tutorUserId, courseId],
    );
    completedSessionId = completed.rows[0].id as string;

    const p = await signup('Participant');
    participantToken = p.token;
    await db.query(
      `INSERT INTO group_session_participant (group_session_id, student_id) VALUES ($1,$2)`,
      [completedSessionId, p.id],
    );

    const o = await signup('Outsider');
    outsiderToken = o.token;

    const upcoming = await request(BASE)
      .post('/api/group-sessions')
      .set('Authorization', `Bearer ${tutorToken}`)
      .send({
        courseId,
        title: 'Still Upcoming Session',
        mode: 'online',
        scheduledStartAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
        durationMinutes: 60,
        pricePerStudent: 20,
        maxSeats: 5,
      })
      .expect(201);
    upcomingSessionId = upcoming.body.id as string;
    await request(BASE)
      .post(`/api/group-sessions/${upcomingSessionId}/join`)
      .set('Authorization', `Bearer ${participantToken}`)
      .expect(201);
  });

  afterAll(async () => {
    await db.query(`DELETE FROM app_user WHERE email LIKE $1`, [`${tag6}_%`]);
    await db.end();
  });

  it('lets a participant review a completed session, and pools it into the tutor average', async () => {
    const beforeDetail = await request(BASE)
      .get(`/api/tutors/${tutorUserId}`)
      .set('Authorization', `Bearer ${participantToken}`)
      .expect(200);
    expect(beforeDetail.body.reviewCount).toBe(0);

    await request(BASE)
      .post(`/api/group-sessions/${completedSessionId}/reviews`)
      .set('Authorization', `Bearer ${participantToken}`)
      .send({ rating: 5, comment: 'Great group session' })
      .expect(201);

    const afterDetail = await request(BASE)
      .get(`/api/tutors/${tutorUserId}`)
      .set('Authorization', `Bearer ${participantToken}`)
      .expect(200);
    expect(afterDetail.body.reviewCount).toBe(1);
    expect(afterDetail.body.averageRating).toBe(5);
  });

  it('rejects reviewing twice (409)', () =>
    request(BASE)
      .post(`/api/group-sessions/${completedSessionId}/reviews`)
      .set('Authorization', `Bearer ${participantToken}`)
      .send({ rating: 4 })
      .expect(409));

  it('rejects a non-participant (403)', () =>
    request(BASE)
      .post(`/api/group-sessions/${completedSessionId}/reviews`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ rating: 3 })
      .expect(403));

  it('rejects reviewing a session that has not completed yet (409)', () =>
    request(BASE)
      .post(`/api/group-sessions/${upcomingSessionId}/reviews`)
      .set('Authorization', `Bearer ${participantToken}`)
      .send({ rating: 5 })
      .expect(409));
});
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/group-sessions.e2e-spec.ts
```
Expected: FAIL — `POST /api/group-sessions/:id/reviews` doesn't exist yet.

- [ ] **Step 3: Implement `createGroupReview`**

Add `ConflictException` (if not already present from Task 4) to the `@nestjs/common` import,
and add `import { CreateReviewDto } from '../reviews/dto/create-review.dto';` to
`api/src/group-sessions/group-sessions.service.ts`. Add this method, above
`getGroupSessionDetail`:

```ts
  /**
   * Leave a review for a completed group session. Gated: only a participant, only once the
   * computed status is `completed`, at most one review per author per group session. No XP
   * hook for V1 (EngagementService.reviewXpOperations() requires a real booking_session id;
   * extending it to group sessions is out of scope here — see the plan's Global
   * Constraints).
   */
  async createGroupReview(userId: string, groupSessionId: string, dto: CreateReviewDto) {
    const uid = toBigId(userId);
    const gsId = toBigId(groupSessionId, 'groupSessionId');

    const gs = await this.prisma.group_session.findUnique({
      where: { id: gsId },
      select: { tutor_id: true, scheduled_start_at: true, duration_minutes: true },
    });
    if (!gs) {
      throw new NotFoundException('Group session not found');
    }
    const participant = await this.prisma.group_session_participant.findUnique({
      where: { group_session_id_student_id: { group_session_id: gsId, student_id: uid } },
    });
    if (!participant) {
      throw new ForbiddenException('You are not a participant in this group session');
    }
    const seatsTaken = await this.prisma.group_session_participant.count({
      where: { group_session_id: gsId },
    });
    const status = this.computeStatus(gs.scheduled_start_at, gs.duration_minutes, seatsTaken, 1);
    if (status !== 'completed') {
      throw new ConflictException('You can only review a completed session');
    }

    const existing = await this.prisma.review.findFirst({
      where: { group_session_id: gsId, author_id: uid },
    });
    if (existing) {
      throw new ConflictException('You have already reviewed this session');
    }

    const review = await this.prisma.review.create({
      data: {
        group_session_id: gsId,
        author_id: uid,
        target_id: gs.tutor_id,
        rating: dto.rating,
        comment: dto.comment ?? null,
      },
      include: {
        app_user_review_author_idToapp_user: { select: { id: true, name: true } },
        app_user_review_target_idToapp_user: { select: { id: true, name: true } },
      },
    });
    return {
      id: review.id.toString(),
      groupSessionId: review.group_session_id!.toString(),
      author: {
        id: review.app_user_review_author_idToapp_user.id.toString(),
        name: review.app_user_review_author_idToapp_user.name,
      },
      target: {
        id: review.app_user_review_target_idToapp_user.id.toString(),
        name: review.app_user_review_target_idToapp_user.name,
      },
      rating: review.rating,
      comment: review.comment,
      createdAt: review.created_at.toISOString(),
    };
  }
```

(`computeStatus(..., 1)` here passes a dummy `maxSeats` of `1` and reuses `seatsTaken` from
the real count purely to satisfy the method's signature — since `seatsTaken >= maxSeats` only
ever affects the `full` vs `upcoming` distinction, and a review is only ever accepted once
status is already `completed`, the `full`-qualifier branch is unreachable here regardless of
what's passed for `maxSeats`. This is intentional reuse of the one `computeStatus` method
rather than a second copy of the completed/in_progress/upcoming date arithmetic.)

- [ ] **Step 4: Add the route**

In `api/src/group-sessions/group-sessions.controller.ts`, add the import:

```ts
import { CreateReviewDto } from '../reviews/dto/create-review.dto';
```

Add the route, anywhere after `join`:

```ts
  @Post(':id/reviews')
  @HttpCode(201)
  review(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: CreateReviewDto) {
    return this.groupSessions.createGroupReview(user.userId, id, dto);
  }
```

- [ ] **Step 5: Rebuild and restart the API server**

```bash
cd api && npm run build
```
Stop any running `node dist/main.js` process, then start it again.

- [ ] **Step 6: Run the tests to verify they pass**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/group-sessions.e2e-spec.ts
```
Expected: PASS, all tests in the file green.

- [ ] **Step 7: Full e2e suite regression check**

```bash
cd api && npm run test:e2e
```
Expected: PASS except the pre-existing, unrelated `subscriptions.e2e-spec.ts` failures
(`SUBSCRIPTION_PRICE_ZMW` unset in this dev environment — a known baseline condition, not a
regression).

- [ ] **Step 8: Commit**

```bash
git add api/src/group-sessions api/test/group-sessions.e2e-spec.ts
git commit -m "feat(api): add group session review endpoint"
```

---

### Task 8: Flutter — data layer (models + API client)

**Files:**
- Modify: `app/lib/core/models.dart`
- Modify: `app/lib/core/peer_api.dart`

**Interfaces:**
- Consumes: nothing new — the JSON shapes Tasks 2–7 added.
- Produces: `GroupSessionSummary`, `GroupSessionDetail`, `GroupSessionParticipant`,
  `GroupMessage` model classes; `PeerApi` methods `searchGroupSessions`, `groupSession`,
  `createGroupSession`, `joinGroupSession`, `myGroupSessions`, `groupMessages`,
  `sendGroupMessage`, `createGroupReview`. Tasks 9–11 consume these exact names/signatures.

- [ ] **Step 1: Add the model classes**

In `app/lib/core/models.dart`, add after the `TutorSummary` class (these reuse the existing
`Ref` and `Course` classes already defined at the top of this file):

```dart
class GroupSessionSummary {
  GroupSessionSummary({
    required this.id,
    required this.tutor,
    required this.tutorRating,
    required this.tutorReviewCount,
    required this.course,
    required this.title,
    required this.mode,
    required this.meetupLocation,
    required this.scheduledStartAt,
    required this.durationMinutes,
    required this.pricePerStudent,
    required this.maxSeats,
    required this.seatsTaken,
    required this.status,
  });
  final String id;
  final Ref tutor;
  final double tutorRating;
  final int tutorReviewCount;
  final Course course;
  final String title;
  final String mode; // 'online' | 'in_person'
  final Ref? meetupLocation;
  final DateTime scheduledStartAt;
  final int durationMinutes;
  final double pricePerStudent;
  final int maxSeats;
  final int seatsTaken;
  final String status; // 'upcoming' | 'in_progress' | 'completed' | 'full'

  DateTime get scheduledEndAt => scheduledStartAt.add(Duration(minutes: durationMinutes));

  factory GroupSessionSummary.fromJson(Map<String, dynamic> j) => GroupSessionSummary(
        id: j['id'] as String,
        tutor: Ref((j['tutor'] as Map<String, dynamic>)['id'] as String, (j['tutor'] as Map<String, dynamic>)['name'] as String),
        tutorRating: ((j['tutor'] as Map<String, dynamic>)['averageRating'] as num?)?.toDouble() ?? 0,
        tutorReviewCount: (j['tutor'] as Map<String, dynamic>)['reviewCount'] as int? ?? 0,
        course: Course.fromJson(j['course'] as Map<String, dynamic>),
        title: j['title'] as String,
        mode: j['mode'] as String,
        meetupLocation: j['meetupLocation'] == null ? null : Ref.fromJson(j['meetupLocation'] as Map<String, dynamic>),
        scheduledStartAt: DateTime.parse(j['scheduledStartAt'] as String),
        durationMinutes: j['durationMinutes'] as int,
        pricePerStudent: (j['pricePerStudent'] as num).toDouble(),
        maxSeats: j['maxSeats'] as int,
        seatsTaken: j['seatsTaken'] as int,
        status: j['status'] as String,
      );
}

class GroupSessionParticipant {
  GroupSessionParticipant({required this.id, required this.name, required this.joinedAt});
  final String id;
  final String name;
  final DateTime joinedAt;
  factory GroupSessionParticipant.fromJson(Map<String, dynamic> j) => GroupSessionParticipant(
        id: j['id'] as String,
        name: j['name'] as String,
        joinedAt: DateTime.parse(j['joinedAt'] as String),
      );
}

class GroupSessionDetail {
  GroupSessionDetail({
    required this.id,
    required this.tutor,
    required this.tutorRating,
    required this.tutorReviewCount,
    required this.course,
    required this.title,
    required this.description,
    required this.mode,
    required this.meetupLocation,
    required this.scheduledStartAt,
    required this.durationMinutes,
    required this.pricePerStudent,
    required this.maxSeats,
    required this.seatsTaken,
    required this.status,
    required this.isParticipant,
    required this.isTutor,
    required this.participants,
  });
  final String id;
  final Ref tutor;
  final double tutorRating;
  final int tutorReviewCount;
  final Course course;
  final String title;
  final String? description;
  final String mode;
  final Ref? meetupLocation;
  final DateTime scheduledStartAt;
  final int durationMinutes;
  final double pricePerStudent;
  final int maxSeats;
  final int seatsTaken;
  final String status;
  final bool isParticipant;
  final bool isTutor;
  final List<GroupSessionParticipant>? participants;

  DateTime get scheduledEndAt => scheduledStartAt.add(Duration(minutes: durationMinutes));

  factory GroupSessionDetail.fromJson(Map<String, dynamic> j) => GroupSessionDetail(
        id: j['id'] as String,
        tutor: Ref((j['tutor'] as Map<String, dynamic>)['id'] as String, (j['tutor'] as Map<String, dynamic>)['name'] as String),
        tutorRating: ((j['tutor'] as Map<String, dynamic>)['averageRating'] as num?)?.toDouble() ?? 0,
        tutorReviewCount: (j['tutor'] as Map<String, dynamic>)['reviewCount'] as int? ?? 0,
        course: Course.fromJson(j['course'] as Map<String, dynamic>),
        title: j['title'] as String,
        description: j['description'] as String?,
        mode: j['mode'] as String,
        meetupLocation: j['meetupLocation'] == null ? null : Ref.fromJson(j['meetupLocation'] as Map<String, dynamic>),
        scheduledStartAt: DateTime.parse(j['scheduledStartAt'] as String),
        durationMinutes: j['durationMinutes'] as int,
        pricePerStudent: (j['pricePerStudent'] as num).toDouble(),
        maxSeats: j['maxSeats'] as int,
        seatsTaken: j['seatsTaken'] as int,
        status: j['status'] as String,
        isParticipant: j['isParticipant'] as bool? ?? false,
        isTutor: j['isTutor'] as bool? ?? false,
        participants: j['participants'] == null
            ? null
            : (j['participants'] as List).map((e) => GroupSessionParticipant.fromJson(e as Map<String, dynamic>)).toList(),
      );
}

class GroupMessage {
  GroupMessage({
    required this.id,
    required this.senderId,
    required this.senderName,
    required this.body,
    required this.createdAt,
  });
  final String id;
  final String senderId;
  final String senderName;
  final String body;
  final DateTime createdAt;
  factory GroupMessage.fromJson(Map<String, dynamic> j) => GroupMessage(
        id: j['id'] as String,
        senderId: j['senderId'] as String,
        senderName: j['senderName'] as String,
        body: j['body'] as String,
        createdAt: DateTime.parse(j['createdAt'] as String),
      );
}
```

- [ ] **Step 2: Add the API client methods**

In `app/lib/core/peer_api.dart`, add a new section after the existing `// --- search ---`
section (right after the `tutor(String id)` method):

```dart
  // --- group sessions ---
  Future<Paged<GroupSessionSummary>> searchGroupSessions({
    String? courseId,
    String? universityId,
    int page = 1,
  }) async {
    final params = <String, String>{'page': '$page'};
    if (courseId != null) params['courseId'] = courseId;
    if (universityId != null) params['universityId'] = universityId;
    final q = Uri(queryParameters: params).query;
    return Paged.fromJson(
        await _api.get('/group-sessions?$q') as Map<String, dynamic>, GroupSessionSummary.fromJson);
  }

  Future<GroupSessionDetail> groupSession(String id) async =>
      GroupSessionDetail.fromJson(await _api.get('/group-sessions/$id') as Map<String, dynamic>);

  Future<GroupSessionDetail> createGroupSession({
    required String courseId,
    required String title,
    String? description,
    required String mode,
    String? meetupLocationId,
    required DateTime scheduledStartAt,
    required int durationMinutes,
    required double pricePerStudent,
    required int maxSeats,
  }) async {
    final body = <String, dynamic>{
      'courseId': courseId,
      'title': title,
      'mode': mode,
      'scheduledStartAt': scheduledStartAt.toUtc().toIso8601String(),
      'durationMinutes': durationMinutes,
      'pricePerStudent': pricePerStudent,
      'maxSeats': maxSeats,
    };
    if (description != null && description.isNotEmpty) body['description'] = description;
    if (meetupLocationId != null) body['meetupLocationId'] = meetupLocationId;
    return GroupSessionDetail.fromJson(await _api.post('/group-sessions', body) as Map<String, dynamic>);
  }

  Future<GroupSessionDetail> joinGroupSession(String id) async =>
      GroupSessionDetail.fromJson(await _api.post('/group-sessions/$id/join') as Map<String, dynamic>);

  Future<Paged<GroupSessionSummary>> myGroupSessions({required String role, int page = 1}) async {
    final q = Uri(queryParameters: {'role': role, 'page': '$page'}).query;
    return Paged.fromJson(
        await _api.get('/group-sessions/mine?$q') as Map<String, dynamic>, GroupSessionSummary.fromJson);
  }

  Future<List<GroupMessage>> groupMessages(String groupSessionId) async {
    final res = await _api.get('/group-sessions/$groupSessionId/messages') as Map<String, dynamic>;
    return _list(res['items'], GroupMessage.fromJson);
  }

  Future<GroupMessage> sendGroupMessage(String groupSessionId, String body) async =>
      GroupMessage.fromJson(
          await _api.post('/group-sessions/$groupSessionId/messages', {'body': body}) as Map<String, dynamic>);

  Future<void> createGroupReview(String groupSessionId, int rating, String? comment) => _api.post(
        '/group-sessions/$groupSessionId/reviews',
        {'rating': rating, if (comment != null && comment.isNotEmpty) 'comment': comment},
      );
```

- [ ] **Step 3: Verify with static analysis**

```bash
export PATH="/c/Users/Administrator/flutter/bin:$PATH"
cd app && flutter analyze
```
Expected: no new errors.

- [ ] **Step 4: Commit**

```bash
git add app/lib/core/models.dart app/lib/core/peer_api.dart
git commit -m "feat(app): add group session models and API client methods"
```

---

### Task 9: Flutter — student browse + join (Find tab toggle + detail screen)

**Files:**
- Modify: `app/lib/features/search/search_screen.dart`
- Create: `app/lib/features/search/group_session_detail_screen.dart`

**Interfaces:**
- Consumes: `PeerApi.searchGroupSessions`, `.groupSession`, `.joinGroupSession` (Task 8),
  `GroupSessionSummary`/`GroupSessionDetail` (Task 8).
- Produces: `GroupSessionDetailScreen` widget, constructor
  `GroupSessionDetailScreen({required String groupSessionId})` — Task 11 also navigates to
  this exact screen from the tutor's own group-session list, so its constructor must not
  change without updating that call site too.

- [ ] **Step 1: Add the browse/detail toggle to the search screen**

In `app/lib/features/search/search_screen.dart`, add a field to `_SearchScreenState`
alongside the existing filter fields:

```dart
  bool _showGroupSessions = false;
  bool _loadingGroupSessions = false;
  String? _groupSessionsError;
  Paged<GroupSessionSummary>? _groupSessionResults;
```

Add this import at the top of the file:

```dart
import 'group_session_detail_screen.dart';
```

Add a method to load group sessions, alongside the existing `_search()`:

```dart
  Future<void> _loadGroupSessions() async {
    setState(() {
      _loadingGroupSessions = true;
      _groupSessionsError = null;
    });
    try {
      _groupSessionResults = await _api.searchGroupSessions(courseId: _courseId, universityId: _uniId);
    } catch (e) {
      _groupSessionsError = e.toString();
    } finally {
      if (mounted) setState(() => _loadingGroupSessions = false);
    }
  }
```

In `_pickerCard()`, add a toggle at the very top of the `Column`'s `children`, before the
University dropdown:

```dart
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: SegmentedButton<bool>(
              style: SegmentedButton.styleFrom(
                visualDensity: VisualDensity.compact,
                textStyle: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
              ),
              segments: const [
                ButtonSegment(value: false, label: Text('Tutors')),
                ButtonSegment(value: true, label: Text('Group sessions')),
              ],
              selected: {_showGroupSessions},
              onSelectionChanged: (s) {
                setState(() => _showGroupSessions = s.first);
                if (_showGroupSessions) _loadGroupSessions();
              },
              showSelectedIcon: false,
            ),
          ),
```

Replace `build()` to branch the results area on the toggle:

```dart
  @override
  Widget build(BuildContext context) {
    if (_loadingPicker) return const LoadingView();
    if (_pickerError != null) return ErrorView(_pickerError!, onRetry: _loadUnis);

    return Column(
      children: [
        _pickerCard(),
        Expanded(child: _showGroupSessions ? _groupSessionsResultsArea() : _resultsArea()),
      ],
    );
  }
```

Add a new results-area method for group sessions, alongside the existing `_resultsArea()`:

```dart
  Widget _groupSessionsResultsArea() {
    if (_loadingGroupSessions) return const LoadingView();
    if (_groupSessionsError != null) return ErrorView(_groupSessionsError!, onRetry: _loadGroupSessions);
    final items = _groupSessionResults?.items ?? [];
    if (items.isEmpty) {
      return const EmptyView(
          icon: Icons.groups_rounded,
          title: 'No group sessions yet',
          message: 'Check back soon, or pick a course above to narrow the list.');
    }
    return RefreshIndicator(
      onRefresh: _loadGroupSessions,
      child: ListView.separated(
        padding: const EdgeInsets.all(16),
        itemCount: items.length,
        itemBuilder: (_, i) => _GroupSessionCard(
          session: items[i],
          onTap: () async {
            await Navigator.of(context).push(MaterialPageRoute(
              builder: (_) => GroupSessionDetailScreen(groupSessionId: items[i].id),
            ));
            _loadGroupSessions();
          },
        ),
        separatorBuilder: (_, _) => const SizedBox(height: 12),
      ),
    );
  }
```

Also call `_loadGroupSessions()` whenever the course/university filters change while the
toggle is on group-sessions mode — the simplest correct way is to call it at the end of
`_selectCourse` and `_selectUni` alongside the existing `_search()`/`setState` calls. In
`_selectCourse`, replace:

```dart
  Future<void> _selectCourse(String id) async {
    setState(() => _courseId = id);
    await _search();
  }
```

with:

```dart
  Future<void> _selectCourse(String id) async {
    setState(() => _courseId = id);
    if (_showGroupSessions) {
      await _loadGroupSessions();
    } else {
      await _search();
    }
  }
```

In `_selectUni`, after the existing `if (_schools.length == 1) await _selectSchool(...)` line
and before `if (notify && mounted) setState(() {});`, add:

```dart
    if (_showGroupSessions) await _loadGroupSessions();
```

- [ ] **Step 2: Add the `_GroupSessionCard` widget**

At the bottom of `search_screen.dart`, alongside the existing `_TutorCard` class:

```dart
class _GroupSessionCard extends StatelessWidget {
  const _GroupSessionCard({required this.session, required this.onTap});
  final GroupSessionSummary session;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Card(
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Expanded(child: Text(session.title, style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700))),
              StatusPill(session.status),
            ]),
            const SizedBox(height: 4),
            Text('${session.tutor.name} · ${session.course.code}', style: TextStyle(color: AppColors.inkSoft, fontSize: 13)),
            const SizedBox(height: 6),
            Row(children: [
              Icon(Icons.event_rounded, size: 15, color: AppColors.inkSoft),
              const SizedBox(width: 4),
              Text(DateFormat.MMMd().add_jm().format(session.scheduledStartAt), style: TextStyle(color: AppColors.inkSoft, fontSize: 12.5)),
              const Spacer(),
              Text('K${session.pricePerStudent.toStringAsFixed(0)}/seat',
                  style: TextStyle(fontWeight: FontWeight.w700, color: AppColors.tealDark)),
            ]),
            const SizedBox(height: 4),
            Text('${session.seatsTaken}/${session.maxSeats} seats taken', style: TextStyle(color: AppColors.inkSoft, fontSize: 12.5)),
          ]),
        ),
      ),
    );
  }
}
```

Add `import 'package:intl/intl.dart';` to the top of `search_screen.dart` if it isn't already
imported (check first — this file may not currently import it since the existing `_TutorCard`
doesn't format dates).

- [ ] **Step 3: Create the group session detail screen**

`app/lib/features/search/group_session_detail_screen.dart`:

```dart
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';
import '../../theme/app_theme.dart';

class GroupSessionDetailScreen extends StatefulWidget {
  const GroupSessionDetailScreen({super.key, required this.groupSessionId});
  final String groupSessionId;

  @override
  State<GroupSessionDetailScreen> createState() => _GroupSessionDetailScreenState();
}

class _GroupSessionDetailScreenState extends State<GroupSessionDetailScreen> {
  late final PeerApi _api = context.read<PeerApi>();
  late Future<GroupSessionDetail> _future = _api.groupSession(widget.groupSessionId);
  bool _joining = false;

  void _reload() => setState(() => _future = _api.groupSession(widget.groupSessionId));

  Future<void> _join() async {
    setState(() => _joining = true);
    try {
      await _api.joinGroupSession(widget.groupSessionId);
      if (mounted) {
        showOk(context, 'You\'re in! See you at the session.');
        _reload();
      }
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _joining = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Group session')),
      body: FutureBuilder<GroupSessionDetail>(
        future: _future,
        builder: (context, snap) {
          if (snap.connectionState != ConnectionState.done) return const LoadingView();
          if (snap.hasError) {
            return ErrorView(snap.error.toString(), onRetry: _reload);
          }
          final s = snap.data!;
          return Column(children: [
            Expanded(child: _body(s)),
            _actionBar(s),
          ]);
        },
      ),
    );
  }

  Widget _body(GroupSessionDetail s) {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Row(children: [
          Expanded(child: Text(s.title, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800))),
          StatusPill(s.status),
        ]),
        const SizedBox(height: 4),
        Text('${s.tutor.name} · ${s.course.label}', style: TextStyle(color: AppColors.inkSoft)),
        const SizedBox(height: 18),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              _infoRow(Icons.event_rounded, DateFormat.yMMMd().add_jm().format(s.scheduledStartAt)),
              const SizedBox(height: 8),
              _infoRow(Icons.timer_outlined, '${s.durationMinutes} minutes'),
              const SizedBox(height: 8),
              _infoRow(
                  s.mode == 'online' ? Icons.videocam_outlined : Icons.place_outlined,
                  s.mode == 'online' ? 'Online' : (s.meetupLocation?.name ?? 'In-person')),
              const SizedBox(height: 8),
              _infoRow(Icons.payments_outlined, 'K${s.pricePerStudent.toStringAsFixed(0)} per student'),
              const SizedBox(height: 8),
              _infoRow(Icons.groups_outlined, '${s.seatsTaken}/${s.maxSeats} seats taken'),
            ]),
          ),
        ),
        if (s.description != null && s.description!.isNotEmpty) ...[
          const SizedBox(height: 20),
          const SectionLabel('About this session'),
          Text(s.description!, style: const TextStyle(height: 1.45)),
        ],
        if (s.participants != null) ...[
          const SizedBox(height: 20),
          SectionLabel('Participants (${s.participants!.length})'),
          for (final p in s.participants!)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Row(children: [
                InitialsAvatar(p.name, radius: 16),
                const SizedBox(width: 10),
                Text(p.name, style: const TextStyle(fontWeight: FontWeight.w600)),
              ]),
            ),
        ],
        const SizedBox(height: 8),
      ],
    );
  }

  Widget _infoRow(IconData icon, String text) => Row(children: [
        Icon(icon, size: 18, color: AppColors.inkSoft),
        const SizedBox(width: 8),
        Expanded(child: Text(text)),
      ]);

  Widget _actionBar(GroupSessionDetail s) {
    if (s.isTutor || s.isParticipant || s.status != 'upcoming') {
      return const SizedBox.shrink();
    }
    return SafeArea(
      minimum: const EdgeInsets.all(16),
      child: FilledButton.icon(
        onPressed: _joining ? null : _join,
        icon: _joining
            ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2.2, color: Colors.white))
            : const Icon(Icons.check_circle_outline_rounded),
        label: Text(_joining ? 'Joining…' : 'Join session'),
      ),
    );
  }
}
```

Note: `_actionBar` hides the Join button for `status == 'full'` too (since `'upcoming'` is
the only status it checks against) — a full session correctly shows no join action, matching
the backend's own 409 rejection if it were attempted anyway. The "Rate this session" button
and the chat section are deliberately **not** part of this task — both depend on things Task
10 adds (`ReviewSheet`'s new `isGroupSession` parameter, and the message-loading state) — they
are added there instead, so this task's `flutter analyze` stays green on its own.

- [ ] **Step 4: Verify with static analysis**

```bash
export PATH="/c/Users/Administrator/flutter/bin:$PATH"
cd app && flutter analyze
```
Expected: no new errors.

- [ ] **Step 5: Commit**

```bash
git add app/lib/features/search/search_screen.dart app/lib/features/search/group_session_detail_screen.dart
git commit -m "feat(app): add group session browse toggle and detail/join screen"
```

---

### Task 10: Flutter — group session chat and rating

**Files:**
- Modify: `app/lib/features/search/group_session_detail_screen.dart`
- Modify: `app/lib/features/session/review_sheet.dart`

**Interfaces:**
- Consumes: `PeerApi.groupMessages`, `.sendGroupMessage`, `.createGroupReview` (Task 8).
- Produces: `ReviewSheet` gains an `isGroupSession` parameter — its only other call site
  (inside `session_detail_screen.dart`, the existing one-on-one flow) must keep compiling
  unchanged, since that call site doesn't pass the new parameter and it defaults to `false`.

- [ ] **Step 1: Add the `isGroupSession` parameter to `ReviewSheet`**

In `app/lib/features/session/review_sheet.dart`, replace the widget's constructor and static
`show` method:

```dart
class ReviewSheet extends StatefulWidget {
  const ReviewSheet({
    super.key,
    required this.sessionId,
    required this.targetName,
    this.isGroupSession = false,
  });
  final String sessionId;
  final String targetName;
  final bool isGroupSession;

  static Future<bool?> show(
    BuildContext context, {
    required String sessionId,
    required String targetName,
    bool isGroupSession = false,
  }) {
    return showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      backgroundColor: AppColors.surface,
      builder: (_) => ReviewSheet(sessionId: sessionId, targetName: targetName, isGroupSession: isGroupSession),
    );
  }

  @override
  State<ReviewSheet> createState() => _ReviewSheetState();
}
```

Replace `_submit()`:

```dart
  Future<void> _submit() async {
    setState(() => _submitting = true);
    try {
      if (widget.isGroupSession) {
        await context.read<PeerApi>().createGroupReview(widget.sessionId, _rating, _comment.text.trim());
      } else {
        await context.read<PeerApi>().createReview(widget.sessionId, _rating, _comment.text.trim());
      }
      if (mounted) {
        showOk(context, 'Thanks for your review');
        Navigator.of(context).pop(true);
      }
    } catch (e) {
      if (mounted) {
        showError(context, e);
        setState(() => _submitting = false);
      }
    }
  }
```

- [ ] **Step 2: Add the "Rate this session" block to the group session detail screen**

In `app/lib/features/search/group_session_detail_screen.dart`, add this block inside `_body`,
right after the `if (s.participants != null) ...[ ... ]` block and before the trailing
`const SizedBox(height: 8),`:

```dart
        if (s.status == 'completed' && s.isParticipant) ...[
          const SizedBox(height: 12),
          OutlinedButton.icon(
            onPressed: () async {
              final left = await ReviewSheet.show(context, sessionId: s.id, targetName: s.tutor.name, isGroupSession: true);
              if (left == true) _reload();
            },
            icon: const Icon(Icons.star_outline_rounded),
            label: const Text('Rate this session'),
          ),
        ],
```

This is the first reference to `ReviewSheet` in this file — add the import
`import '../session/review_sheet.dart';` to the top of `group_session_detail_screen.dart`
(Task 9 deliberately did not add it, since Task 9 never references `ReviewSheet` — adding an
unused import there would itself be a `flutter analyze` warning).

- [ ] **Step 3: Add the chat section**

In `app/lib/features/search/group_session_detail_screen.dart`, add these fields to
`_GroupSessionDetailScreenState`:

```dart
  List<GroupMessage> _messages = [];
  bool _loadingMessages = false;
  final _messageController = TextEditingController();
  bool _sendingMessage = false;

  @override
  void dispose() {
    _messageController.dispose();
    super.dispose();
  }
```

Add a method to load messages, and call it once after the detail future resolves. Replace
`_reload()` and add a messages loader:

```dart
  void _reload() => setState(() => _future = _api.groupSession(widget.groupSessionId));

  Future<void> _loadMessages() async {
    setState(() => _loadingMessages = true);
    try {
      _messages = await _api.groupMessages(widget.groupSessionId);
    } catch (_) {
      // Best-effort: a failed message load shouldn't block viewing session details.
    } finally {
      if (mounted) setState(() => _loadingMessages = false);
    }
  }

  Future<void> _sendMessage() async {
    final body = _messageController.text.trim();
    if (body.isEmpty) return;
    setState(() => _sendingMessage = true);
    try {
      await _api.sendGroupMessage(widget.groupSessionId, body);
      _messageController.clear();
      await _loadMessages();
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _sendingMessage = false);
    }
  }
```

Add a chat section to `_body`, right after the participants block (or right after the
existing "Rate this session" block, whichever comes last in the file at this point) and
before the trailing `const SizedBox(height: 8),`, gated on being a participant or the tutor:

```dart
        if (s.isParticipant || s.isTutor) ...[
          const SizedBox(height: 20),
          SectionLabel('Discussion'),
          if (_loadingMessages)
            const Padding(padding: EdgeInsets.symmetric(vertical: 12), child: LoadingView())
          else if (_messages.isEmpty)
            Text('No messages yet — say hello.', style: TextStyle(color: AppColors.inkSoft))
          else
            for (final m in _messages)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(m.senderName, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                  Text(m.body, style: const TextStyle(height: 1.35)),
                ]),
              ),
          Row(children: [
            Expanded(
              child: TextField(
                controller: _messageController,
                decoration: const InputDecoration(hintText: 'Message the group…', isDense: true),
              ),
            ),
            const SizedBox(width: 8),
            IconButton(
              onPressed: _sendingMessage ? null : _sendMessage,
              icon: const Icon(Icons.send_rounded),
            ),
          ]),
        ],
```

Trigger the initial message load once the detail future resolves — in `build()`'s
`FutureBuilder`, right after `final s = snap.data!;`, add:

```dart
          final s = snap.data!;
          if (s.isParticipant || s.isTutor) {
            if (_messages.isEmpty && !_loadingMessages) _loadMessages();
          }
```

(This lazily triggers exactly once per successful load, since `_loadMessages()` sets
`_loadingMessages = true` immediately via `setState`, which re-runs `build()` and the guard
then sees `_loadingMessages == true` and skips re-triggering. Once messages arrive, the guard
sees `_messages.isEmpty == false` and stops re-triggering on further rebuilds too — e.g. after
sending a message, `_loadMessages()` is called explicitly from `_sendMessage()`, not through
this guard.)

- [ ] **Step 4: Verify with static analysis**

```bash
export PATH="/c/Users/Administrator/flutter/bin:$PATH"
cd app && flutter analyze
```
Expected: no new errors.

- [ ] **Step 5: Manual pixel-verification**

Per this project's established practice, run the app and exercise the flow (rebuild the
backend server first so all the group-session endpoints from Tasks 1–7 are live):

```bash
export PATH="/c/Users/Administrator/flutter/bin:$PATH"
cd app && flutter run -d web-server --release --web-port=8093
```

Using the fresh-tab / explicit-resize / navigate / wait / reload-once / wait recipe this
project has established for Flutter-web verification. Confirm: the Find-tab toggle switches
between Tutors and Group sessions; a group session card shows the right price/seats/status;
tapping through to detail shows all info fields; joining works and the button disappears
once joined; the chat section appears for a participant and messages send/appear; check both
light and dark mode.

- [ ] **Step 6: Commit**

```bash
git add app/lib/features/search/group_session_detail_screen.dart app/lib/features/session/review_sheet.dart
git commit -m "feat(app): add group session chat and rating"
```

---

### Task 11: Flutter — tutor create-session form + home screen section

**Files:**
- Create: `app/lib/features/tutor/create_group_session_screen.dart`
- Modify: `app/lib/features/tutor/tutor_home_screen.dart`

**Interfaces:**
- Consumes: `PeerApi.createGroupSession`, `.myGroupSessions` (Task 8),
  `GroupSessionDetailScreen` (Task 9, reused unchanged for the tutor's own sessions too — its
  `isTutor`/roster/chat sections already handle the tutor's view correctly since they're
  derived from the same `GroupSessionDetail.isTutor` flag).

- [ ] **Step 1: Create the group session creation form**

`app/lib/features/tutor/create_group_session_screen.dart`:

```dart
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../../core/models.dart';
import '../../core/peer_api.dart';
import '../../shared/widgets.dart';

/// Create a group tutoring session (V1). Course choices are restricted to courses the
/// signed-in tutor already teaches (their own tutor_specialization list) — passed in from
/// the caller rather than re-fetched here, since MyTutorProfile already has it.
class CreateGroupSessionScreen extends StatefulWidget {
  const CreateGroupSessionScreen({super.key, required this.courses, required this.universityId});
  final List<Course> courses;
  final String universityId;

  @override
  State<CreateGroupSessionScreen> createState() => _CreateGroupSessionScreenState();
}

class _CreateGroupSessionScreenState extends State<CreateGroupSessionScreen> {
  late final PeerApi _api = context.read<PeerApi>();

  String? _courseId;
  final _title = TextEditingController();
  final _description = TextEditingController();
  String _mode = 'online';
  List<Ref> _locations = [];
  String? _locationId;
  DateTime? _date;
  TimeOfDay? _time;
  final _duration = TextEditingController(text: '60');
  final _price = TextEditingController();
  final _maxSeats = TextEditingController(text: '10');

  bool _loadingLocations = true;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _loadLocations();
  }

  Future<void> _loadLocations() async {
    try {
      _locations = await _api.meetupLocations(widget.universityId);
    } finally {
      if (mounted) setState(() => _loadingLocations = false);
    }
  }

  @override
  void dispose() {
    _title.dispose();
    _description.dispose();
    _duration.dispose();
    _price.dispose();
    _maxSeats.dispose();
    super.dispose();
  }

  bool get _canSubmit =>
      !_submitting &&
      _courseId != null &&
      _title.text.trim().isNotEmpty &&
      _date != null &&
      _time != null &&
      (_mode == 'online' || _locationId != null);

  Future<void> _pickDate() async {
    final now = DateTime.now();
    final picked = await showDatePicker(
        context: context, initialDate: now, firstDate: now, lastDate: now.add(const Duration(days: 365)));
    if (picked != null) setState(() => _date = picked);
  }

  Future<void> _pickTime() async {
    final picked = await showTimePicker(context: context, initialTime: TimeOfDay.now());
    if (picked != null) setState(() => _time = picked);
  }

  Future<void> _submit() async {
    final start = DateTime(_date!.year, _date!.month, _date!.day, _time!.hour, _time!.minute);
    setState(() => _submitting = true);
    try {
      await _api.createGroupSession(
        courseId: _courseId!,
        title: _title.text.trim(),
        description: _description.text.trim(),
        mode: _mode,
        meetupLocationId: _mode == 'in_person' ? _locationId : null,
        scheduledStartAt: start,
        durationMinutes: int.parse(_duration.text.trim()),
        pricePerStudent: double.parse(_price.text.trim()),
        maxSeats: int.parse(_maxSeats.text.trim()),
      );
      if (mounted) {
        showOk(context, 'Group session created');
        Navigator.of(context).pop(true);
      }
    } catch (e) {
      if (mounted) {
        showError(context, e);
        setState(() => _submitting = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Create group session')),
      body: _loadingLocations
          ? const LoadingView()
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                const SectionLabel('Course'),
                DropdownButtonFormField<String>(
                  initialValue: _courseId,
                  isExpanded: true,
                  hint: const Text('Select course'),
                  items: [
                    for (final c in widget.courses) DropdownMenuItem(value: c.id, child: Text(c.label, overflow: TextOverflow.ellipsis)),
                  ],
                  onChanged: (v) => setState(() => _courseId = v),
                ),
                const SizedBox(height: 16),
                const SectionLabel('Title'),
                TextField(controller: _title, decoration: const InputDecoration(hintText: 'e.g. Calculus Revision')),
                const SizedBox(height: 16),
                const SectionLabel('Description (optional)'),
                TextField(controller: _description, minLines: 2, maxLines: 4),
                const SizedBox(height: 16),
                const SectionLabel('Mode'),
                SegmentedButton<String>(
                  segments: const [
                    ButtonSegment(value: 'online', label: Text('Online')),
                    ButtonSegment(value: 'in_person', label: Text('In-person')),
                  ],
                  selected: {_mode},
                  onSelectionChanged: (s) => setState(() => _mode = s.first),
                  showSelectedIcon: false,
                ),
                if (_mode == 'in_person' && _locations.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  DropdownButtonFormField<String>(
                    initialValue: _locationId,
                    isExpanded: true,
                    decoration: const InputDecoration(labelText: 'Meetup spot'),
                    items: [for (final l in _locations) DropdownMenuItem(value: l.id, child: Text(l.name))],
                    onChanged: (v) => setState(() => _locationId = v),
                  ),
                ],
                const SizedBox(height: 16),
                const SectionLabel('Date & time'),
                Row(children: [
                  Expanded(
                    child: OutlinedButton(
                      onPressed: _pickDate,
                      child: Text(_date == null ? 'Pick date' : '${_date!.year}-${_date!.month}-${_date!.day}'),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: OutlinedButton(
                      onPressed: _pickTime,
                      child: Text(_time == null ? 'Pick time' : _time!.format(context)),
                    ),
                  ),
                ]),
                const SizedBox(height: 16),
                Row(children: [
                  Expanded(
                    child: TextField(
                      controller: _duration,
                      keyboardType: TextInputType.number,
                      inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                      decoration: const InputDecoration(labelText: 'Duration', suffixText: 'min'),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: TextField(
                      controller: _maxSeats,
                      keyboardType: TextInputType.number,
                      inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                      decoration: const InputDecoration(labelText: 'Max seats'),
                    ),
                  ),
                ]),
                const SizedBox(height: 12),
                TextField(
                  controller: _price,
                  keyboardType: TextInputType.number,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                  decoration: const InputDecoration(labelText: 'Price per student', prefixText: 'K '),
                ),
              ],
            ),
      bottomNavigationBar: SafeArea(
        minimum: const EdgeInsets.all(16),
        child: FilledButton(
          onPressed: _canSubmit ? _submit : null,
          child: _submitting
              ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white))
              : const Text('Create session'),
        ),
      ),
    );
  }
}
```

- [ ] **Step 2: Add a "Group sessions" section + create entry to the tutor home screen**

In `app/lib/features/tutor/tutor_home_screen.dart`, add the imports:

```dart
import '../search/group_session_detail_screen.dart';
import 'create_group_session_screen.dart';
```

Add fields and a loader to `_TutorHomeScreenState`, alongside the existing `_future`:

```dart
  late Future<Paged<GroupSessionSummary>> _groupSessionsFuture = _api.myGroupSessions(role: 'tutor');
  late Future<MyTutorProfile> _profileFuture = _api.myTutorProfile();
```

Update `_reload()`:

```dart
  void _reload() {
    setState(() {
      _future = _api.sessions(role: 'tutor');
      _groupSessionsFuture = _api.myGroupSessions(role: 'tutor');
    });
  }
```

Add a method to open the creation screen, and a "Group sessions" section to the build method.
Replace the `build()` method's `ListView` children list — insert a new section **after** the
existing `Active`/`requests` sections and **before** the closing `]),`:

```dart
            SectionLabel(active.isEmpty ? 'Active' : 'Active (${active.length})'),
            if (active.isEmpty)
              Text('Nothing active right now.', style: TextStyle(color: AppColors.inkSoft))
            else
              ...active.map(_activeCard),
            const SizedBox(height: 20),
            Row(children: [
              const Expanded(child: SectionLabel('Group sessions')),
              TextButton.icon(
                onPressed: _createGroupSession,
                icon: const Icon(Icons.add_circle_outline_rounded, size: 18),
                label: const Text('Create'),
              ),
            ]),
            FutureBuilder<Paged<GroupSessionSummary>>(
              future: _groupSessionsFuture,
              builder: (context, snap) {
                if (snap.connectionState != ConnectionState.done) return const LoadingView();
                if (snap.hasError) {
                  return ErrorView(snap.error.toString(),
                      onRetry: () => setState(() => _groupSessionsFuture = _api.myGroupSessions(role: 'tutor')));
                }
                final items = snap.data!.items;
                if (items.isEmpty) {
                  return Text('No group sessions yet — create one above.', style: TextStyle(color: AppColors.inkSoft));
                }
                return Column(children: [
                  for (final s in items)
                    Card(
                      margin: const EdgeInsets.only(bottom: 12),
                      child: InkWell(
                        borderRadius: BorderRadius.circular(16),
                        onTap: () async {
                          await Navigator.of(context).push(MaterialPageRoute(
                            builder: (_) => GroupSessionDetailScreen(groupSessionId: s.id),
                          ));
                          _reload();
                        },
                        child: Padding(
                          padding: const EdgeInsets.all(14),
                          child: Row(children: [
                            Expanded(
                              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                Text(s.title, style: const TextStyle(fontWeight: FontWeight.w700)),
                                const SizedBox(height: 2),
                                Text('${s.course.code} · ${s.seatsTaken}/${s.maxSeats} seats',
                                    style: TextStyle(color: AppColors.inkSoft, fontSize: 13)),
                              ]),
                            ),
                            StatusPill(s.status),
                          ]),
                        ),
                      ),
                    ),
                ]);
              },
            ),
```

Add the `_createGroupSession` method, alongside the existing `_act` method:

```dart
  Future<void> _createGroupSession() async {
    final profile = await _profileFuture;
    if (!mounted) return;
    final created = await Navigator.of(context).push<bool>(MaterialPageRoute(
      builder: (_) => CreateGroupSessionScreen(
        courses: profile.specializations,
        universityId: profile.university?.id ?? '',
      ),
    ));
    if (created == true) _reload();
  }
```

- [ ] **Step 3: Verify with static analysis**

```bash
export PATH="/c/Users/Administrator/flutter/bin:$PATH"
cd app && flutter analyze
```
Expected: no new errors.

- [ ] **Step 4: Manual pixel-verification**

Continuing from Task 10's running `flutter run -d web-server` session (or restart it): as a
tutor, confirm the "Group sessions" section and "Create" button appear on the Home tab;
create a session end-to-end and confirm it appears in the list with the right status; tap
through to its detail screen and confirm the participant roster and chat are visible (since
`isTutor` is true). Check both light and dark mode.

- [ ] **Step 5: Commit**

```bash
git add app/lib/features/tutor/create_group_session_screen.dart app/lib/features/tutor/tutor_home_screen.dart
git commit -m "feat(app): add tutor group session creation and home screen section"
```

---

### Task 12: Admin — read-only group sessions list

**Files:**
- Create: `api/src/admin/admin-group-sessions.service.ts`
- Modify: `api/src/admin/admin.controller.ts`
- Modify: `api/src/admin/admin.module.ts`
- Modify: `api/src/group-sessions/group-sessions.service.ts` (export the status helper as a
  standalone function)
- Test: `api/test/admin.e2e-spec.ts` (or wherever the existing admin read-endpoint tests live
  — check first; if there's a single file, add to it, matching its existing fixture pattern)
- Modify: `admin/src/api.ts`
- Create: `admin/src/pages/GroupSessions.tsx`
- Modify: `admin/src/app/Layout.tsx`
- Modify: `admin/src/main.tsx`

**Interfaces:**
- Produces: `GET /api/admin/group-sessions?page=&pageSize=` (staff, any role — read-only, no
  `@Roles(staff_role.admin)` needed, matching the existing `listUsers`/`getAudit` GET routes
  in this controller) returning
  `{ items: [{id, tutor:{id,name}, course:{id,code,title}, title, scheduledStartAt,
  durationMinutes, seatsTaken, maxSeats, status}], page, pageSize, total }`.
  `export function computeGroupSessionStatus(...)` — a standalone export of the exact same
  logic as `GroupSessionsService`'s private `computeStatus`, so this cross-module read has one
  source of truth for status computation, not a second copy.

- [ ] **Step 1: Export the status-computation helper**

In `api/src/group-sessions/group-sessions.service.ts`, add a standalone exported function
right before the `@Injectable()` class declaration:

```ts
/**
 * Computed, never stored — shared between GroupSessionsService and the read-only admin
 * listing so there is exactly one definition of "upcoming vs in_progress vs completed vs
 * full", not two that could drift.
 */
export function computeGroupSessionStatus(
  scheduledStartAt: Date,
  durationMinutes: number,
  seatsTaken: number,
  maxSeats: number,
): string {
  const now = new Date();
  const end = new Date(scheduledStartAt.getTime() + durationMinutes * 60_000);
  if (now >= end) return 'completed';
  if (now >= scheduledStartAt) return 'in_progress';
  return seatsTaken >= maxSeats ? 'full' : 'upcoming';
}
```

Replace the class's existing private `computeStatus` method body with a one-line delegation
so there is truly only one implementation:

```ts
  private computeStatus(
    scheduledStartAt: Date,
    durationMinutes: number,
    seatsTaken: number,
    maxSeats: number,
  ): string {
    return computeGroupSessionStatus(scheduledStartAt, durationMinutes, seatsTaken, maxSeats);
  }
```

- [ ] **Step 2: Create the admin service**

`api/src/admin/admin-group-sessions.service.ts`:

```ts
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { computeGroupSessionStatus } from '../group-sessions/group-sessions.service';

@Injectable()
export class AdminGroupSessionsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Read-only list of every group session, for staff visibility (V1 has no moderation
   *  actions on group sessions). */
  async listGroupSessions(page: number, pageSize: number) {
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.group_session.count(),
      this.prisma.group_session.findMany({
        orderBy: { scheduled_start_at: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          app_user: { select: { id: true, name: true } },
          course: true,
          group_session_participant: true,
        },
      }),
    ]);
    return {
      items: rows.map((gs) => {
        const seatsTaken = gs.group_session_participant.length;
        return {
          id: gs.id.toString(),
          tutor: { id: gs.app_user.id.toString(), name: gs.app_user.name },
          course: { id: gs.course.id.toString(), code: gs.course.code, title: gs.course.title },
          title: gs.title,
          scheduledStartAt: gs.scheduled_start_at.toISOString(),
          durationMinutes: gs.duration_minutes,
          seatsTaken,
          maxSeats: gs.max_seats,
          status: computeGroupSessionStatus(gs.scheduled_start_at, gs.duration_minutes, seatsTaken, gs.max_seats),
        };
      }),
      page,
      pageSize,
      total,
    };
  }
}
```

- [ ] **Step 3: Wire the route**

In `api/src/admin/admin.controller.ts`, add the import:

```ts
import { AdminGroupSessionsService } from './admin-group-sessions.service';
```

Add `private readonly groupSessions: AdminGroupSessionsService,` to the constructor parameter
list (alongside the existing `private readonly dashboard: AdminDashboardService,` line). Add
the route in the `// --- users (FR-9.2) ---` section's style, anywhere after the `getAudit`
method:

```ts
  @Get('group-sessions')
  listGroupSessions(@Query() q: PaginationQuery) {
    return this.groupSessions.listGroupSessions(q.page, q.pageSize);
  }
```

(`PaginationQuery` is already imported in this file, used by `getAudit` above.)

- [ ] **Step 4: Register the service**

In `api/src/admin/admin.module.ts`, add the import
`import { AdminGroupSessionsService } from './admin-group-sessions.service';` and add
`AdminGroupSessionsService` to the `providers` array.

- [ ] **Step 5: Rebuild, restart, and verify**

```bash
cd api && npm run build
```
Stop any running `node dist/main.js` process, then start it again.

- [ ] **Step 6: Write and run an e2e test**

Read `api/test/admin.e2e-spec.ts` first (if it exists — search `api/test/` for the file that
covers `GET /api/admin/users` or `GET /api/admin/audit` if the name differs) to match its
staff-login fixture pattern exactly, then add:

```ts
  it('lists group sessions for staff', async () => {
    // Reuses whatever staff bearer token / seeded group session this file's existing
    // beforeAll already set up — follow its exact variable names, don't introduce new ones.
    const r = await staffGet('/api/admin/group-sessions').expect(200);
    expect(Array.isArray(r.body.items)).toBe(true);
    expect(r.body).toHaveProperty('total');
  });
```

(This is a minimal smoke test — the create/browse/detail/join/messaging/review test files
from Tasks 2–7 already exhaustively cover `computeGroupSessionStatus`'s correctness; this
test only needs to confirm the admin route wiring and response shape, not re-verify status
logic.)

```bash
cd api && npx jest --config ./test/jest-e2e.json test/admin.e2e-spec.ts
```
Expected: PASS.

- [ ] **Step 7: Add the API client method and types**

In `admin/src/api.ts`, add near the other row interfaces (e.g. right after
`SubscriptionRow`):

```ts
export interface GroupSessionRow {
  id: string
  tutor: { id: string; name: string }
  course: { id: string; code: string; title: string }
  title: string
  scheduledStartAt: string
  durationMinutes: number
  seatsTaken: number
  maxSeats: number
  status: string
}
```

Add to the `api` object, alongside the existing `subscriptions:` entry:

```ts
  groupSessions: (page: number) => raw<Paged<GroupSessionRow>>('GET', `/admin/group-sessions${qs({ page })}`),
```

- [ ] **Step 8: Build the admin page**

`admin/src/pages/GroupSessions.tsx`:

```tsx
import { useState } from 'react'
import { api } from '../api'
import { Empty, ErrorBanner, ListSkeleton, Pager, Pill, fmtDateTime, useAsync } from '../ui'

export function GroupSessions() {
  const [page, setPage] = useState(1)
  const { data, loading, error, reload } = useAsync(() => api.groupSessions(page), [page])

  return (
    <>
      <div className="page-head">
        <div className="eyebrow">Group Sessions</div>
        <h2>Group tutoring sessions</h2>
        <p>Read-only visibility into every scheduled group session (V1 has no moderation actions here).</p>
      </div>

      {loading ? <ListSkeleton /> :
        error ? <ErrorBanner message={error} onRetry={reload} /> :
        !data?.items.length ? <Empty title="No group sessions" hint="None have been created yet." /> :
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Tutor</th><th>Course</th><th>Title</th><th>Scheduled</th><th className="num">Seats</th><th>Status</th></tr>
            </thead>
            <tbody>
              {data.items.map((gs) => (
                <tr key={gs.id}>
                  <td><div className="cell-name">{gs.tutor.name}</div></td>
                  <td><span className="mono">{gs.course.code}</span></td>
                  <td>{gs.title}</td>
                  <td className="mono cell-sub">{fmtDateTime(gs.scheduledStartAt)}</td>
                  <td className="mono" style={{ textAlign: 'right' }}>{gs.seatsTaken}/{gs.maxSeats}</td>
                  <td><Pill value={gs.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      }
      {data && <Pager page={page} pageSize={20} total={data.total} onPage={setPage} />}
    </>
  )
}
```

- [ ] **Step 9: Wire the nav and route**

In `admin/src/app/Layout.tsx`, add a new entry to the `NAV` array (reusing the existing
`users` icon — there is no dedicated group-session icon in this project's icon set yet, and
adding one is out of scope for a read-only V1 page):

```ts
  { to: '/group-sessions', icon: 'users', label: 'Group Sessions', count: () => 0 },
```

Add the matching title to the `TITLES` map:

```ts
  '/group-sessions': 'Group Sessions',
```

In `admin/src/main.tsx`, add the import `import { GroupSessions } from './pages/GroupSessions'`
and the route, alongside the other `<Route>` entries:

```tsx
            <Route path="group-sessions" element={<GroupSessions />} />
```

- [ ] **Step 10: Verify**

```bash
cd admin && npm run dev
```
Load the admin console (port 5174, proxies `/api` → 3000 — the API server must be running),
sign in as staff (`admin@peertute.local` / `ChangeMe123!`), navigate to the new "Group
Sessions" nav item, and confirm it lists the sessions created during earlier manual
verification (Tasks 10–11).

- [ ] **Step 11: Commit**

```bash
git add admin/src api/src/admin api/src/group-sessions api/test/admin.e2e-spec.ts
git commit -m "feat(admin): add read-only group sessions list"
```

---

## Final step: manual pixel-verification and project status update

After all twelve tasks land, do one consolidated final pass if any individual task's manual
verification step was skipped or deferred, then append a "Feature 9 — Group Tutoring Sessions
(V1)" entry to `documentation/PROJECT_STATUS_2026-07-18.md`, following the structure of the
existing Feature entries, and strike the now-shipped item from the "Pending feature work"
list — including whatever the final whole-branch review actually finds, which can't be known
until it runs.
