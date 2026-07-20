# Search filters: location and mode — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let students filter tutor search by the tutor's preferred meetup location and by session mode (in-person / online).

**Architecture:** Add one optional column, `tutor_profile.preferred_meetup_location_id`, pointing at the existing curated per-university `meetup_location` list (already used at booking time — no new concept). "Mode" needs no new field at all: it's derived from the two rate columns that already exist (`default_rate` → in-person, `online_rate` → online). Backend adds two filter params to tutor search; Flutter adds a dropdown + segmented selector to the search screen and a location dropdown to tutor registration.

**Tech Stack:** NestJS 11 + PostgreSQL 16 + Prisma 7 (queries-only, raw-SQL migrations own the schema) for `api/`; Flutter (provider + http) for `app/`.

## Global Constraints

- Raw SQL migrations in `db/migrations/` own the schema; Prisma is queries-only. Never hand-edit `api/prisma/schema.prisma` — always regenerate via `npm run db:pull && npm run db:gen` in `api/` after a migration.
- `preferred_meetup_location_id` is stored unconditionally whenever a tutor sets it — no validation ties it to `default_rate`/`online_rate` being set.
- **Display-only gate:** the preferred meetup location is only *rendered* (tutor search card, tutor detail screen) when `defaultRate != null`. This is a UI rule, not a storage or filter rule — the location filter and the stored value are unaffected by whether `defaultRate` is set.
- A `preferredMeetupLocationId` must belong to the same university as the tutor (or the university being set in the same request) — reject cross-campus references with 400, same pattern `bookings.service.ts` already uses for `meetupLocationId` at booking time.
- Flutter has no HTTP-mocking test harness for `ApiClient`/`PeerApi` (established project constraint) — Flutter tasks are verified with `flutter analyze`, not automated tests.
- Flutter SDK is at `C:\Users\Administrator\flutter` and not on PATH — prepend `C:\Users\Administrator\flutter\bin` (PowerShell) or `/c/Users/Administrator/flutter/bin` (bash) to `PATH` before any `flutter` command.
- Backend e2e tests run as real HTTP calls against a running server (`api/test/*.e2e-spec.ts`, Jest, `maxWorkers: 1`) — not mocks. Postgres must be running and the API server built + started before running them.

---

### Task 1: Database migration — `preferred_meetup_location_id`

**Files:**
- Create: `db/migrations/0012_tutor_preferred_meetup_location.sql`
- Modify (regenerated, not hand-edited): `api/prisma/schema.prisma`

**Interfaces:**
- Produces: `tutor_profile.preferred_meetup_location_id` (nullable BIGINT, FK → `meetup_location.id`, `ON DELETE SET NULL`). After Prisma regeneration this becomes a scalar field `preferred_meetup_location_id: BigInt | null` plus (near-certainly, matching the existing `booking_session` → `meetup_location` pattern) a relation field named `meetup_location` on the Prisma `tutor_profile` model. Task 2 and Task 3 depend on that exact relation field name — this task's last step confirms it.

- [ ] **Step 1: Write the migration**

```sql
-- PeerTute — Tutor preferred meetup location (search location filter, FR-3.7)
-- PostgreSQL 14+ · depends on 0001_init.sql
--
-- Optional per-tutor pointer into the existing curated meetup_location list (already
-- used at booking time, not previously stored on the tutor). No cross-field
-- requirement against default_rate/online_rate — storage is unconditional; the
-- API/app decide when to display it (see design doc
-- documentation/specs/2026-07-20-search-location-mode-filters-design.md).

BEGIN;

ALTER TABLE tutor_profile
    ADD COLUMN preferred_meetup_location_id BIGINT NULL
        REFERENCES meetup_location(id) ON DELETE SET NULL;

CREATE INDEX idx_tutorprofile_preferred_location
    ON tutor_profile(preferred_meetup_location_id);

COMMIT;
```

Save to `db/migrations/0012_tutor_preferred_meetup_location.sql`.

- [ ] **Step 2: Ensure Postgres is running**

Run: `powershell -File db/scripts/pg-dev.ps1 status`
If not running: `powershell -File db/scripts/pg-dev.ps1 start`

- [ ] **Step 3: Apply the migration**

Run (from repo root):
```bash
cd db && npm run migrate
```
Expected: output lists `0012_tutor_preferred_meetup_location.sql` as applied, no errors.

- [ ] **Step 4: Verify the column exists**

Run: `cd db && npm run migrate:status`
Expected: `0012_tutor_preferred_meetup_location.sql` shown as applied (the last entry).

- [ ] **Step 5: Regenerate the Prisma schema and client**

Run (from repo root):
```bash
cd api && npm run db:pull && npm run db:gen
```
Expected: both commands exit 0. `git diff api/prisma/schema.prisma` shows a new `preferred_meetup_location_id` field on `model tutor_profile`, a new relation field (expected name: `meetup_location`), and a new back-relation array field on `model meetup_location` (expected name: `tutor_profile`, plural form per that model's existing `booking_session booking_session[]` pattern).

- [ ] **Step 6: Confirm the exact relation field name**

Run: `grep -n "model tutor_profile" -A 20 api/prisma/schema.prisma`
Read the output and note the exact name of the new relation field (e.g. `meetup_location  meetup_location?  @relation(...)`). Task 2 and Task 3 below are written assuming this field is named `meetup_location` — if Prisma introspection produced a different name (e.g. due to a naming collision), substitute that name in Tasks 2 and 3.

- [ ] **Step 7: Commit**

```bash
git add db/migrations/0012_tutor_preferred_meetup_location.sql api/prisma/schema.prisma
git commit -m "feat(db): add tutor_profile.preferred_meetup_location_id"
```

---

### Task 2: Backend — store and validate a tutor's preferred meetup location

**Files:**
- Modify: `api/src/profiles/dto/tutor-registration.dto.ts`
- Modify: `api/src/profiles/dto/update-tutor-profile.dto.ts`
- Modify: `api/src/profiles/profiles.service.ts`
- Test: `api/test/profiles.e2e-spec.ts`

**Interfaces:**
- Consumes: `PrismaService` (`this.prisma.meetup_location.findUnique`, `this.prisma.tutor_profile.findUnique`/`.update`/`.create`), `toBigId(value: string, field?: string): bigint` from `api/src/common/ids.ts`.
- Produces: `ProfilesService.registerTutor()` and `.updateTutorProfile()` accept an optional `preferredMeetupLocationId: string` in their DTOs and persist it after validating it exists, is active, and belongs to the tutor's university. `ProfilesService.getTutorProfile()` returns `preferredMeetupLocation: { id: string; name: string } | null` in its response — this is the shape Task 3 and the Flutter tasks rely on being returned from `/api/me/tutor-registration`, `/api/me/tutor-profile` (GET and PUT).

- [ ] **Step 1: Write the failing e2e tests**

Open `api/test/profiles.e2e-spec.ts`. Add a `meetupLocationId` variable and fetch it inside the existing "walks the academic hierarchy" test (right after `courseIds` is resolved):

```ts
  let token: string;
  let universityId: string;
  let schoolId: string;
  let programId: string;
  let courseIds: string[];
  let meetupLocationId: string;
```

```ts
  it('walks the academic hierarchy', async () => {
    const unis = await auth(request(BASE).get('/api/universities')).expect(200);
    universityId = unis.body[0].id;
    expect(universityId).toBeTruthy();

    const schools = await auth(
      request(BASE).get(`/api/universities/${universityId}/schools`),
    ).expect(200);
    schoolId = schools.body[0].id;

    const programs = await auth(request(BASE).get(`/api/schools/${schoolId}/programs`)).expect(200);
    programId = programs.body[0].id;

    const courses = await auth(request(BASE).get(`/api/programs/${programId}/courses`)).expect(200);
    courseIds = courses.body.map((c: { id: string }) => c.id);
    expect(courseIds.length).toBeGreaterThanOrEqual(2);

    const locs = await auth(
      request(BASE).get(`/api/universities/${universityId}/meetup-locations`),
    ).expect(200);
    meetupLocationId = locs.body[0].id;
    expect(meetupLocationId).toBeTruthy();
  });
```

Update the "registers as a tutor" test to send and assert `preferredMeetupLocationId`:

```ts
  it('registers as a tutor with specializations', () =>
    auth(request(BASE).post('/api/me/tutor-registration'))
      .send({
        universityId,
        defaultRate: 150.5,
        defaultHours: 2,
        onlineRate: 60,
        preferredMeetupLocationId: meetupLocationId,
        bio: 'CS tutor',
        courseIds: courseIds.slice(0, 2),
      })
      .expect(201)
      .then((r) => {
        expect(r.body.defaultRate).toBe(150.5);
        expect(r.body.onlineRate).toBe(60);
        expect(r.body.preferredMeetupLocation.id).toBe(meetupLocationId);
        expect(r.body.specializations).toHaveLength(2);
        expect(r.body.subscriptionState).toBe('trial');
        expect(r.body.verificationState).toBe('unverified');
      }));
```

Add three new tests after the existing "updates onlineRate independently of defaultRate" test:

```ts
  it('updates preferredMeetupLocationId independently of other fields', () =>
    auth(request(BASE).put('/api/me/tutor-profile'))
      .send({ preferredMeetupLocationId: meetupLocationId })
      .expect(200)
      .then((r) => {
        expect(r.body.preferredMeetupLocation.id).toBe(meetupLocationId);
        expect(r.body.onlineRate).toBe(65); // untouched by this update (set by the previous test)
      }));

  it('rejects an unknown preferredMeetupLocationId (400)', () =>
    auth(request(BASE).put('/api/me/tutor-profile'))
      .send({ preferredMeetupLocationId: '99999999' })
      .expect(400));

  it('rejects a preferredMeetupLocationId from a different campus (400)', async () => {
    const db = new Client({ connectionString: DB_URL });
    await db.connect();
    try {
      const otherUni = await db.query(
        `INSERT INTO university (name) VALUES ($1) RETURNING id`,
        [`Other Uni ${Date.now()}`],
      );
      const otherLoc = await db.query(
        `INSERT INTO meetup_location (university_id, name) VALUES ($1, $2) RETURNING id`,
        [otherUni.rows[0].id, 'Off-campus spot'],
      );
      await auth(request(BASE).put('/api/me/tutor-profile'))
        .send({ preferredMeetupLocationId: String(otherLoc.rows[0].id) })
        .expect(400);
    } finally {
      await db.end();
    }
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

From `api/`, with Postgres running and the server **not yet rebuilt** with this task's implementation (it will 400/500 or return an unexpected shape):

```bash
cd api && npx jest --config ./test/jest-e2e.json test/profiles.e2e-spec.ts
```
Expected: FAIL — the new/updated assertions fail because `preferredMeetupLocationId` isn't recognized yet (either stripped by DTO validation or `preferredMeetupLocation` is `undefined` in the response).

- [ ] **Step 3: Add the DTO field**

In `api/src/profiles/dto/tutor-registration.dto.ts`, add after the `onlineRate` field:

```ts
  @IsOptional()
  @IsNumberString()
  preferredMeetupLocationId?: string;
```

In `api/src/profiles/dto/update-tutor-profile.dto.ts`, add the same field after `onlineRate`:

```ts
  @IsOptional()
  @IsNumberString()
  preferredMeetupLocationId?: string;
```

- [ ] **Step 4: Implement validation and persistence in `profiles.service.ts`**

Add a private helper method (place it in the `// --- helpers ---` section, near `assertUniversityExists`):

```ts
  private async resolvePreferredMeetupLocationId(
    idString: string,
    universityId: bigint,
  ): Promise<bigint> {
    const id = toBigId(idString, 'preferredMeetupLocationId');
    const loc = await this.prisma.meetup_location.findUnique({ where: { id } });
    if (!loc || !loc.is_active) {
      throw new BadRequestException('Meetup location not found');
    }
    if (loc.university_id !== universityId) {
      throw new BadRequestException("Meetup location is not on the tutor's campus");
    }
    return id;
  }
```

Update `registerTutor()` to resolve and persist it:

```ts
  async registerTutor(userId: string, dto: TutorRegistrationDto) {
    const uid = toBigId(userId);
    const existing = await this.prisma.tutor_profile.findUnique({
      where: { user_id: uid },
    });
    if (existing) {
      throw new ConflictException('Already registered as a tutor');
    }

    const universityId = toBigId(dto.universityId, 'universityId');
    await this.assertUniversityExists(universityId);
    const courseIds = await this.resolveCourseIds(dto.courseIds ?? []);
    const preferredMeetupLocationId = dto.preferredMeetupLocationId
      ? await this.resolvePreferredMeetupLocationId(dto.preferredMeetupLocationId, universityId)
      : null;

    await this.prisma.$transaction([
      this.prisma.app_user.update({
        where: { id: uid },
        data: { is_tutor: true },
      }),
      this.prisma.tutor_profile.create({
        data: {
          user_id: uid,
          university_id: universityId,
          default_rate: dto.defaultRate ?? null,
          default_hours: dto.defaultHours ?? null,
          online_rate: dto.onlineRate ?? null,
          preferred_meetup_location_id: preferredMeetupLocationId,
          bio: dto.bio ?? null,
          // trial clock intentionally NOT started here — it starts at the first confirmed
          // booking (FR-7.1). subscription/verification states default in the schema.
        },
      }),
      this.prisma.tutor_specialization.createMany({
        data: courseIds.map((course_id) => ({ tutor_id: uid, course_id })),
        skipDuplicates: true,
      }),
    ]);

    return this.getTutorProfile(userId);
  }
```

Update `getTutorProfile()` to include and return the location:

```ts
  async getTutorProfile(userId: string) {
    const p = await this.prisma.tutor_profile.findUnique({
      where: { user_id: toBigId(userId) },
      include: {
        university: true,
        meetup_location: true,
        tutor_specialization: {
          include: { course: true },
          orderBy: { course_id: 'asc' },
        },
      },
    });
    if (!p) {
      throw new NotFoundException('Tutor profile not found');
    }
    return {
      userId: p.user_id.toString(),
      university: p.university
        ? { id: p.university.id.toString(), name: p.university.name }
        : null,
      verificationState: p.verification_state,
      defaultRate: p.default_rate == null ? null : Number(p.default_rate),
      defaultHours: p.default_hours,
      onlineRate: p.online_rate == null ? null : Number(p.online_rate),
      preferredMeetupLocation: p.meetup_location
        ? { id: p.meetup_location.id.toString(), name: p.meetup_location.name }
        : null,
      bio: p.bio,
      subscriptionState: p.subscription_state,
      strikeCount: p.strike_count,
      noShowCount: p.no_show_count,
      engagementBoost: Number(p.engagement_boost),
      specializations: p.tutor_specialization.map((ts) => ({
        id: ts.course.id.toString(),
        code: ts.course.code,
        title: ts.course.title,
      })),
    };
  }
```

Replace `updateTutorProfile()` — it now needs the tutor's current `university_id` to validate a location against when `universityId` isn't part of this same update, so it fetches the row directly instead of calling `assertTutorExists`:

```ts
  async updateTutorProfile(userId: string, dto: UpdateTutorProfileDto) {
    const uid = toBigId(userId);
    const existing = await this.prisma.tutor_profile.findUnique({
      where: { user_id: uid },
    });
    if (!existing) {
      throw new NotFoundException(
        'Tutor profile not found — register as a tutor first',
      );
    }

    let universityId: bigint | undefined;
    if (dto.universityId !== undefined) {
      universityId = toBigId(dto.universityId, 'universityId');
      await this.assertUniversityExists(universityId);
    }

    let preferredMeetupLocationId: bigint | undefined;
    if (dto.preferredMeetupLocationId !== undefined) {
      const effectiveUniversityId = universityId ?? existing.university_id;
      if (!effectiveUniversityId) {
        throw new BadRequestException(
          'Set a university before a preferred meetup location',
        );
      }
      preferredMeetupLocationId = await this.resolvePreferredMeetupLocationId(
        dto.preferredMeetupLocationId,
        effectiveUniversityId,
      );
    }

    await this.prisma.tutor_profile.update({
      where: { user_id: uid },
      data: {
        ...(universityId !== undefined ? { university_id: universityId } : {}),
        ...(dto.defaultRate !== undefined
          ? { default_rate: dto.defaultRate }
          : {}),
        ...(dto.defaultHours !== undefined
          ? { default_hours: dto.defaultHours }
          : {}),
        ...(dto.onlineRate !== undefined
          ? { online_rate: dto.onlineRate }
          : {}),
        ...(preferredMeetupLocationId !== undefined
          ? { preferred_meetup_location_id: preferredMeetupLocationId }
          : {}),
        ...(dto.bio !== undefined ? { bio: dto.bio } : {}),
      },
    });
    return this.getTutorProfile(userId);
  }
```

(`assertTutorExists` remains used by `setSpecializations` and `submitVerification` — do not remove it.)

- [ ] **Step 5: Rebuild and restart the API server**

```bash
cd api && npm run build
```
Stop any running `node dist/main.js` process, then start it again: `node dist/main.js` (port 3000, run in background or a separate terminal).

- [ ] **Step 6: Run the tests to verify they pass**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/profiles.e2e-spec.ts
```
Expected: PASS, all tests in the file green.

- [ ] **Step 7: Commit**

```bash
git add api/src/profiles/dto/tutor-registration.dto.ts api/src/profiles/dto/update-tutor-profile.dto.ts api/src/profiles/profiles.service.ts api/test/profiles.e2e-spec.ts
git commit -m "feat(api): store and validate tutor preferred meetup location"
```

---

### Task 3: Backend — search and detail filters (location + mode)

**Files:**
- Modify: `api/src/tutors/dto/search-tutors.dto.ts`
- Modify: `api/src/tutors/tutors.service.ts`
- Modify: `api/src/tutors/tutors.controller.ts`
- Test: `api/test/tutors.e2e-spec.ts`

**Interfaces:**
- Consumes: `Prisma.sql`/`Prisma.join` (raw SQL query builder), `toBigId` from `api/src/common/ids.ts`, the `preferredMeetupLocation: { id, name } | null` shape Task 2 established on tutor-profile responses.
- Produces: `SearchTutorsDto` gains `meetupLocationId?: string` and `mode?: 'in_person' | 'online'`. `TutorsService.search()` items and `TutorsService.getTutorDetail()` both return `preferredMeetupLocation: { id: string; name: string } | null` — the shape Flutter's `TutorSummary`/`TutorDetail` models (Task 4) parse.

- [ ] **Step 1: Write the failing e2e tests**

Open `api/test/tutors.e2e-spec.ts`. Add a `locationId` variable near the other `let` declarations:

```ts
  let studentId: string;
  let courseId1: string;
  let courseId2: string;
  let universityId: string;
  let locationId: string;
  const tutors: Record<string, string> = {};
```

In `beforeAll`, right after `courseId1`/`courseId2` are assigned, fetch a location and register two more tutors under `courseId2` (kept off `courseId1` deliberately, so the existing rate-filter assertions on `courseId1` — which check exact `total` counts — stay unaffected):

```ts
    courseId1 = courses.body[0].id;
    courseId2 = courses.body[1].id;

    const locs = await request(BASE)
      .get(`/api/universities/${universityId}/meetup-locations`)
      .set(bearer)
      .expect(200);
    locationId = locs.body[0].id;
```

Then, add `preferredMeetupLocationId: locationId` to T6's existing registration body (it already has `defaultRate`+`onlineRate` set, so it also becomes the fixture for the location filter test):

```ts
    const t6 = await signup('TutorSix', tag);
    const reg6 = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t6.token}`)
      .send({
        universityId,
        defaultRate: 200,
        onlineRate: 20,
        preferredMeetupLocationId: locationId,
        courseIds: [courseId1],
      })
      .expect(201);
    tutors.T6 = reg6.body.userId as string;
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      tutors.T6,
    ]);
```

Add two new tutors under `courseId2` for the mode filter test, right after the T6 block:

```ts
    const t7 = await signup('TutorSeven', tag);
    const reg7 = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t7.token}`)
      .send({ universityId, onlineRate: 50, courseIds: [courseId2] })
      .expect(201);
    tutors.T7 = reg7.body.userId as string; // online-only: no defaultRate
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      tutors.T7,
    ]);

    const t8 = await signup('TutorEight', tag);
    const reg8 = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t8.token}`)
      .send({ universityId, defaultRate: 90, courseIds: [courseId2] })
      .expect(201);
    tutors.T8 = reg8.body.userId as string; // in-person-only: no onlineRate
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      tutors.T8,
    ]);
```

Add new `it` blocks after the existing "matches a tutor via default_rate/online_rate..." test:

```ts
  it('filters by mode', async () => {
    const inPerson = await get(`/api/tutors?courseId=${courseId2}&mode=in_person`).expect(200);
    const inPersonIds = inPerson.body.items.map((i: { id: string }) => i.id);
    expect(inPersonIds).toContain(tutors.T8);
    expect(inPersonIds).not.toContain(tutors.T7);

    const online = await get(`/api/tutors?courseId=${courseId2}&mode=online`).expect(200);
    const onlineIds = online.body.items.map((i: { id: string }) => i.id);
    expect(onlineIds).toContain(tutors.T7);
    expect(onlineIds).not.toContain(tutors.T8);
  });

  it('filters by preferred meetup location', async () => {
    const r = await get(`/api/tutors?courseId=${courseId1}&meetupLocationId=${locationId}`).expect(200);
    const ids = r.body.items.map((i: { id: string }) => i.id);
    expect(ids).toContain(tutors.T6);
    expect(ids).not.toContain(tutors.T1);
  });

  it('returns preferredMeetupLocation on detail when set, null otherwise', async () => {
    await get(`/api/tutors/${tutors.T6}`)
      .expect(200)
      .then((r) => expect(r.body.preferredMeetupLocation.id).toBe(locationId));
    await get(`/api/tutors/${tutors.T1}`)
      .expect(200)
      .then((r) => expect(r.body.preferredMeetupLocation).toBeNull());
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/tutors.e2e-spec.ts
```
Expected: FAIL — `mode`/`meetupLocationId` query params are silently ignored (not yet in the DTO) and `preferredMeetupLocation` is `undefined` in responses.

- [ ] **Step 3: Add the DTO fields**

In `api/src/tutors/dto/search-tutors.dto.ts`, add `IsIn` to the import list:

```ts
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsNumberString,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
```

Add after `maxRate`:

```ts
  @IsOptional()
  @IsNumberString()
  meetupLocationId?: string;

  @IsOptional()
  @IsIn(['in_person', 'online'])
  mode?: 'in_person' | 'online';
```

- [ ] **Step 4: Implement the filters in `tutors.service.ts`**

Add two fields to the `SearchRow` interface:

```ts
interface SearchRow {
  tutor_id: string;
  name: string;
  university_id: string | null;
  university_name: string | null;
  default_rate: number | null;
  default_hours: number | null;
  online_rate: number | null;
  preferred_meetup_location_id: string | null;
  preferred_meetup_location_name: string | null;
  bio: string | null;
  avg_rating: number;
  review_count: number;
  occupied: boolean;
  total_count: number;
}
```

In `search()`, add two more entries to `conditions`, right after the existing `minRate`/`maxRate` block:

```ts
    if (dto.meetupLocationId) {
      conditions.push(
        Prisma.sql`tp.preferred_meetup_location_id = ${toBigId(dto.meetupLocationId, 'meetupLocationId')}`,
      );
    }
    if (dto.mode === 'in_person') {
      conditions.push(Prisma.sql`tp.default_rate IS NOT NULL`);
    }
    if (dto.mode === 'online') {
      conditions.push(Prisma.sql`tp.online_rate IS NOT NULL`);
    }
```

Update the raw SQL query — add the join and two select columns:

```ts
    const rows = await this.prisma.$queryRaw<SearchRow[]>(Prisma.sql`
      SELECT
        u.id::text                                        AS tutor_id,
        u.name                                            AS name,
        tp.university_id::text                            AS university_id,
        univ.name                                         AS university_name,
        tp.default_rate::float                            AS default_rate,
        tp.default_hours::int                              AS default_hours,
        tp.online_rate::float                             AS online_rate,
        tp.preferred_meetup_location_id::text             AS preferred_meetup_location_id,
        pml.name                                          AS preferred_meetup_location_name,
        tp.bio                                            AS bio,
        COALESCE(rv.avg_rating, 0)::float                 AS avg_rating,
        COALESCE(rv.review_count, 0)::int                 AS review_count,
        EXISTS (
          SELECT 1 FROM booking_session bs
          WHERE bs.tutor_id = u.id AND bs.status = 'in_progress'
        )                                                 AS occupied,
        COUNT(*) OVER()::int                              AS total_count
      FROM tutor_profile tp
      JOIN app_user u ON u.id = tp.user_id
      LEFT JOIN university univ ON univ.id = tp.university_id
      LEFT JOIN meetup_location pml ON pml.id = tp.preferred_meetup_location_id
      LEFT JOIN (
        SELECT target_id, AVG(rating)::float AS avg_rating, COUNT(*)::int AS review_count
        FROM review GROUP BY target_id
      ) rv ON rv.target_id = u.id
      WHERE ${where}
      ORDER BY avg_rating DESC, review_count DESC, u.name ASC
      LIMIT ${dto.pageSize} OFFSET ${offset}
    `);
```

Update the `items.map(...)` in the return statement to include the new field:

```ts
    return {
      items: rows.map((r) => ({
        id: r.tutor_id,
        name: r.name,
        university: r.university_id
          ? { id: r.university_id, name: r.university_name }
          : null,
        defaultRate: r.default_rate,
        defaultHours: r.default_hours,
        onlineRate: r.online_rate,
        preferredMeetupLocation: r.preferred_meetup_location_id
          ? { id: r.preferred_meetup_location_id, name: r.preferred_meetup_location_name }
          : null,
        bio: r.bio,
        averageRating: Math.round(r.avg_rating * 100) / 100,
        reviewCount: r.review_count,
        occupied: r.occupied,
      })),
      page: dto.page,
      pageSize: dto.pageSize,
      total: rows.length > 0 ? rows[0].total_count : 0,
    };
```

In `getTutorDetail()`, add `meetup_location: true` to the `include`:

```ts
    const tp = await this.prisma.tutor_profile.findUnique({
      where: { user_id: uid },
      include: {
        app_user: true,
        university: true,
        meetup_location: true,
        tutor_specialization: { include: { course: true }, orderBy: { course_id: 'asc' } },
      },
    });
```

Add `preferredMeetupLocation` to the return object, right after `onlineRate`:

```ts
      onlineRate: tp.online_rate == null ? null : Number(tp.online_rate),
      preferredMeetupLocation: tp.meetup_location
        ? { id: tp.meetup_location.id.toString(), name: tp.meetup_location.name }
        : null,
      bio: tp.bio,
```

- [ ] **Step 5: Update the controller's route comment**

In `api/src/tutors/tutors.controller.ts`:

```ts
  // GET /api/tutors?courseId=&minRate=&maxRate=&universityId=&meetupLocationId=&mode=&q=&availableOnly=&page=&pageSize=
  @Get()
```

- [ ] **Step 6: Rebuild and restart the API server**

```bash
cd api && npm run build
```
Stop any running `node dist/main.js` process, then start it again.

- [ ] **Step 7: Run the tests to verify they pass**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/tutors.e2e-spec.ts
```
Expected: PASS, all tests in the file green (including the pre-existing rate-filter tests scoped to `courseId1`, which must be unaffected by the new `courseId2` tutors).

- [ ] **Step 8: Full e2e suite regression check**

```bash
cd api && npm run test:e2e
```
Expected: PASS. This confirms Task 2's `profiles.e2e-spec.ts` changes and this task's `tutors.e2e-spec.ts` changes don't interact badly with any other suite.

- [ ] **Step 9: Commit**

```bash
git add api/src/tutors/dto/search-tutors.dto.ts api/src/tutors/tutors.service.ts api/src/tutors/tutors.controller.ts api/test/tutors.e2e-spec.ts
git commit -m "feat(api): add location and mode filters to tutor search"
```

---

### Task 4: Flutter — data layer (models + API client)

**Files:**
- Modify: `app/lib/core/models.dart`
- Modify: `app/lib/core/peer_api.dart`

**Interfaces:**
- Consumes: `Ref` class (existing, `app/lib/core/models.dart:1-7`) for the `{id, name}` shape.
- Produces: `TutorSummary.preferredMeetupLocation`, `TutorDetail.preferredMeetupLocation`, `MyTutorProfile.preferredMeetupLocation` (all `Ref?`). `PeerApi.searchTutors()` gains `meetupLocationId`/`mode` params; `PeerApi.registerTutor()` gains a `preferredMeetupLocationId` param. Task 5 and Task 6 consume these.

- [ ] **Step 1: Add `preferredMeetupLocation` to `TutorSummary`**

In `app/lib/core/models.dart`, replace the `TutorSummary` class:

```dart
class TutorSummary {
  TutorSummary({
    required this.id,
    required this.name,
    required this.university,
    required this.defaultRate,
    required this.defaultHours,
    required this.onlineRate,
    required this.preferredMeetupLocation,
    required this.bio,
    required this.averageRating,
    required this.reviewCount,
    required this.occupied,
  });
  final String id;
  final String name;
  final Ref? university;
  final double? defaultRate;
  final int? defaultHours;
  final double? onlineRate;
  final Ref? preferredMeetupLocation;
  final String? bio;
  final double averageRating;
  final int reviewCount;
  final bool occupied;

  factory TutorSummary.fromJson(Map<String, dynamic> j) => TutorSummary(
        id: j['id'] as String,
        name: j['name'] as String,
        university: j['university'] == null ? null : Ref.fromJson(j['university'] as Map<String, dynamic>),
        defaultRate: (j['defaultRate'] as num?)?.toDouble(),
        defaultHours: j['defaultHours'] as int?,
        onlineRate: (j['onlineRate'] as num?)?.toDouble(),
        preferredMeetupLocation:
            j['preferredMeetupLocation'] == null ? null : Ref.fromJson(j['preferredMeetupLocation'] as Map<String, dynamic>),
        bio: j['bio'] as String?,
        averageRating: (j['averageRating'] as num?)?.toDouble() ?? 0,
        reviewCount: j['reviewCount'] as int? ?? 0,
        occupied: j['occupied'] as bool? ?? false,
      );
}
```

- [ ] **Step 2: Add `preferredMeetupLocation` to `TutorDetail`**

Replace the `TutorDetail` class:

```dart
class TutorDetail {
  TutorDetail({
    required this.id,
    required this.name,
    required this.university,
    required this.defaultRate,
    required this.defaultHours,
    required this.onlineRate,
    required this.preferredMeetupLocation,
    required this.bio,
    required this.verificationState,
    required this.occupied,
    required this.averageRating,
    required this.reviewCount,
    required this.specializations,
    required this.reviews,
  });
  final String id;
  final String name;
  final Ref? university;
  final double? defaultRate;
  final int? defaultHours;
  final double? onlineRate;
  final Ref? preferredMeetupLocation;
  final String? bio;
  final String verificationState;
  final bool occupied;
  final double averageRating;
  final int reviewCount;
  final List<Course> specializations;
  final List<ReviewItem> reviews;

  factory TutorDetail.fromJson(Map<String, dynamic> j) => TutorDetail(
        id: j['id'] as String,
        name: j['name'] as String,
        university: j['university'] == null ? null : Ref.fromJson(j['university'] as Map<String, dynamic>),
        defaultRate: (j['defaultRate'] as num?)?.toDouble(),
        defaultHours: j['defaultHours'] as int?,
        onlineRate: (j['onlineRate'] as num?)?.toDouble(),
        preferredMeetupLocation:
            j['preferredMeetupLocation'] == null ? null : Ref.fromJson(j['preferredMeetupLocation'] as Map<String, dynamic>),
        bio: j['bio'] as String?,
        verificationState: j['verificationState'] as String? ?? 'unverified',
        occupied: j['occupied'] as bool? ?? false,
        averageRating: (j['averageRating'] as num?)?.toDouble() ?? 0,
        reviewCount: j['reviewCount'] as int? ?? 0,
        specializations:
            (j['specializations'] as List).map((e) => Course.fromJson(e as Map<String, dynamic>)).toList(),
        reviews: (j['reviews'] as List).map((e) => ReviewItem.fromJson(e as Map<String, dynamic>)).toList(),
      );
}
```

- [ ] **Step 3: Add `preferredMeetupLocation` to `MyTutorProfile`**

Replace the `MyTutorProfile` class:

```dart
class MyTutorProfile {
  MyTutorProfile({
    required this.university,
    required this.verificationState,
    required this.defaultRate,
    required this.defaultHours,
    required this.onlineRate,
    required this.preferredMeetupLocation,
    required this.bio,
    required this.subscriptionState,
    required this.strikeCount,
    required this.noShowCount,
    required this.specializations,
  });
  final Ref? university;
  final String verificationState;
  final double? defaultRate;
  final int? defaultHours;
  final double? onlineRate;
  final Ref? preferredMeetupLocation;
  final String? bio;
  final String subscriptionState;
  final int strikeCount;
  final int noShowCount;
  final List<Course> specializations;

  factory MyTutorProfile.fromJson(Map<String, dynamic> j) => MyTutorProfile(
        university: j['university'] == null ? null : Ref.fromJson(j['university'] as Map<String, dynamic>),
        verificationState: j['verificationState'] as String? ?? 'unverified',
        defaultRate: (j['defaultRate'] as num?)?.toDouble(),
        defaultHours: j['defaultHours'] as int?,
        onlineRate: (j['onlineRate'] as num?)?.toDouble(),
        preferredMeetupLocation:
            j['preferredMeetupLocation'] == null ? null : Ref.fromJson(j['preferredMeetupLocation'] as Map<String, dynamic>),
        bio: j['bio'] as String?,
        subscriptionState: j['subscriptionState'] as String? ?? 'trial',
        strikeCount: j['strikeCount'] as int? ?? 0,
        noShowCount: j['noShowCount'] as int? ?? 0,
        specializations:
            (j['specializations'] as List).map((e) => Course.fromJson(e as Map<String, dynamic>)).toList(),
      );
}
```

- [ ] **Step 4: Thread the new params through `PeerApi`**

In `app/lib/core/peer_api.dart`, replace `searchTutors`:

```dart
  Future<Paged<TutorSummary>> searchTutors({
    String? courseId,
    bool availableOnly = false,
    String? meetupLocationId,
    String? mode,
    int page = 1,
  }) async {
    final params = <String, String>{'page': '$page'};
    if (courseId != null) params['courseId'] = courseId;
    if (availableOnly) params['availableOnly'] = 'true';
    if (meetupLocationId != null) params['meetupLocationId'] = meetupLocationId;
    if (mode != null) params['mode'] = mode;
    final q = Uri(queryParameters: params).query;
    return Paged.fromJson(await _api.get('/tutors?$q') as Map<String, dynamic>, TutorSummary.fromJson);
  }
```

Replace `registerTutor`:

```dart
  Future<void> registerTutor({
    required String universityId,
    double? defaultRate,
    int? defaultHours,
    double? onlineRate,
    String? preferredMeetupLocationId,
    String? bio,
    List<String>? courseIds,
  }) {
    final body = <String, dynamic>{'universityId': universityId};
    if (defaultRate != null) body['defaultRate'] = defaultRate;
    if (defaultHours != null) body['defaultHours'] = defaultHours;
    if (onlineRate != null) body['onlineRate'] = onlineRate;
    if (preferredMeetupLocationId != null) body['preferredMeetupLocationId'] = preferredMeetupLocationId;
    if (bio != null && bio.isNotEmpty) body['bio'] = bio;
    if (courseIds != null && courseIds.isNotEmpty) body['courseIds'] = courseIds;
    return _api.post('/me/tutor-registration', body);
  }
```

- [ ] **Step 5: Verify with static analysis**

```bash
export PATH="/c/Users/Administrator/flutter/bin:$PATH"
cd app && flutter analyze
```
Expected: no new errors (existing warnings, if any, are pre-existing and out of scope). At this point `become_tutor_screen.dart` and `search_screen.dart` don't yet pass the new params — that's expected; `flutter analyze` only checks types, and the new params are all optional so existing call sites remain valid.

- [ ] **Step 6: Commit**

```bash
git add app/lib/core/models.dart app/lib/core/peer_api.dart
git commit -m "feat(app): add preferredMeetupLocation to tutor models and API client"
```

---

### Task 5: Flutter — set preferred meetup location when becoming a tutor

**Files:**
- Modify: `app/lib/features/tutor/become_tutor_screen.dart`

**Interfaces:**
- Consumes: `PeerApi.meetupLocations(String uniId): Future<List<Ref>>` (existing, `app/lib/core/peer_api.dart:21`), `PeerApi.registerTutor({..., String? preferredMeetupLocationId, ...})` (Task 4).

- [ ] **Step 1: Add state for the location list and selection**

In `_BecomeTutorScreenState`, add fields alongside the existing lists:

```dart
  List<Ref> _unis = [];
  List<Ref> _schools = [];
  List<Ref> _programs = [];
  List<Course> _courses = [];
  List<Ref> _locations = [];
  String? _uniId, _schoolId, _programId, _locationId;
  final Set<String> _selectedCourses = {};
```

- [ ] **Step 2: Fetch locations when a university is selected**

Replace `_selectUni`:

```dart
  Future<void> _selectUni(String id, {bool notify = true}) async {
    _uniId = id;
    _schoolId = _programId = null;
    _programs = [];
    _courses = [];
    _locationId = null;
    _selectedCourses.clear();
    _schools = await _api.schools(id);
    _locations = await _api.meetupLocations(id);
    if (_schools.length == 1) await _selectSchool(_schools.first.id, notify: false);
    if (notify && mounted) setState(() {});
  }
```

- [ ] **Step 3: Pass the selection on submit**

Replace `_submit`:

```dart
  Future<void> _submit() async {
    final auth = context.read<AuthService>();
    setState(() => _submitting = true);
    try {
      await _api.registerTutor(
        universityId: _uniId!,
        defaultRate: double.tryParse(_rate.text.trim()),
        defaultHours: int.tryParse(_hours.text.trim()),
        onlineRate: double.tryParse(_onlineRate.text.trim()),
        preferredMeetupLocationId: _locationId,
        bio: _bio.text.trim(),
        courseIds: _selectedCourses.toList(),
      );
      await auth.refreshUser();
      if (mounted) {
        showOk(context, 'You’re a tutor now — submit verification to go live');
        Navigator.of(context).pop();
      }
    } catch (e) {
      if (mounted) {
        showError(context, e);
        setState(() => _submitting = false);
      }
    }
  }
```

- [ ] **Step 4: Add the dropdown to the form**

In `_form()`, insert a new block between the online-rate `TextField` and the "About you" `SectionLabel`:

```dart
        const SizedBox(height: 12),
        TextField(
          controller: _onlineRate,
          keyboardType: TextInputType.number,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
          decoration: const InputDecoration(labelText: 'Online session price (optional)', prefixText: 'K '),
        ),
        if (_locations.isNotEmpty) ...[
          const SizedBox(height: 20),
          const SectionLabel('Preferred meetup spot (optional)'),
          _dropdown(_locationId, _locations.map((l) => (l.id, l.name)).toList(), (v) => setState(() => _locationId = v)),
        ],
        const SizedBox(height: 20),
        const SectionLabel('About you'),
```

(This replaces the existing `TextField(controller: _onlineRate, ...)` block plus the line that follows it — the rest of `_form()` is unchanged.)

- [ ] **Step 5: Verify with static analysis**

```bash
export PATH="/c/Users/Administrator/flutter/bin:$PATH"
cd app && flutter analyze
```
Expected: no new errors.

- [ ] **Step 6: Manual pixel-verification**

Per this project's established practice (documented in `documentation/PROJECT_STATUS_2026-07-18.md` — every substantial feature this session has shipped at least one bug found only at this step), run the app and exercise the flow:

```bash
export PATH="/c/Users/Administrator/flutter/bin:$PATH"
cd app && flutter run -d web-server --release --web-port=8090
```

Open a fresh Browser-pane tab, resize to mobile, navigate to the app, wait ~5s, reload once (navigate again), wait again — this is the documented CanvasKit stabilization workaround. Sign up, go to "Become a tutor", pick a university, and confirm:
- The "Preferred meetup spot (optional)" dropdown appears after the online-rate field, populated with real location names.
- Leaving it unselected and submitting still succeeds (it's optional).
- Selecting one and submitting succeeds.

- [ ] **Step 7: Commit**

```bash
git add app/lib/features/tutor/become_tutor_screen.dart
git commit -m "feat(app): set preferred meetup location when becoming a tutor"
```

---

### Task 6: Flutter — location and mode filters on the search screen

**Files:**
- Modify: `app/lib/features/search/search_screen.dart`

**Interfaces:**
- Consumes: `PeerApi.meetupLocations`, `PeerApi.searchTutors({..., String? meetupLocationId, String? mode, ...})` (Task 4), `TutorSummary.preferredMeetupLocation`/`.defaultRate` (Task 4).

- [ ] **Step 1: Add filter state**

In `_SearchScreenState`, add fields and the "any location" sentinel:

```dart
class _SearchScreenState extends State<SearchScreen> {
  late final PeerApi _api = context.read<PeerApi>();

  static const _anyLocation = '__any__';

  List<Ref> _unis = [];
  List<Ref> _schools = [];
  List<Ref> _programs = [];
  List<Course> _courses = [];
  List<Ref> _locations = [];
  String? _uniId, _schoolId, _programId, _courseId, _locationId;
  bool _availableOnly = false;
  String _mode = 'any';
```

- [ ] **Step 2: Fetch locations and reset the filter when the university changes**

Replace `_selectUni`:

```dart
  Future<void> _selectUni(String id, {bool notify = true}) async {
    _uniId = id;
    _schoolId = _programId = _courseId = null;
    _schools = _programs = [];
    _courses = [];
    _locationId = null;
    _results = null;
    _schools = await _api.schools(id);
    _locations = await _api.meetupLocations(id);
    if (_schools.length == 1) await _selectSchool(_schools.first.id, notify: false);
    if (notify && mounted) setState(() {});
  }
```

- [ ] **Step 3: Pass the filters into the search call**

Replace `_search`:

```dart
  Future<void> _search() async {
    if (_courseId == null) return;
    setState(() {
      _searching = true;
      _searchError = null;
    });
    try {
      _results = await _api.searchTutors(
        courseId: _courseId,
        availableOnly: _availableOnly,
        meetupLocationId: _locationId,
        mode: _mode == 'any' ? null : _mode,
      );
    } catch (e) {
      _searchError = e.toString();
    } finally {
      if (mounted) setState(() => _searching = false);
    }
  }
```

- [ ] **Step 4: Add the location dropdown and mode selector to the filter card**

Replace `_pickerCard()`:

```dart
  Widget _pickerCard() {
    return Container(
      color: AppColors.card,
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (_unis.length > 1)
            _dropdown('University', _uniId, _unis.map((u) => (u.id, u.name)).toList(), (v) => _selectUni(v!)),
          if (_schools.length > 1)
            _dropdown('School', _schoolId, _schools.map((s) => (s.id, s.name)).toList(), (v) => _selectSchool(v!)),
          if (_programs.length > 1)
            _dropdown('Program', _programId, _programs.map((p) => (p.id, p.name)).toList(), (v) => _selectProgram(v!)),
          _dropdown('Course', _courseId, _courses.map((c) => (c.id, c.label)).toList(),
              _courses.isEmpty ? null : (v) => _selectCourse(v!)),
          if (_locations.isNotEmpty)
            _dropdown(
              'Meetup spot',
              _locationId ?? _anyLocation,
              [(_anyLocation, 'Any location'), ..._locations.map((l) => (l.id, l.name))],
              (v) {
                setState(() => _locationId = v == _anyLocation ? null : v);
                _search();
              },
            ),
          const SizedBox(height: 6),
          Row(children: [
            const Text('Mode', style: TextStyle(fontSize: 13.5)),
            const Spacer(),
            SegmentedButton<String>(
              style: SegmentedButton.styleFrom(
                visualDensity: VisualDensity.compact,
                textStyle: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
              ),
              segments: const [
                ButtonSegment(value: 'any', label: Text('Any')),
                ButtonSegment(value: 'in_person', label: Text('In-person')),
                ButtonSegment(value: 'online', label: Text('Online')),
              ],
              selected: {_mode},
              onSelectionChanged: (s) {
                setState(() => _mode = s.first);
                _search();
              },
              showSelectedIcon: false,
            ),
          ]),
          const SizedBox(height: 6),
          Row(children: [
            const Text('Available now only', style: TextStyle(fontSize: 13.5)),
            const Spacer(),
            Switch(
              value: _availableOnly,
              onChanged: (v) {
                setState(() => _availableOnly = v);
                _search();
              },
            ),
          ]),
        ],
      ),
    );
  }
```

- [ ] **Step 5: Show the preferred location on the tutor card, gated on `defaultRate != null`**

In `_TutorCard.build`, insert a new block right after the existing `if (tutor.onlineRate != null) ...` block and before the `if (tutor.bio != null ...)` block:

```dart
                if (tutor.onlineRate != null) ...[
                  const SizedBox(height: 4),
                  Text('K${tutor.onlineRate!.toStringAsFixed(0)} online',
                      style: TextStyle(color: AppColors.inkSoft, fontSize: 12, fontWeight: FontWeight.w600)),
                ],
                if (tutor.defaultRate != null && tutor.preferredMeetupLocation != null) ...[
                  const SizedBox(height: 4),
                  Row(children: [
                    Icon(Icons.place_rounded, size: 14, color: AppColors.inkSoft),
                    const SizedBox(width: 3),
                    Text(tutor.preferredMeetupLocation!.name,
                        style: TextStyle(color: AppColors.inkSoft, fontSize: 12, fontWeight: FontWeight.w600)),
                  ]),
                ],
                if (tutor.bio != null && tutor.bio!.isNotEmpty) ...[
```

(The `if (tutor.bio != null...` line is unchanged — this only adds the new block above it.)

- [ ] **Step 6: Verify with static analysis**

```bash
export PATH="/c/Users/Administrator/flutter/bin:$PATH"
cd app && flutter analyze
```
Expected: no new errors.

- [ ] **Step 7: Manual pixel-verification**

```bash
export PATH="/c/Users/Administrator/flutter/bin:$PATH"
cd app && flutter run -d web-server --release --web-port=8090
```

Using the same fresh-tab / resize / navigate / wait / reload-once / wait recipe as Task 5. In the Find tab, after picking a course:
- Confirm the "Meetup spot" dropdown appears (once a university with locations is resolved) and defaults to "Any location".
- Confirm the Mode segmented control (Any / In-person / Online) appears and changing it re-runs the search.
- Book-end check for the display gate from the design doc: find (or create via the `become_tutor_screen` flow from Task 5) an online-only tutor (no in-person price) with a preferred location set, and confirm their card does **not** show a location line, while a tutor with both an in-person price and a location does.

- [ ] **Step 8: Commit**

```bash
git add app/lib/features/search/search_screen.dart
git commit -m "feat(app): add location and mode filters to tutor search screen"
```

---

### Task 7: Flutter — show preferred meetup location on the tutor detail screen

**Files:**
- Modify: `app/lib/features/search/tutor_detail_screen.dart`

**Interfaces:**
- Consumes: `TutorDetail.defaultRate`/`.preferredMeetupLocation` (Task 4).

- [ ] **Step 1: Add the gated display block**

In `_body(TutorDetail t)`, insert a new block right after the existing hourly-approximation `Wrap` (the one showing `≈ K.../hour`) and before the `if (t.bio != null && t.bio!.isNotEmpty) ...` block:

```dart
        if ((t.defaultRate != null && t.defaultHours != null && t.defaultHours! > 0) ||
            (t.onlineRate != null && t.defaultHours != null && t.defaultHours! > 0)) ...[
          const SizedBox(height: 12),
          Wrap(spacing: 16, runSpacing: 4, children: [
            if (t.defaultRate != null && t.defaultHours != null && t.defaultHours! > 0)
              Text('≈ K${(t.defaultRate! / t.defaultHours!).toStringAsFixed(0)}/hour',
                  style: TextStyle(color: AppColors.inkSoft, fontSize: 13, fontWeight: FontWeight.w600)),
            if (t.onlineRate != null && t.defaultHours != null && t.defaultHours! > 0)
              Text(
                  'Online: K${t.onlineRate!.toStringAsFixed(0)} · ≈ K${(t.onlineRate! / t.defaultHours!).toStringAsFixed(0)}/hour',
                  style: TextStyle(color: AppColors.inkSoft, fontSize: 13, fontWeight: FontWeight.w600)),
          ]),
        ],
        if (t.defaultRate != null && t.preferredMeetupLocation != null) ...[
          const SizedBox(height: 8),
          Row(children: [
            Icon(Icons.place_rounded, size: 16, color: AppColors.inkSoft),
            const SizedBox(width: 4),
            Text('Preferred meetup: ${t.preferredMeetupLocation!.name}',
                style: TextStyle(color: AppColors.inkSoft, fontSize: 13, fontWeight: FontWeight.w600)),
          ]),
        ],
        if (t.bio != null && t.bio!.isNotEmpty) ...[
```

- [ ] **Step 2: Verify with static analysis**

```bash
export PATH="/c/Users/Administrator/flutter/bin:$PATH"
cd app && flutter analyze
```
Expected: no new errors.

- [ ] **Step 3: Manual pixel-verification**

Continuing from Task 6's running `flutter run -d web-server` session (or restart it with the same recipe): open a tutor's detail screen who has both an in-person price and a preferred location set — confirm "Preferred meetup: {name}" renders below the hourly-approximation line, in both light and dark mode (per this project's established dark-mode pixel-verification practice). Open an online-only tutor's detail screen (from Task 6's book-end fixture) and confirm the line does **not** appear despite the location being stored (query `/api/tutors/:id` directly, or check via the DB, to confirm `preferredMeetupLocation` is non-null in the API response even though it's hidden here).

- [ ] **Step 4: Commit**

```bash
git add app/lib/features/search/tutor_detail_screen.dart
git commit -m "feat(app): show preferred meetup location on tutor detail screen"
```

---

## Final step: update the project status doc

After all seven tasks are merged, append a "Feature 7 — Location and mode search filters" entry to `documentation/PROJECT_STATUS_2026-07-18.md` (or a freshly dated copy, per this project's existing pattern of dating that file to the day of the last update), following the structure of the "Feature N" entries already in that file — including whatever the final whole-branch review actually found, which can't be known until it runs.
