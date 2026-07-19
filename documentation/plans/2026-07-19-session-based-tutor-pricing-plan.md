# Session-Based Tutor Pricing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the just-added tutor-entered "Hourly rate" field; reframe the remaining pricing fields as session prices (in-person, optional online) with a derived, client-computed hourly approximation shown to students.

**Architecture:** A new forward migration drops `tutor_profile.hourly_rate`. Backend DTOs/service/search strip `hourlyRate` end to end, and the price-filter SQL added by the prior feature drops from three rate columns to two (`default_rate`, `online_rate`) — same AND-per-column/OR-across-columns correctness structure, one fewer branch. Flutter removes the hourly-rate form field, relabels the remaining fields as session prices, and computes `price ÷ hours` client-side for display only — never stored, never sent to the backend.

**Tech Stack:** NestJS 11 + Prisma 7 (queries-only, raw SQL migrations own the schema) + PostgreSQL 16 on the backend; Flutter (provider + http) on the client. No new dependencies. Continues on the existing branch `feat/flexible-tutor-pricing` — this revises work already on that branch, not main.

## Global Constraints

- Golden rule: raw SQL migrations own the schema. This drop is a **new forward migration**
  (`0011_drop_tutor_hourly_rate.sql`), not an edit to `0010_tutor_pricing.sql` — migrations
  are immutable once applied, per this session's own `.gitattributes` fix reinforcing that
  discipline.
- `default_rate`/`default_hours` (DB/API field names) are **unchanged** — only their UI
  labels and framing change. Do not rename these fields at the DB/API layer.
- `online_rate` (DB/API field name) is unchanged — same treatment.
- The client-side hourly approximation (`price / hours`) is **never sent to the backend** and
  **never stored** — pure Flutter display computation, only rendered when the divisor
  (`defaultHours`) is a positive, non-null number (avoid divide-by-zero/null).
- e2e tests run with `cd api && npm run test:e2e` against a **live running server**. Postgres
  must be running and the API built and running before the test command.
- Flutter: colors via `AppColors` static getters. `PeerApi` is the single typed API façade.

---

### Task 1: Database migration — drop `hourly_rate`

**Files:**
- Create: `db/migrations/0011_drop_tutor_hourly_rate.sql`

**Interfaces:**
- Produces: `tutor_profile` no longer has a `hourly_rate` column. After Prisma regeneration
  (Task 2 depends on this), the generated client no longer exposes `tutor_profile.hourly_rate`.

- [ ] **Step 1: Write the migration file**

```sql
-- PeerTute — Drop tutor_profile.hourly_rate
-- PostgreSQL 14+ · depends on 0010_tutor_pricing.sql
--
-- Redesign: tutors never enter an hourly rate directly. An hourly figure is only ever
-- derived for display (session price ÷ typical session length), computed client-side.
-- default_rate/default_hours (relabeled "in-person session price"/"typical session
-- length" in the UI, DB/API names unchanged) and online_rate remain the only tutor-
-- entered pricing fields.

BEGIN;

ALTER TABLE tutor_profile DROP COLUMN hourly_rate;

COMMIT;
```

- [ ] **Step 2: Confirm Postgres is running and check current migration status**

Run: `powershell -File db/scripts/pg-dev.ps1 status`
Expected: reports the dev Postgres instance running on port 5433. If not, run
`powershell -File db/scripts/pg-dev.ps1 start` first.

Run: `cd db && npm run migrate:status`
Expected: `0001_init.sql` through `0010_tutor_pricing.sql` show as applied,
`0011_drop_tutor_hourly_rate.sql` shows as pending.

- [ ] **Step 3: Apply the migration**

Run: `cd db && npm run migrate`
Expected: output confirms `0011_drop_tutor_hourly_rate.sql` applied successfully, no
checksum errors.

- [ ] **Step 4: Verify the column is gone**

Run:
```bash
cd db
node -e "const {Client}=require('pg');const c=new Client({connectionString:'postgresql://peertute:peertute@127.0.0.1:5433/peertute'});c.connect().then(()=>c.query(\"SELECT column_name FROM information_schema.columns WHERE table_name='tutor_profile' AND column_name IN ('hourly_rate','online_rate','default_rate','default_hours') ORDER BY column_name\")).then(r=>{console.log(r.rows);return c.end();})"
```
Expected: prints 3 rows — `default_hours`, `default_rate`, `online_rate` — `hourly_rate` is
gone.

- [ ] **Step 5: Regenerate the Prisma client and commit schema.prisma**

Run: `cd api && npm run db:pull && npm run db:gen`
Expected: both succeed; `api/prisma/schema.prisma`'s `tutor_profile` model no longer has a
`hourly_rate` field.

- [ ] **Step 6: Commit**

```bash
git add db/migrations/0011_drop_tutor_hourly_rate.sql api/prisma/schema.prisma
git commit -m "feat(db): drop tutor_profile.hourly_rate — pricing is session-based, not hourly-entered"
```

---

### Task 2: Backend — remove `hourlyRate` from profile DTOs and ProfilesService

**Files:**
- Modify: `api/src/profiles/dto/tutor-registration.dto.ts`
- Modify: `api/src/profiles/dto/update-tutor-profile.dto.ts`
- Modify: `api/src/profiles/profiles.service.ts`
- Test: `api/test/profiles.e2e-spec.ts`

**Interfaces:**
- Consumes: the dropped `hourly_rate` column from Task 1.
- Produces: `TutorRegistrationDto`/`UpdateTutorProfileDto` no longer have `hourlyRate`.
  `ProfilesService.registerTutor()`/`getTutorProfile()`/`updateTutorProfile()` responses no
  longer include `hourlyRate`. `defaultRate`/`defaultHours`/`onlineRate`/`bio` unchanged.

- [ ] **Step 1: Remove `hourlyRate` from `TutorRegistrationDto`**

In `api/src/profiles/dto/tutor-registration.dto.ts`, delete this block (currently between
`defaultHours` and `onlineRate`):

```ts
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000)
  hourlyRate?: number;
```

- [ ] **Step 2: Remove `hourlyRate` from `UpdateTutorProfileDto`**

In `api/src/profiles/dto/update-tutor-profile.dto.ts`, delete the identical block.

- [ ] **Step 3: Update the e2e tests first (TDD)**

In `api/test/profiles.e2e-spec.ts`, change the `'registers as a tutor with specializations'`
test to no longer send/assert `hourlyRate`:

```ts
  it('registers as a tutor with specializations', () =>
    auth(request(BASE).post('/api/me/tutor-registration'))
      .send({
        universityId,
        defaultRate: 150.5,
        defaultHours: 2,
        onlineRate: 60,
        bio: 'CS tutor',
        courseIds: courseIds.slice(0, 2),
      })
      .expect(201)
      .then((r) => {
        expect(r.body.defaultRate).toBe(150.5);
        expect(r.body.onlineRate).toBe(60);
        expect(r.body.specializations).toHaveLength(2);
        expect(r.body.subscriptionState).toBe('trial');
        expect(r.body.verificationState).toBe('unverified');
      }));
```

Replace the `'updates hourlyRate and onlineRate independently of defaultRate'` test with a
version that only exercises `onlineRate` (the property this test guards — that updating one
optional rate field doesn't disturb another — is fully preserved with two fields, no need for
three):

```ts
  it('updates onlineRate independently of defaultRate', () =>
    auth(request(BASE).put('/api/me/tutor-profile'))
      .send({ onlineRate: 65 })
      .expect(200)
      .then((r) => {
        expect(r.body.onlineRate).toBe(65);
        expect(r.body.defaultRate).toBe(150.5); // untouched by this update
      }));
```

- [ ] **Step 4: Run the tests to verify they fail**

Run (with Postgres running and the API built and running):
```bash
cd api && npm run test:e2e -- profiles
```
Expected: FAIL — `hourlyRate` is still accepted by the DTO/service at this point (Steps 1-2
of this task removed it from the DTO but Steps 5-7 below haven't updated the service yet),
OR the tests fail because the server still returns a stale `hourlyRate` field alongside the
new expectations. The exact failure mode doesn't matter — the point is confirming the test
file's new expectations don't already pass against unchanged service code.

- [ ] **Step 5: Remove `hourlyRate` from `registerTutor()`**

In `api/src/profiles/profiles.service.ts`, in the `tutor_profile.create({ data: {...} })`
block, delete the `hourly_rate: dto.hourlyRate ?? null,` line, leaving:

```ts
      this.prisma.tutor_profile.create({
        data: {
          user_id: uid,
          university_id: universityId,
          default_rate: dto.defaultRate ?? null,
          default_hours: dto.defaultHours ?? null,
          online_rate: dto.onlineRate ?? null,
          bio: dto.bio ?? null,
          // trial clock intentionally NOT started here — it starts at the first confirmed
          // booking (FR-7.1). subscription/verification states default in the schema.
        },
      }),
```

- [ ] **Step 6: Remove `hourlyRate` from `getTutorProfile()`**

In the same file, in the `getTutorProfile()` return object, delete the
`hourlyRate: p.hourly_rate == null ? null : Number(p.hourly_rate),` line, leaving:

```ts
      defaultRate: p.default_rate == null ? null : Number(p.default_rate),
      defaultHours: p.default_hours,
      onlineRate: p.online_rate == null ? null : Number(p.online_rate),
      bio: p.bio,
```

- [ ] **Step 7: Remove `hourlyRate` from `updateTutorProfile()`**

In the same file, in the `tutor_profile.update({ data: {...} })` block, delete:

```ts
        ...(dto.hourlyRate !== undefined
          ? { hourly_rate: dto.hourlyRate }
          : {}),
```

leaving the `defaultRate`/`defaultHours`/`onlineRate`/`bio` conditional-spread entries
unchanged and adjacent to each other.

- [ ] **Step 8: Run the tests to verify they pass**

Run: `cd api && npm run test:e2e -- profiles`
Expected: PASS — all tests in `profiles.e2e-spec.ts` green.

- [ ] **Step 9: Commit**

```bash
git add api/src/profiles api/test/profiles.e2e-spec.ts
git commit -m "feat(api): remove hourlyRate from tutor registration and profile update"
```

---

### Task 3: Backend — remove `hourlyRate` from tutor search and detail

**Files:**
- Modify: `api/src/tutors/tutors.service.ts`
- Test: `api/test/tutors.e2e-spec.ts`

**Interfaces:**
- Consumes: the dropped `hourly_rate` column from Task 1.
- Produces: `TutorsService.search()` and `getTutorDetail()` responses no longer include
  `hourlyRate`. The `minRate`/`maxRate` price filter now checks only `default_rate` and
  `online_rate` (same AND-per-column/OR-across-columns structure as before, one fewer column).

- [ ] **Step 1: Update the e2e test first (TDD)**

In `api/test/tutors.e2e-spec.ts`, change the T6 fixture registration in `beforeAll` — it
previously used `hourlyRate: 200` to prove a tutor can be found via a non-`default_rate`
column and to guard against the bounds-mixing bug. With `hourly_rate` gone, `default_rate`
takes over that same role (same numeric value, same test properties, only the column name
changes):

```ts
    const t6 = await signup('TutorSix', tag);
    const reg6 = await request(BASE)
      .post('/api/me/tutor-registration')
      .set('Authorization', `Bearer ${t6.token}`)
      .send({ universityId, defaultRate: 200, onlineRate: 20, courseIds: [courseId1] })
      .expect(201);
    tutors.T6 = reg6.body.userId as string;
    await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
      tutors.T6,
    ]);
```

Update the `'filters by rate'` test's comment (the assertions/counts are unchanged — T6 still
has a rate of 200 and a rate of 20, just now on `default_rate`/`online_rate` instead of
`hourly_rate`/`online_rate`):

```ts
  it('filters by rate', async () => {
    // minRate=150: T2 (default 200), T3 (default 300), and T6 (default_rate 200 >= 150).
    await get(`/api/tutors?courseId=${courseId1}&minRate=150`).expect(200).then((r) => expect(r.body.total).toBe(3));
    // maxRate=150: T1 (default 100 <= 150) and T6 (online_rate 20 <= 150).
    await get(`/api/tutors?courseId=${courseId1}&maxRate=150`).expect(200).then((r) => {
      expect(r.body.total).toBe(2);
      expect(r.body.items[0].id).toBe(tutors.T1); // both unrated, T1 < T6 alphabetically
    });
  });
```

Rename and reword the bounds-mixing regression test (same assertions, same numeric ranges —
only the explanatory comment and title change since the columns involved are now
`default_rate`/`online_rate` instead of `hourly_rate`/`online_rate`):

```ts
  it('matches a tutor via default_rate/online_rate without mixing bounds across different columns', async () => {
    // T6 has default_rate=200, online_rate=20. A range that only default_rate satisfies on
    // its own (both bounds together) must match...
    const matches = await get(`/api/tutors?courseId=${courseId1}&minRate=180&maxRate=250`).expect(200);
    expect(matches.body.items.map((i: { id: string }) => i.id)).toContain(tutors.T6);

    // ...but a range where minRate is only satisfied by default_rate (200) and maxRate is
    // only satisfied by online_rate (20) — with NEITHER column satisfying both bounds
    // together — must NOT match. This is the exact bug a naive per-column-independent OR
    // would produce.
    const noMatch = await get(`/api/tutors?courseId=${courseId1}&minRate=100&maxRate=150`).expect(200);
    expect(noMatch.body.items.map((i: { id: string }) => i.id)).not.toContain(tutors.T6);
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run (server rebuilt/restarted after code changes — see Global Constraints):
```bash
cd api && npm run test:e2e -- tutors
```
Expected: at this point (before Steps 3-6 below), the service still selects/filters on
`hourly_rate`, which no longer exists in the DB after Task 1's migration — expect a database
error (undefined column) surfacing as a failed request, or a test assertion failure. Either
confirms the service code hasn't caught up to the schema yet.

- [ ] **Step 3: Remove `hourly_rate`/`hourlyRate` from the `SearchRow` interface**

In `api/src/tutors/tutors.service.ts`, update the interface:

```ts
interface SearchRow {
  tutor_id: string;
  name: string;
  university_id: string | null;
  university_name: string | null;
  default_rate: number | null;
  default_hours: number | null;
  online_rate: number | null;
  bio: string | null;
  avg_rating: number;
  review_count: number;
  occupied: boolean;
  total_count: number;
}
```

- [ ] **Step 4: Simplify the minRate/maxRate condition-building to two columns**

Replace:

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

with:

```ts
    if (dto.minRate != null || dto.maxRate != null) {
      const rateColumns = [
        Prisma.sql`tp.default_rate`,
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

(Only the `rateColumns` array shrinks from three entries to two — the AND-per-column,
OR-across-columns structure is otherwise identical.)

- [ ] **Step 5: Remove `hourly_rate` from the SELECT and response mapping**

In the raw SQL `SELECT`, delete the line
`tp.hourly_rate::float                             AS hourly_rate,`.

In the `items: rows.map((r) => ({...}))` response mapping, delete the line
`hourlyRate: r.hourly_rate,`.

- [ ] **Step 6: Remove `hourlyRate` from `getTutorDetail()`**

In the `getTutorDetail()` return object, delete:
`hourlyRate: tp.hourly_rate == null ? null : Number(tp.hourly_rate),`.

- [ ] **Step 7: Run the test to verify it passes**

Run: `cd api && npm run test:e2e -- tutors`
Expected: PASS — all tests in `tutors.e2e-spec.ts` green.

- [ ] **Step 8: Run the full e2e suite for regressions**

Run: `cd api && npm run test:e2e`
Expected: PASS across all suites (aside from the pre-existing, unrelated
`subscriptions.e2e-spec.ts` failures if `SUBSCRIPTION_PRICE_ZMW` isn't set on the server —
not something to fix here).

- [ ] **Step 9: Commit**

```bash
git add api/src/tutors/tutors.service.ts api/test/tutors.e2e-spec.ts
git commit -m "feat(api): remove hourlyRate from tutor search and detail, simplify price filter to 2 columns"
```

---

### Task 4: Flutter — remove `hourlyRate` from models and API client

**Files:**
- Modify: `app/lib/core/models.dart`
- Modify: `app/lib/core/peer_api.dart`

**Interfaces:**
- Consumes: the backend no longer returning `hourlyRate` (Tasks 2-3).
- Produces: `TutorSummary`, `TutorDetail`, `MyTutorProfile` no longer have `hourlyRate`.
  `PeerApi.registerTutor()` no longer has a `hourlyRate` parameter. Consumed by Tasks 5-6.

- [ ] **Step 1: Remove `hourlyRate` from `TutorSummary`, `TutorDetail`, `MyTutorProfile`**

In `app/lib/core/models.dart`, for **each** of the three classes, delete:
- The `required this.hourlyRate,` line from the constructor.
- The `final double? hourlyRate;` field declaration.
- The `hourlyRate: (j['hourlyRate'] as num?)?.toDouble(),` line from `fromJson`.

`onlineRate` (the corresponding line for each) stays unchanged in all three classes.

- [ ] **Step 2: Verify it compiles**

Run: `cd app && "C:\Users\Administrator\flutter\bin\flutter" analyze lib/core/models.dart`
Expected: errors at every call site that still passes `hourlyRate:` to these constructors
(these live in the same file's `fromJson` factories, which Step 1 already fixed, and in
`peer_api.dart`, fixed in Step 3 below — if `flutter analyze` on this single file shows no
errors, that's expected; the cross-file errors surface once you analyze both files together
in Step 4).

- [ ] **Step 3: Remove `hourlyRate` from `PeerApi.registerTutor()`**

In `app/lib/core/peer_api.dart`, update the method:

```dart
  Future<void> registerTutor({
    required String universityId,
    double? defaultRate,
    int? defaultHours,
    double? onlineRate,
    String? bio,
    List<String>? courseIds,
  }) {
    final body = <String, dynamic>{'universityId': universityId};
    if (defaultRate != null) body['defaultRate'] = defaultRate;
    if (defaultHours != null) body['defaultHours'] = defaultHours;
    if (onlineRate != null) body['onlineRate'] = onlineRate;
    if (bio != null && bio.isNotEmpty) body['bio'] = bio;
    if (courseIds != null && courseIds.isNotEmpty) body['courseIds'] = courseIds;
    return _api.post('/me/tutor-registration', body);
  }
```

- [ ] **Step 4: Verify both files compile together**

Run: `cd app && "C:\Users\Administrator\flutter\bin\flutter" analyze lib/core/models.dart lib/core/peer_api.dart`
Expected: `No issues found!` — if any other file still references `hourlyRate` (e.g. a call
site not covered by this plan), the analyzer will name it; read that file, remove the
reference, and note the deviation in your report. Tasks 5-6 (not yet done at this point)
are expected to still reference `hourlyRate` and are handled next — don't fix files outside
this task's scope; just confirm `models.dart`/`peer_api.dart` themselves are internally
consistent.

- [ ] **Step 5: Commit**

```bash
git add app/lib/core/models.dart app/lib/core/peer_api.dart
git commit -m "feat(app): remove hourlyRate from tutor models and registerTutor()"
```

---

### Task 5: Flutter — relabel the registration form, remove the hourly-rate field

**Files:**
- Modify: `app/lib/features/tutor/become_tutor_screen.dart`

**Interfaces:**
- Consumes: `PeerApi.registerTutor()` without a `hourlyRate` parameter (Task 4).

- [ ] **Step 1: Remove the `_hourlyRate` controller**

In `_BecomeTutorScreenState`, delete `final _hourlyRate = TextEditingController();` and
remove `_hourlyRate.dispose();` from `dispose()`, leaving:

```dart
  final _rate = TextEditingController();
  final _hours = TextEditingController(text: '2');
  final _onlineRate = TextEditingController();
  final _bio = TextEditingController();
```

```dart
  @override
  void dispose() {
    _rate.dispose();
    _hours.dispose();
    _onlineRate.dispose();
    _bio.dispose();
    super.dispose();
  }
```

- [ ] **Step 2: Relabel the section and fields, remove the hourly-rate field**

Replace the entire pricing section of `_form()` — from `const SectionLabel('Your rate'),`
through the second `Row` (currently containing the Hourly rate / Online rate fields) —
with:

```dart
        const SizedBox(height: 20),
        const SectionLabel('Pricing'),
        Row(children: [
          Expanded(
            child: TextField(
              controller: _rate,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: const InputDecoration(labelText: 'In-person session price', prefixText: 'K '),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: TextField(
              controller: _hours,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: const InputDecoration(labelText: 'Typical session length', suffixText: 'hrs'),
            ),
          ),
        ]),
        const SizedBox(height: 12),
        TextField(
          controller: _onlineRate,
          keyboardType: TextInputType.number,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
          decoration: const InputDecoration(labelText: 'Online session price (optional)', prefixText: 'K '),
        ),
        const SizedBox(height: 20),
        const SectionLabel('About you'),
```

(The online-session-price field moves to a full-width `TextField` on its own row now that
it's no longer paired with the removed hourly-rate field — two fields, not four, no longer
need a second 2-column `Row`.)

- [ ] **Step 3: Remove `hourlyRate` from `_submit()`**

Update the `_api.registerTutor(...)` call:

```dart
      await _api.registerTutor(
        universityId: _uniId!,
        defaultRate: double.tryParse(_rate.text.trim()),
        defaultHours: int.tryParse(_hours.text.trim()),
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
git commit -m "feat(app): relabel tutor pricing form as session prices, remove hourly-rate field"
```

---

### Task 6: Flutter — session-price display with derived hourly approximation

**Files:**
- Modify: `app/lib/features/search/search_screen.dart`
- Modify: `app/lib/features/search/tutor_detail_screen.dart`

**Interfaces:**
- Consumes: `TutorSummary`/`TutorDetail` without `hourlyRate` (Task 4).

- [ ] **Step 1: Update the search-result card**

In `app/lib/features/search/search_screen.dart`, in `_TutorCard.build()`, the current code is:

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
```

Replace with:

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
                    Text(
                        tutor.defaultHours != null
                            ? 'K${tutor.defaultRate!.toStringAsFixed(0)} • ${tutor.defaultHours}h session'
                            : 'K${tutor.defaultRate!.toStringAsFixed(0)}',
                        style: TextStyle(fontWeight: FontWeight.w700, color: AppColors.tealDark)),
                ]),
                if (tutor.onlineRate != null) ...[
                  const SizedBox(height: 4),
                  Text('K${tutor.onlineRate!.toStringAsFixed(0)} online',
                      style: TextStyle(color: AppColors.inkSoft, fontSize: 12, fontWeight: FontWeight.w600)),
                ],
```

(No `≈/hour` approximation on the card — not enough room in a dense list row, per the
design's explicit decision.)

- [ ] **Step 2: Update the tutor detail screen**

In `app/lib/features/search/tutor_detail_screen.dart`, the current code is:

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

Replace with:

```dart
        Card(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 4),
            child: Row(children: [
              _stat(
                  'Pricing',
                  t.defaultRate == null
                      ? '—'
                      : t.defaultHours != null
                          ? 'K${t.defaultRate!.toStringAsFixed(0)} • ${t.defaultHours}h session'
                          : 'K${t.defaultRate!.toStringAsFixed(0)}'),
              const _VDivider(),
              _stat('Status', t.occupied ? 'In session' : 'Available'),
            ]),
          ),
        ),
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
```

(The 3-stat `Row` becomes a 2-stat `Row` — "Rate" and "Usual length" collapse into one
"Pricing" stat; "Status" is unchanged. The division is only ever performed when
`defaultHours` is both non-null and positive, avoiding a divide-by-zero/null crash — matches
the design spec's explicit guard.)

- [ ] **Step 3: Verify it compiles**

Run: `cd app && "C:\Users\Administrator\flutter\bin\flutter" analyze lib/features/search/search_screen.dart lib/features/search/tutor_detail_screen.dart`
Expected: `No issues found!`

- [ ] **Step 4: Manual verification (Flutter-web pixel-verification recipe)**

Follow the project's established recipe (fresh Browser-pane tab → resize → navigate → wait
~5s → reload once → wait again):
1. Ensure Postgres and the API server (rebuilt after Tasks 2-3) are running.
2. `cd app && "C:\Users\Administrator\flutter\bin\flutter" run -d web-server --release --web-port=<p>`.
3. Sign up a fresh account, register as a tutor with an in-person session price (e.g. K200),
   a typical session length (e.g. 2 hours), and an online session price (e.g. K180) — confirm
   the form shows "Pricing" / "In-person session price" / "Typical session length" /
   "Online session price (optional)", with no "Hourly rate" field anywhere.
4. Go to Find (search), pick the course you registered under, confirm the tutor card shows
   `K200 • 2h session` and `K180 online` on separate lines, no `≈/hour` text.
5. Tap into the tutor's detail screen, confirm the Card shows a 2-stat row (Pricing:
   `K200 • 2-hour session` / Status), and confirm the line below the Card reads
   `≈ K100/hour` and `Online: K180 · ≈ K90/hour`.
6. Confirm dark mode still renders both legibly (toggle via Profile → Appearance).

Record what you saw before calling this task done — this is the load-bearing verification for
the Flutter UI.

- [ ] **Step 5: Commit**

```bash
git add app/lib/features/search/search_screen.dart app/lib/features/search/tutor_detail_screen.dart
git commit -m "feat(app): show session-based pricing with derived hourly approximation on detail screen"
```

---

## Final steps (after all tasks)

Per this project's convention, a final whole-branch review happens before merge (see
`superpowers:subagent-driven-development`), covering:
- Grep the whole repo for any remaining `hourlyRate`/`hourly_rate` reference
  (`grep -rn "hourlyRate\|hourly_rate" api/src api/test app/lib`) to confirm nothing was
  missed across either the original feature's commits or this revision's.
- Confirm the derived hourly-approximation division in `tutor_detail_screen.dart` can never
  divide by zero or null (Task 6 Step 2's explicit guard).
- Full `cd api && npm run test:e2e` suite green, `cd app && flutter analyze` clean.
- The manual verification in Task 6 Step 4 was actually performed and its result recorded.
