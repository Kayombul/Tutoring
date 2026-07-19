# Flexible Tutor Pricing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a tutor publish an hourly rate and an online-session rate, independent of their existing default_rate/default_hours, and show all set rates in search results and tutor detail.

**Architecture:** Two new nullable columns on `tutor_profile` (`hourly_rate`, `online_rate`). Backend DTOs/service/search-SQL are extended to read/write/filter on them alongside the existing `default_rate`. Flutter gets the two new form fields at registration and displays whichever rates are set in search results and tutor detail. Booking creation's freeform `agreedRate`/`agreedPeriod` negotiation is untouched — these rates are reference/display information only.

**Tech Stack:** NestJS 11 + Prisma 7 (queries-only, raw SQL migrations own the schema) + PostgreSQL 16 on the backend; Flutter (provider + http) on the client. No new dependencies.

## Global Constraints

- Golden rule: raw SQL migrations in `db/migrations/` own the schema. Never hand-edit `api/prisma/schema.prisma` — after the migration, regenerate with `db:pull` + `db:gen`, and commit the resulting `schema.prisma` (it's tracked, unlike the generated client directory which is gitignored).
- Migration files are immutable once applied and forward-only.
- `hourlyRate`/`onlineRate` validation in both `TutorRegistrationDto` and `UpdateTutorProfileDto` must exactly match the existing `defaultRate` field's validation: `@IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100000)`.
- e2e tests run with `cd api && npm run test:e2e` against a **live running server**. Postgres must be running (`powershell -File db/scripts/pg-dev.ps1 start`) and the API built and running (`cd api; npm run build; node dist/main.js`) before the test command.
- Prisma model/field names mirror DB column names verbatim (snake_case) — `hourly_rate`/`online_rate` in SQL and Prisma, `hourlyRate`/`onlineRate` at the API/DTO boundary (matching the existing `default_rate`/`defaultRate` split).
- **Out of scope, do not touch:** group session pricing (belongs to the deferred group-tutoring feature), physical-session price, home-visit surcharge, free-consultation flag, wiring rates into booking creation's price computation (that stays freeform `agreedRate`/`agreedPeriod`, unchanged), and building a Flutter "edit my rates after registration" screen (there is currently no Flutter UI at all for `PUT /api/me/tutor-profile` — that gap is pre-existing and this plan does not close it; only the registration form gets the new fields).
- Flutter: colors via `AppColors` static getters, never raw `Theme.of(context)`. `PeerApi` (`app/lib/core/peer_api.dart`) is the single typed API façade.

---

### Task 1: Database migration — `hourly_rate`/`online_rate` columns

**Files:**
- Create: `db/migrations/0010_tutor_pricing.sql`

**Interfaces:**
- Produces: `tutor_profile.hourly_rate NUMERIC(10,2)`, `tutor_profile.online_rate NUMERIC(10,2)`, both nullable. After Prisma regeneration (Task 2 depends on this), the generated client exposes `tutor_profile.hourly_rate` / `tutor_profile.online_rate` as `Decimal | null`.

- [ ] **Step 1: Write the migration file**

```sql
-- PeerTute — Flexible tutor pricing: hourly and online rates
-- PostgreSQL 14+ · depends on 0001_init.sql
--
-- Two new independent, optional rate fields alongside the existing default_rate/
-- default_hours pair. A tutor can set any combination — setting one does not require
-- setting another, per the strategy doc's own pricing philosophy. No FK/enum changes;
-- these are plain nullable numeric columns, same shape as the existing default_rate.

BEGIN;

ALTER TABLE tutor_profile
    ADD COLUMN hourly_rate NUMERIC(10,2) CHECK (hourly_rate >= 0),
    ADD COLUMN online_rate NUMERIC(10,2) CHECK (online_rate >= 0);

COMMIT;
```

- [ ] **Step 2: Confirm Postgres is running and check current migration status**

Run: `powershell -File db/scripts/pg-dev.ps1 status`
Expected: reports the dev Postgres instance running on port 5433. If not, run `powershell -File db/scripts/pg-dev.ps1 start` first.

Run: `cd db && npm run migrate:status`
Expected: `0001_init.sql` through `0009_tutor_analytics.sql` show as applied, `0010_tutor_pricing.sql` shows as pending.

- [ ] **Step 3: Apply the migration**

Run: `cd db && npm run migrate`
Expected: output confirms `0010_tutor_pricing.sql` applied successfully, no checksum errors.

- [ ] **Step 4: Verify the new columns exist**

Run:
```bash
cd db
node -e "const {Client}=require('pg');const c=new Client({connectionString:'postgresql://peertute:peertute@127.0.0.1:5433/peertute'});c.connect().then(()=>c.query(\"SELECT column_name FROM information_schema.columns WHERE table_name='tutor_profile' AND column_name IN ('hourly_rate','online_rate') ORDER BY column_name\")).then(r=>{console.log(r.rows);return c.end();})"
```
Expected: prints 2 rows — `hourly_rate`, `online_rate`.

- [ ] **Step 5: Regenerate the Prisma client and commit schema.prisma**

Run: `cd api && npm run db:pull && npm run db:gen`
Expected: both succeed. `api/prisma/schema.prisma`'s `tutor_profile` model now has `hourly_rate Decimal? @db.Decimal(10, 2)` and `online_rate Decimal? @db.Decimal(10, 2)` fields.

- [ ] **Step 6: Commit**

```bash
git add db/migrations/0010_tutor_pricing.sql api/prisma/schema.prisma
git commit -m "feat(db): add hourly_rate and online_rate columns to tutor_profile"
```

---

### Task 2: Backend — profile DTOs and ProfilesService

**Files:**
- Modify: `api/src/profiles/dto/tutor-registration.dto.ts`
- Modify: `api/src/profiles/dto/update-tutor-profile.dto.ts`
- Modify: `api/src/profiles/profiles.service.ts`
- Test: `api/test/profiles.e2e-spec.ts`

**Interfaces:**
- Consumes: `hourly_rate`/`online_rate` columns from Task 1.
- Produces: `TutorRegistrationDto.hourlyRate?: number`, `TutorRegistrationDto.onlineRate?: number`, `UpdateTutorProfileDto.hourlyRate?: number`, `UpdateTutorProfileDto.onlineRate?: number`. `ProfilesService.registerTutor()`/`updateTutorProfile()`/`getTutorProfile()` responses gain `hourlyRate: number | null` and `onlineRate: number | null` fields. Consumed by Task 4 (Flutter models).

- [ ] **Step 1: Add the new fields to `TutorRegistrationDto`**

In `api/src/profiles/dto/tutor-registration.dto.ts`, add after the existing `defaultHours` field:

```ts
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000)
  hourlyRate?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000)
  onlineRate?: number;
```

- [ ] **Step 2: Add the same fields to `UpdateTutorProfileDto`**

In `api/src/profiles/dto/update-tutor-profile.dto.ts`, add the identical block after the existing `defaultHours` field.

- [ ] **Step 3: Write the failing e2e test — registration returns the new rates**

In `api/test/profiles.e2e-spec.ts`, modify the existing `'registers as a tutor with specializations'` test to also send and assert the new fields:

```ts
  it('registers as a tutor with specializations', () =>
    auth(request(BASE).post('/api/me/tutor-registration'))
      .send({
        universityId,
        defaultRate: 150.5,
        defaultHours: 2,
        hourlyRate: 90,
        onlineRate: 60,
        bio: 'CS tutor',
        courseIds: courseIds.slice(0, 2),
      })
      .expect(201)
      .then((r) => {
        expect(r.body.defaultRate).toBe(150.5);
        expect(r.body.hourlyRate).toBe(90);
        expect(r.body.onlineRate).toBe(60);
        expect(r.body.specializations).toHaveLength(2);
        expect(r.body.subscriptionState).toBe('trial');
        expect(r.body.verificationState).toBe('unverified');
      }));
```

Also add a new test right after it (before `'rejects a duplicate tutor registration (409)'`):

```ts
  it('updates hourlyRate and onlineRate independently of defaultRate', () =>
    auth(request(BASE).put('/api/me/tutor-profile'))
      .send({ hourlyRate: 95, onlineRate: 65 })
      .expect(200)
      .then((r) => {
        expect(r.body.hourlyRate).toBe(95);
        expect(r.body.onlineRate).toBe(65);
        expect(r.body.defaultRate).toBe(150.5); // untouched by this update
      }));
```

- [ ] **Step 4: Run the tests to verify they fail**

Run (with Postgres running and the API built and running — `cd api && npm run build && node dist/main.js` in another terminal):
```bash
cd api && npm run test:e2e -- profiles
```
Expected: FAIL — `r.body.hourlyRate` is `undefined`, not `90`/`95` (the DTO field doesn't reach the response yet).

- [ ] **Step 5: Update `ProfilesService.registerTutor()`**

In `api/src/profiles/profiles.service.ts`, in the `tutor_profile.create({ data: {...} })` block, add the two fields:

```ts
      data: {
        user_id: uid,
        university_id: universityId,
        default_rate: dto.defaultRate ?? null,
        default_hours: dto.defaultHours ?? null,
        hourly_rate: dto.hourlyRate ?? null,
        online_rate: dto.onlineRate ?? null,
        bio: dto.bio ?? null,
      },
```

- [ ] **Step 6: Update `ProfilesService.getTutorProfile()`**

In the same file, in the `getTutorProfile()` return object, add after `defaultHours`:

```ts
    defaultRate: p.default_rate == null ? null : Number(p.default_rate),
    defaultHours: p.default_hours,
    hourlyRate: p.hourly_rate == null ? null : Number(p.hourly_rate),
    onlineRate: p.online_rate == null ? null : Number(p.online_rate),
    bio: p.bio,
```

- [ ] **Step 7: Update `ProfilesService.updateTutorProfile()`**

In the same file, in the `tutor_profile.update({ data: {...} })` block, add after the `defaultHours` spread:

```ts
      data: {
        ...(universityId !== undefined ? { university_id: universityId } : {}),
        ...(dto.defaultRate !== undefined ? { default_rate: dto.defaultRate } : {}),
        ...(dto.defaultHours !== undefined ? { default_hours: dto.defaultHours } : {}),
        ...(dto.hourlyRate !== undefined ? { hourly_rate: dto.hourlyRate } : {}),
        ...(dto.onlineRate !== undefined ? { online_rate: dto.onlineRate } : {}),
        ...(dto.bio !== undefined ? { bio: dto.bio } : {}),
      },
```

- [ ] **Step 8: Run the tests to verify they pass**

Run: `cd api && npm run test:e2e -- profiles`
Expected: PASS — all tests in `profiles.e2e-spec.ts` green, including the two new/modified ones.

- [ ] **Step 9: Commit**

```bash
git add api/src/profiles api/test/profiles.e2e-spec.ts
git commit -m "feat(api): add hourlyRate/onlineRate to tutor registration and profile update"
```

---

### Task 3: Backend — tutor search filter and detail

**Files:**
- Modify: `api/src/tutors/tutors.service.ts`
- Test: `api/test/tutors.e2e-spec.ts`

**Interfaces:**
- Consumes: `hourly_rate`/`online_rate` columns from Task 1.
- Produces: `TutorsService.search()` response items gain `hourlyRate: number | null`, `onlineRate: number | null`; `minRate`/`maxRate` now match if **any** of `defaultRate`/`hourlyRate`/`onlineRate` falls within the requested range. `TutorsService.getTutorDetail()` response gains the same two fields. Consumed by Task 4 (Flutter models).

- [ ] **Step 1: Write the failing e2e test — price filter matches a tutor with only hourlyRate set**

In `api/test/tutors.e2e-spec.ts`, in the `beforeAll` block, after the existing T5 registration (`tutors.T5 = await registerTutor(t5.token, 120, [courseId1]); // stays unverified`), add a new tutor whose rates are set so that only the *correct* range-intersection logic finds them — `hourlyRate: 200` and `onlineRate: 20` (no `defaultRate`), deliberately spread across two different bounds so a naive "any column satisfies minRate independently OR any column satisfies maxRate independently" implementation would wrongly match ranges that don't actually contain either rate:

```ts
    const t6 = await signup('TutorSix', tag);
    const reg6 = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t6.token}`)
      .send({ universityId, hourlyRate: 200, onlineRate: 20, courseIds: [courseId1] })
      .expect(201);
    tutors.T6 = reg6.body.userId as string;
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      tutors.T6,
    ]);
```

Then add this test, after the existing `'filters by rate'` test:

```ts
  it('matches a tutor via hourlyRate/onlineRate even when default_rate is unset, without mixing bounds across columns', async () => {
    // T6 has hourlyRate=200, onlineRate=20, no default_rate. A range that only hourlyRate
    // satisfies on its own (both bounds together) must match...
    const matches = await get(`/api/tutors?courseId=${courseId1}&minRate=180&maxRate=250`).expect(200);
    expect(matches.body.items.map((i: { id: string }) => i.id)).toContain(tutors.T6);

    // ...but a range where minRate is only satisfied by hourlyRate (200) and maxRate is only
    // satisfied by onlineRate (20) — with NEITHER column satisfying both bounds together —
    // must NOT match. This is the exact bug a naive per-column-independent OR would produce.
    const noMatch = await get(`/api/tutors?courseId=${courseId1}&minRate=100&maxRate=150`).expect(200);
    expect(noMatch.body.items.map((i: { id: string }) => i.id)).not.toContain(tutors.T6);
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run (server rebuilt/restarted after each backend change — see Global Constraints):
```bash
cd api && npm run test:e2e -- tutors
```
Expected: FAIL — the first assertion fails (T6 isn't found at all, since the search SQL doesn't select or filter on `hourly_rate`/`online_rate` yet).

- [ ] **Step 3: Add `hourly_rate`/`online_rate` to the `SearchRow` interface**

In `api/src/tutors/tutors.service.ts`, update the interface:

```ts
interface SearchRow {
  tutor_id: string;
  name: string;
  university_id: string | null;
  university_name: string | null;
  default_rate: number | null;
  default_hours: number | null;
  hourly_rate: number | null;
  online_rate: number | null;
  bio: string | null;
  avg_rating: number;
  review_count: number;
  occupied: boolean;
  total_count: number;
}
```

- [ ] **Step 4: Replace the minRate/maxRate condition-building**

Replace the existing two `if` blocks:

```ts
    if (dto.minRate != null) {
      conditions.push(Prisma.sql`tp.default_rate >= ${dto.minRate}`);
    }
    if (dto.maxRate != null) {
      conditions.push(Prisma.sql`tp.default_rate <= ${dto.maxRate}`);
    }
```

with a single block that checks all three rate columns, requiring the *same* column to satisfy both bounds together (not mixing bound satisfaction across different columns):

```ts
    if (dto.minRate != null || dto.maxRate != null) {
      const rateColumns = [
        Prisma.sql`tp.default_rate`,
        Prisma.sql`tp.hourly_rate`,
        Prisma.sql`tp.online_rate`,
      ];
      const perColumnRangeChecks = rateColumns.map((col) => {
        const bounds: Prisma.Sql[] = [];
        if (dto.minRate != null) bounds.push(Prisma.sql`${col} >= ${dto.minRate}`);
        if (dto.maxRate != null) bounds.push(Prisma.sql`${col} <= ${dto.maxRate}`);
        return Prisma.sql`(${Prisma.join(bounds, ' AND ')})`;
      });
      conditions.push(Prisma.sql`(${Prisma.join(perColumnRangeChecks, ' OR ')})`);
    }
```

(A `NULL` rate column naturally fails its own range check via SQL's `NULL >= x` semantics, so an unset rate never satisfies the filter — no explicit `IS NOT NULL` needed.)

- [ ] **Step 5: Add the new columns to the SELECT and response mapping**

In the raw SQL `SELECT`, add after `tp.default_hours::int AS default_hours,`:

```sql
        tp.hourly_rate::float                             AS hourly_rate,
        tp.online_rate::float                             AS online_rate,
```

In the `items: rows.map((r) => ({...}))` response mapping, add after `defaultHours: r.default_hours,`:

```ts
        hourlyRate: r.hourly_rate,
        onlineRate: r.online_rate,
```

- [ ] **Step 6: Add the new fields to `getTutorDetail()`**

In the `getTutorDetail()` return object, add after `defaultHours: tp.default_hours,`:

```ts
    hourlyRate: tp.hourly_rate == null ? null : Number(tp.hourly_rate),
    onlineRate: tp.online_rate == null ? null : Number(tp.online_rate),
```

- [ ] **Step 7: Run the test to verify it passes**

Run: `cd api && npm run test:e2e -- tutors`
Expected: PASS — all tests in `tutors.e2e-spec.ts` green, including the new one.

- [ ] **Step 8: Run the full e2e suite for regressions**

Run: `cd api && npm run test:e2e`
Expected: PASS across all suites (aside from the pre-existing, unrelated `subscriptions.e2e-spec.ts` failures if the server wasn't started with `SUBSCRIPTION_PRICE_ZMW` set — not something to fix here).

- [ ] **Step 9: Commit**

```bash
git add api/src/tutors/tutors.service.ts api/test/tutors.e2e-spec.ts
git commit -m "feat(api): include hourlyRate/onlineRate in tutor search and detail, fix price filter to match any set rate"
```

---

### Task 4: Flutter — models and API client

**Files:**
- Modify: `app/lib/core/models.dart`
- Modify: `app/lib/core/peer_api.dart`

**Interfaces:**
- Consumes: the `hourlyRate`/`onlineRate` JSON fields produced by Tasks 2 and 3.
- Produces: `TutorSummary.hourlyRate: double?`, `TutorSummary.onlineRate: double?`, `TutorDetail.hourlyRate: double?`, `TutorDetail.onlineRate: double?`, `MyTutorProfile.hourlyRate: double?`, `MyTutorProfile.onlineRate: double?`. `PeerApi.registerTutor()` gains `double? hourlyRate` and `double? onlineRate` parameters. Consumed by Tasks 5 and 6.

- [ ] **Step 1: Add the fields to `TutorSummary`**

In `app/lib/core/models.dart`, update the `TutorSummary` class:

```dart
class TutorSummary {
  TutorSummary({
    required this.id,
    required this.name,
    required this.university,
    required this.defaultRate,
    required this.defaultHours,
    required this.hourlyRate,
    required this.onlineRate,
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
  final double? hourlyRate;
  final double? onlineRate;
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
        hourlyRate: (j['hourlyRate'] as num?)?.toDouble(),
        onlineRate: (j['onlineRate'] as num?)?.toDouble(),
        bio: j['bio'] as String?,
        averageRating: (j['averageRating'] as num?)?.toDouble() ?? 0,
        reviewCount: j['reviewCount'] as int? ?? 0,
        occupied: j['occupied'] as bool? ?? false,
      );
}
```

- [ ] **Step 2: Add the fields to `TutorDetail`**

Update the `TutorDetail` class the same way — add `hourlyRate`/`onlineRate` as required constructor params, `final double? hourlyRate;`/`final double? onlineRate;` fields, and the matching `fromJson` lines (`hourlyRate: (j['hourlyRate'] as num?)?.toDouble(), onlineRate: (j['onlineRate'] as num?)?.toDouble(),`), inserted right after the existing `defaultHours` entries in the constructor, field list, and `fromJson`.

- [ ] **Step 3: Add the fields to `MyTutorProfile`**

Update the `MyTutorProfile` class the same way — add `hourlyRate`/`onlineRate` as required constructor params, `final double? hourlyRate;`/`final double? onlineRate;` fields, and matching `fromJson` lines, inserted right after the existing `defaultHours` entries.

- [ ] **Step 4: Verify it compiles**

Run: `cd app && "C:\Users\Administrator\flutter\bin\flutter" analyze lib/core/models.dart`
Expected: errors about missing named arguments at every call site that constructs these three classes via their constructors directly. In practice, all three classes are only ever constructed via their own `.fromJson` factory (never with a bare positional/named-arg constructor call from outside `models.dart`) — confirm this by checking the analyzer output names only `models.dart` itself, not other files. If any other file *does* construct these classes directly, read that call site and add the two new arguments there before proceeding.

- [ ] **Step 5: Extend `PeerApi.registerTutor()`**

In `app/lib/core/peer_api.dart`, update the method:

```dart
  Future<void> registerTutor({
    required String universityId,
    double? defaultRate,
    int? defaultHours,
    double? hourlyRate,
    double? onlineRate,
    String? bio,
    List<String>? courseIds,
  }) {
    final body = <String, dynamic>{'universityId': universityId};
    if (defaultRate != null) body['defaultRate'] = defaultRate;
    if (defaultHours != null) body['defaultHours'] = defaultHours;
    if (hourlyRate != null) body['hourlyRate'] = hourlyRate;
    if (onlineRate != null) body['onlineRate'] = onlineRate;
    if (bio != null && bio.isNotEmpty) body['bio'] = bio;
    if (courseIds != null && courseIds.isNotEmpty) body['courseIds'] = courseIds;
    return _api.post('/me/tutor-registration', body);
  }
```

- [ ] **Step 6: Verify it compiles**

Run: `cd app && "C:\Users\Administrator\flutter\bin\flutter" analyze lib/core/models.dart lib/core/peer_api.dart`
Expected: `No issues found!`

- [ ] **Step 7: Commit**

```bash
git add app/lib/core/models.dart app/lib/core/peer_api.dart
git commit -m "feat(app): add hourlyRate/onlineRate to tutor models and registerTutor()"
```

---

### Task 5: Flutter — registration form fields

**Files:**
- Modify: `app/lib/features/tutor/become_tutor_screen.dart`

**Interfaces:**
- Consumes: `PeerApi.registerTutor({..., double? hourlyRate, double? onlineRate})` from Task 4.

- [ ] **Step 1: Add two new controllers**

In `_BecomeTutorScreenState`, alongside the existing `_rate`/`_hours`/`_bio` controllers, add:

```dart
  final _rate = TextEditingController();
  final _hours = TextEditingController(text: '2');
  final _hourlyRate = TextEditingController();
  final _onlineRate = TextEditingController();
  final _bio = TextEditingController();
```

Add the two new controllers to `dispose()`:

```dart
  @override
  void dispose() {
    _rate.dispose();
    _hours.dispose();
    _hourlyRate.dispose();
    _onlineRate.dispose();
    _bio.dispose();
    super.dispose();
  }
```

- [ ] **Step 2: Add the new fields to the form, as a second Row below the existing rate Row**

In `_form()`, replace:

```dart
        const SizedBox(height: 20),
        const SectionLabel('Your rate'),
        Row(children: [
          Expanded(
            child: TextField(
              controller: _rate,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: const InputDecoration(labelText: 'Rate', prefixText: 'K ', suffixText: '/ hr'),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: TextField(
              controller: _hours,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: const InputDecoration(labelText: 'Usual length', suffixText: 'hrs'),
            ),
          ),
        ]),
        const SizedBox(height: 20),
        const SectionLabel('About you'),
```

with:

```dart
        const SizedBox(height: 20),
        const SectionLabel('Your rate'),
        Row(children: [
          Expanded(
            child: TextField(
              controller: _rate,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: const InputDecoration(labelText: 'Rate', prefixText: 'K ', suffixText: '/ hr'),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: TextField(
              controller: _hours,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: const InputDecoration(labelText: 'Usual length', suffixText: 'hrs'),
            ),
          ),
        ]),
        const SizedBox(height: 12),
        Row(children: [
          Expanded(
            child: TextField(
              controller: _hourlyRate,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: const InputDecoration(labelText: 'Hourly rate (optional)', prefixText: 'K ', suffixText: '/ hr'),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: TextField(
              controller: _onlineRate,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: const InputDecoration(labelText: 'Online rate (optional)', prefixText: 'K ', suffixText: '/ hr'),
            ),
          ),
        ]),
        const SizedBox(height: 20),
        const SectionLabel('About you'),
```

- [ ] **Step 3: Pass the new values in `_submit()`**

Update the `_api.registerTutor(...)` call:

```dart
      await _api.registerTutor(
        universityId: _uniId!,
        defaultRate: double.tryParse(_rate.text.trim()),
        defaultHours: int.tryParse(_hours.text.trim()),
        hourlyRate: double.tryParse(_hourlyRate.text.trim()),
        onlineRate: double.tryParse(_onlineRate.text.trim()),
        bio: _bio.text.trim(),
        courseIds: _selectedCourses.toList(),
      );
```

- [ ] **Step 4: Verify it compiles**

Run: `cd app && "C:\Users\Administrator\flutter\bin\flutter" analyze lib/features/tutor/become_tutor_screen.dart`
Expected: `No issues found!`

- [ ] **Step 5: Commit**

```bash
git add app/lib/features/tutor/become_tutor_screen.dart
git commit -m "feat(app): add hourly/online rate fields to the become-a-tutor form"
```

---

### Task 6: Flutter — display rates in search results and tutor detail

**Files:**
- Modify: `app/lib/features/search/search_screen.dart`
- Modify: `app/lib/features/search/tutor_detail_screen.dart`

**Interfaces:**
- Consumes: `TutorSummary.hourlyRate`/`onlineRate` and `TutorDetail.hourlyRate`/`onlineRate` from Task 4.

- [ ] **Step 1: Add a rate line to the search result card**

In `app/lib/features/search/search_screen.dart`, in `_TutorCard.build()`, the existing rating/rate `Row` is followed immediately by the bio `if` block:

```dart
                Row(children: [
                  Icon(Icons.star_rounded, size: 17, color: AppColors.honey),
                  const SizedBox(width: 3),
                  Text(tutor.reviewCount == 0 ? 'New' : tutor.averageRating.toStringAsFixed(1),
                      style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13.5)),
                  if (tutor.reviewCount > 0)
                    Text('  (${tutor.reviewCount})', style: TextStyle(color: AppColors.inkSoft, fontSize: 13)),
                  const Spacer(),
                  if (tutor.defaultRate != null)
                    Text('K${tutor.defaultRate!.toStringAsFixed(0)}/hr',
                        style: TextStyle(fontWeight: FontWeight.w700, color: AppColors.tealDark)),
                ]),
                if (tutor.bio != null && tutor.bio!.isNotEmpty) ...[
```

Insert a new conditional block between the `Row(...)` and the bio `if`, so it reads:

```dart
                Row(children: [
                  Icon(Icons.star_rounded, size: 17, color: AppColors.honey),
                  const SizedBox(width: 3),
                  Text(tutor.reviewCount == 0 ? 'New' : tutor.averageRating.toStringAsFixed(1),
                      style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13.5)),
                  if (tutor.reviewCount > 0)
                    Text('  (${tutor.reviewCount})', style: TextStyle(color: AppColors.inkSoft, fontSize: 13)),
                  const Spacer(),
                  if (tutor.defaultRate != null)
                    Text('K${tutor.defaultRate!.toStringAsFixed(0)}/hr',
                        style: TextStyle(fontWeight: FontWeight.w700, color: AppColors.tealDark)),
                ]),
                if (tutor.hourlyRate != null || tutor.onlineRate != null) ...[
                  const SizedBox(height: 4),
                  Wrap(spacing: 10, children: [
                    if (tutor.hourlyRate != null)
                      Text('K${tutor.hourlyRate!.toStringAsFixed(0)}/hr',
                          style: TextStyle(color: AppColors.inkSoft, fontSize: 12, fontWeight: FontWeight.w600)),
                    if (tutor.onlineRate != null)
                      Text('K${tutor.onlineRate!.toStringAsFixed(0)} online',
                          style: TextStyle(color: AppColors.inkSoft, fontSize: 12, fontWeight: FontWeight.w600)),
                  ]),
                ],
                if (tutor.bio != null && tutor.bio!.isNotEmpty) ...[
```

(This is a separate small line below the existing rate/rating row, not crammed into the fixed-width `Row` with a `Spacer()` — keeps the existing layout untouched when a tutor hasn't set either new rate, and avoids overflow when both are set.)

- [ ] **Step 2: Add a rate line to the tutor detail screen**

In `app/lib/features/search/tutor_detail_screen.dart`, the existing 3-stat `Card` is:

```dart
Card(
  child: Padding(
    padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 4),
    child: Row(children: [
      _stat('Rate', t.defaultRate == null ? '—' : 'K${t.defaultRate!.toStringAsFixed(0)}/hr'),
      const _VDivider(),
      _stat('Usual length', t.defaultHours == null ? '—' : '${t.defaultHours}h'),
      const _VDivider(),
      _stat('Status', t.occupied ? 'In session' : 'Available'),
    ]),
  ),
),
```

Do **not** add a 4th/5th `_stat()` to this `Row` — it's a fixed 3-column layout and cramming more columns in would make every column's content unreadably narrow on a mobile-width screen. Instead, insert a new conditional block immediately after this `Card` (before whatever widget follows it):

```dart
Card(
  child: Padding(
    padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 4),
    child: Row(children: [
      _stat('Rate', t.defaultRate == null ? '—' : 'K${t.defaultRate!.toStringAsFixed(0)}/hr'),
      const _VDivider(),
      _stat('Usual length', t.defaultHours == null ? '—' : '${t.defaultHours}h'),
      const _VDivider(),
      _stat('Status', t.occupied ? 'In session' : 'Available'),
    ]),
  ),
),
if (t.hourlyRate != null || t.onlineRate != null) ...[
  const SizedBox(height: 12),
  Wrap(spacing: 16, runSpacing: 4, children: [
    if (t.hourlyRate != null)
      Text('Hourly: K${t.hourlyRate!.toStringAsFixed(0)}',
          style: TextStyle(color: AppColors.inkSoft, fontSize: 13, fontWeight: FontWeight.w600)),
    if (t.onlineRate != null)
      Text('Online: K${t.onlineRate!.toStringAsFixed(0)}',
          style: TextStyle(color: AppColors.inkSoft, fontSize: 13, fontWeight: FontWeight.w600)),
  ]),
],
```

Read the file first to find the exact surrounding widget list (this `Card` sits inside some parent `Column`'s `children:` list) and confirm correct comma placement so the list stays valid Dart.

- [ ] **Step 3: Verify it compiles**

Run: `cd app && "C:\Users\Administrator\flutter\bin\flutter" analyze lib/features/search/search_screen.dart lib/features/search/tutor_detail_screen.dart`
Expected: `No issues found!`

- [ ] **Step 4: Manual verification (Flutter-web pixel-verification recipe)**

Follow the project's established recipe (fresh Browser-pane tab → resize → navigate → wait ~5s → reload once → wait again):
1. Ensure Postgres and the API server are running.
2. `cd app && "C:\Users\Administrator\flutter\bin\flutter" run -d web-server --release --web-port=<p>`.
3. Sign up a fresh account, register as a tutor with hourly rate and online rate both set (in addition to the existing Rate/Usual length fields).
4. Go to Find (search), pick the course you registered under, confirm the tutor card shows both the existing `K{defaultRate}/hr` and the new hourly/online rate line.
5. Tap into the tutor's detail screen, confirm the existing 3-stat row is unchanged and the new "Hourly: K.. · Online: K.." line appears below it.
6. Confirm dark mode still renders both new lines legibly (toggle via Profile → Appearance).

Record what you saw before calling this task done — this is the load-bearing verification for the Flutter UI, since no automated test covers screen rendering in this codebase.

- [ ] **Step 5: Commit**

```bash
git add app/lib/features/search/search_screen.dart app/lib/features/search/tutor_detail_screen.dart
git commit -m "feat(app): display hourly/online rates in search results and tutor detail"
```

---

## Final steps (after all tasks)

Per this project's convention, a final whole-branch review happens before merge (see
`superpowers:subagent-driven-development`), covering:
- The price-filter fix in Task 3 (`minRate`/`maxRate` matching any set rate, without mixing
  bound satisfaction across different columns) is the trickiest correctness point in this
  plan — re-verify the SQL logic against the two-column-spread test case manually if there's
  any doubt.
- Confirm `TutorSummary`/`TutorDetail`/`MyTutorProfile` are constructed only via their
  `fromJson` factories elsewhere in the app (Task 4 Step 4's assumption) — a missed call site
  would be a compile error caught by `flutter analyze`, but worth a final grep-based sanity
  check (`grep -rn "TutorSummary(\|TutorDetail(\|MyTutorProfile(" app/lib`).
- Full `cd api && npm run test:e2e` suite green, `cd app && flutter analyze` clean.
- The manual verification in Task 6 Step 4 was actually performed and its result recorded.
