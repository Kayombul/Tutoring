# Experience-level search filter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let students filter tutor search by a tutor's experience tier (New / Experienced / Veteran / Expert / Master Tutor), derived from their all-time completed-session count, and show that tier as a badge on the tutor card and detail screen.

**Architecture:** No new schema field. A tutor's experience tier is computed at query time from `COUNT(*) FROM booking_session WHERE tutor_id = ? AND status = 'completed'` (all-time, not range-scoped — distinct from the tutor analytics dashboard's own range-scoped completed-sessions stat). The five tier boundaries are defined once as a pure function in `tutors.service.ts` and reused for both the search filter's SQL range check and the label attached to each row/detail response. Flutter renders the tier as an always-visible colored-dot badge (no display gate — unlike the location filter's `defaultRate`-gated display, a completed-session count is meaningful regardless of a tutor's other fields).

**Tech Stack:** NestJS 11 + PostgreSQL 16 + Prisma 7 (raw SQL for search, Prisma Client for detail) for `api/`; Flutter (provider + http) for `app/`.

## Global Constraints

- Five tiers by all-time completed-session count: `new` (0), `experienced` (1–10), `veteran` (11–20), `expert` (21–50), `master_tutor` (51+). These exact boundary values and enum strings are used everywhere — filter validation, SQL range checks, and the tier-label helper.
- Badge colors (hex, for the Flutter tier→color mapping): New `#10B981`, Experienced `#3B82F6`, Veteran `#8B5CF6`, Expert `#F59E0B`, Master Tutor `#EF4444`. These are a small dedicated color set for this one badge — do not add them to the shared `AppColors` semantic-status palette (`ok`/`warn`/`danger`/`neutral` in `app_theme.dart`), which carries an existing, different meaning.
- No display gate on the experience badge — always shown, regardless of `defaultRate`/`onlineRate`/anything else on the tutor.
- No new DB migration, no new Prisma schema field.
- Backend e2e tests run as real HTTP calls against a running server (`api/test/*.e2e-spec.ts`, Jest, `maxWorkers: 1`), not mocks.
- Flutter has no HTTP-mocking test harness for `ApiClient`/`PeerApi` — Flutter tasks are verified with `flutter analyze`, not automated tests, plus manual pixel-verification.
- Flutter SDK is at `C:\Users\Administrator\flutter`, not on PATH — prepend `C:\Users\Administrator\flutter\bin` (PowerShell) or `/c/Users/Administrator/flutter/bin` (bash) before any `flutter` command.

---

### Task 1: Backend — experience-level filter and derived tier on search + detail

**Files:**
- Modify: `api/src/tutors/dto/search-tutors.dto.ts`
- Modify: `api/src/tutors/tutors.service.ts`
- Modify: `api/src/tutors/tutors.controller.ts`
- Test: `api/test/tutors.e2e-spec.ts`

**Interfaces:**
- Consumes: `Prisma.sql`/`Prisma.join`, `Prisma` client's `booking_session.count()`, existing `SearchTutorsDto` fields (`courseId`, `meetupLocationId`, `mode`, etc. — untouched by this task).
- Produces: `SearchTutorsDto.experienceLevel?: 'new' | 'experienced' | 'veteran' | 'expert' | 'master_tutor'`. `TutorsService.search()` items and `TutorsService.getTutorDetail()` both gain `completedSessionCount: number` and `experienceLevel: string` in their response — the shape Task 2's Flutter models parse. A private `tierForCompletedSessions(count: number): string` method on `TutorsService` is the single source of truth for the boundaries; nothing outside this task calls it directly (Task 3/4 only consume the string it produces via the API response).

- [ ] **Step 1: Write the failing e2e tests**

Open `api/test/tutors.e2e-spec.ts`. Add a small helper right after the existing `registerTutor` helper (inside the `describe` block, before `beforeAll`):

```ts
  const seedCompletedSessions = async (tutorId: string, courseId: string, count: number) => {
    if (count === 0) return;
    await db.query(
      `INSERT INTO booking_session (student_id, tutor_id, course_id, status)
       SELECT $1, $2, $3, 'completed' FROM generate_series(1, $4)`,
      [studentId, tutorId, courseId, count],
    );
  };
```

In `beforeAll`, after the existing T8 block (right before the "Approve T1-T3" comment), add eight boundary-value tutors under `courseId2` (kept off `courseId1` for the same reason T7/T8 are — so the pre-existing `courseId1`-scoped exact-`total` assertions are undisturbed):

```ts
    const experienceCounts: Record<string, number> = {
      TE0: 0,
      TE1: 1,
      TE10: 10,
      TE11: 11,
      TE20: 20,
      TE21: 21,
      TE50: 50,
      TE51: 51,
    };
    for (const [key, count] of Object.entries(experienceCounts)) {
      const t = await signup(key, tag);
      const reg = await request(BASE)
        .post('/api/me/tutor-registration')
        .set('Authorization', `Bearer ${t.token}`)
        .send({ universityId, defaultRate: 100, courseIds: [courseId2] })
        .expect(201);
      tutors[key] = reg.body.userId as string;
      await db.query(`UPDATE tutor_profile SET verification_state='approved' WHERE user_id=$1`, [
        tutors[key],
      ]);
      await seedCompletedSessions(tutors[key], courseId2, count);
    }
```

Add new `it` blocks after the existing "returns preferredMeetupLocation on detail when set, null otherwise" test:

```ts
  it('filters by experience level at every tier boundary', async () => {
    const casesForTier: Record<string, string[]> = {
      new: ['TE0'],
      experienced: ['TE1', 'TE10'],
      veteran: ['TE11', 'TE20'],
      expert: ['TE21', 'TE50'],
      master_tutor: ['TE51'],
    };
    for (const [tier, keys] of Object.entries(casesForTier)) {
      const r = await get(`/api/tutors?courseId=${courseId2}&experienceLevel=${tier}`).expect(200);
      const ids = r.body.items.map((i: { id: string }) => i.id);
      for (const key of keys) {
        expect(ids).toContain(tutors[key]);
      }
      // Every other boundary tutor must be excluded from this tier's result.
      const otherKeys = Object.values(casesForTier).flat().filter((k) => !keys.includes(k));
      for (const key of otherKeys) {
        expect(ids).not.toContain(tutors[key]);
      }
    }
  });

  it('returns completedSessionCount and experienceLevel on search results and detail', async () => {
    const r = await get(`/api/tutors?courseId=${courseId2}&experienceLevel=veteran`).expect(200);
    const te20 = r.body.items.find((i: { id: string }) => i.id === tutors.TE20);
    expect(te20.completedSessionCount).toBe(20);
    expect(te20.experienceLevel).toBe('veteran');

    await get(`/api/tutors/${tutors.TE51}`)
      .expect(200)
      .then((d) => {
        expect(d.body.completedSessionCount).toBe(51);
        expect(d.body.experienceLevel).toBe('master_tutor');
      });
  });

  it('rejects an unknown experienceLevel value (400)', () =>
    get(`/api/tutors?courseId=${courseId2}&experienceLevel=legendary`).expect(400));
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/tutors.e2e-spec.ts
```
Expected: FAIL — `experienceLevel` isn't recognized by the DTO yet (stripped or 400s unexpectedly), and `completedSessionCount`/`experienceLevel` are `undefined` in responses.

- [ ] **Step 3: Add the DTO field**

In `api/src/tutors/dto/search-tutors.dto.ts`, add after `mode`:

```ts
  @IsOptional()
  @IsIn(['new', 'experienced', 'veteran', 'expert', 'master_tutor'])
  experienceLevel?: 'new' | 'experienced' | 'veteran' | 'expert' | 'master_tutor';
```

(`IsIn` is already imported in this file from Task 3 of the prior location/mode-filters feature — no new import needed.)

- [ ] **Step 4: Implement the filter and derived tier in `tutors.service.ts`**

Add a private method to `TutorsService` (place it near the bottom of the class, after `getTutorDetail`):

```ts
  /**
   * Five evenly-spaced, growth-friendly tiers by all-time completed-session count (not
   * range-scoped like the tutor analytics dashboard's own stat) — see
   * documentation/specs/2026-07-20-experience-level-search-filter-design.md.
   */
  private tierForCompletedSessions(count: number): string {
    if (count >= 51) return 'master_tutor';
    if (count >= 21) return 'expert';
    if (count >= 11) return 'veteran';
    if (count >= 1) return 'experienced';
    return 'new';
  }
```

In `search()`, add one more entry to `conditions`, right after the existing `mode` block:

```ts
    if (dto.experienceLevel) {
      const bounds: Record<string, [number, number | null]> = {
        new: [0, 0],
        experienced: [1, 10],
        veteran: [11, 20],
        expert: [21, 50],
        master_tutor: [51, null],
      };
      const [min, max] = bounds[dto.experienceLevel];
      conditions.push(
        max == null
          ? Prisma.sql`COALESCE(csc.completed_count, 0) >= ${min}`
          : Prisma.sql`COALESCE(csc.completed_count, 0) BETWEEN ${min} AND ${max}`,
      );
    }
```

Add `completed_session_count: number;` to the `SearchRow` interface, right after `total_count`.

Update the raw SQL query — add the join and one select column:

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
        COALESCE(csc.completed_count, 0)::int             AS completed_session_count,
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
      LEFT JOIN (
        SELECT tutor_id, COUNT(*)::int AS completed_count
        FROM booking_session WHERE status = 'completed' GROUP BY tutor_id
      ) csc ON csc.tutor_id = u.id
      WHERE ${where}
      ORDER BY avg_rating DESC, review_count DESC, u.name ASC
      LIMIT ${dto.pageSize} OFFSET ${offset}
    `);
```

Update the `items.map(...)` in the return statement to include the two new fields, right after `reviewCount`:

```ts
        averageRating: Math.round(r.avg_rating * 100) / 100,
        reviewCount: r.review_count,
        completedSessionCount: r.completed_session_count,
        experienceLevel: this.tierForCompletedSessions(r.completed_session_count),
        occupied: r.occupied,
```

In `getTutorDetail()`, add a `completedSessions` count to the existing `Promise.all` array (it currently destructures `[agg, reviews, occupiedSession]`):

```ts
    const [agg, reviews, occupiedSession, completedSessions] = await Promise.all([
      this.prisma.review.aggregate({
        where: { target_id: uid },
        _avg: { rating: true },
        _count: { _all: true },
      }),
      this.prisma.review.findMany({
        where: { target_id: uid },
        orderBy: { created_at: 'desc' },
        take: 10,
        include: { app_user_review_author_idToapp_user: { select: { name: true } } },
      }),
      this.prisma.booking_session.findFirst({
        where: { tutor_id: uid, status: session_status.in_progress },
        select: { id: true },
      }),
      this.prisma.booking_session.count({
        where: { tutor_id: uid, status: session_status.completed },
      }),
    ]);
```

Add `completedSessionCount`/`experienceLevel` to the return object, right after `reviewCount`:

```ts
      averageRating:
        agg._avg.rating == null ? 0 : Math.round(Number(agg._avg.rating) * 100) / 100,
      reviewCount: agg._count._all,
      completedSessionCount: completedSessions,
      experienceLevel: this.tierForCompletedSessions(completedSessions),
```

- [ ] **Step 5: Update the controller's route comment**

In `api/src/tutors/tutors.controller.ts`:

```ts
  // GET /api/tutors?courseId=&minRate=&maxRate=&universityId=&meetupLocationId=&mode=&experienceLevel=&q=&availableOnly=&page=&pageSize=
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
Expected: PASS, all tests in the file green (including the pre-existing `courseId1`-scoped tests, unaffected by the new `courseId2` boundary tutors).

- [ ] **Step 8: Full e2e suite regression check**

```bash
cd api && npm run test:e2e
```
Expected: PASS except the pre-existing, unrelated `subscriptions.e2e-spec.ts` failures (caused by `SUBSCRIPTION_PRICE_ZMW` being unset in this dev environment — not something to fix, and not caused by this task).

- [ ] **Step 9: Commit**

```bash
git add api/src/tutors/dto/search-tutors.dto.ts api/src/tutors/tutors.service.ts api/src/tutors/tutors.controller.ts api/test/tutors.e2e-spec.ts
git commit -m "feat(api): add experience-level filter and tier to tutor search"
```

---

### Task 2: Flutter — data layer (models + API client)

**Files:**
- Modify: `app/lib/core/models.dart`
- Modify: `app/lib/core/peer_api.dart`

**Interfaces:**
- Consumes: nothing new — same JSON shape Task 1 added to `/api/tutors` and `/api/tutors/:id` responses.
- Produces: `TutorSummary.completedSessionCount`/`.experienceLevel` and `TutorDetail.completedSessionCount`/`.experienceLevel` (both `int`/`String`, non-nullable — the backend always returns them). `PeerApi.searchTutors()` gains an `experienceLevel` param. Task 3 and Task 4 consume these.

- [ ] **Step 1: Add the two fields to `TutorSummary`**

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
    required this.completedSessionCount,
    required this.experienceLevel,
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
  final int completedSessionCount;
  final String experienceLevel;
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
        completedSessionCount: j['completedSessionCount'] as int? ?? 0,
        experienceLevel: j['experienceLevel'] as String? ?? 'new',
        occupied: j['occupied'] as bool? ?? false,
      );
}
```

- [ ] **Step 2: Add the two fields to `TutorDetail`**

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
    required this.completedSessionCount,
    required this.experienceLevel,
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
  final int completedSessionCount;
  final String experienceLevel;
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
        completedSessionCount: j['completedSessionCount'] as int? ?? 0,
        experienceLevel: j['experienceLevel'] as String? ?? 'new',
        specializations:
            (j['specializations'] as List).map((e) => Course.fromJson(e as Map<String, dynamic>)).toList(),
        reviews: (j['reviews'] as List).map((e) => ReviewItem.fromJson(e as Map<String, dynamic>)).toList(),
      );
}
```

- [ ] **Step 3: Thread `experienceLevel` through `PeerApi.searchTutors`**

In `app/lib/core/peer_api.dart`, replace `searchTutors`:

```dart
  Future<Paged<TutorSummary>> searchTutors({
    String? courseId,
    bool availableOnly = false,
    String? meetupLocationId,
    String? mode,
    String? experienceLevel,
    int page = 1,
  }) async {
    final params = <String, String>{'page': '$page'};
    if (courseId != null) params['courseId'] = courseId;
    if (availableOnly) params['availableOnly'] = 'true';
    if (meetupLocationId != null) params['meetupLocationId'] = meetupLocationId;
    if (mode != null) params['mode'] = mode;
    if (experienceLevel != null) params['experienceLevel'] = experienceLevel;
    final q = Uri(queryParameters: params).query;
    return Paged.fromJson(await _api.get('/tutors?$q') as Map<String, dynamic>, TutorSummary.fromJson);
  }
```

- [ ] **Step 4: Verify with static analysis**

```bash
export PATH="/c/Users/Administrator/flutter/bin:$PATH"
cd app && flutter analyze
```
Expected: no new errors. `search_screen.dart`/`tutor_detail_screen.dart` don't read the two new fields yet — that's Tasks 3/4; the fields being non-optional with default fallbacks in `fromJson` keeps existing code compiling.

- [ ] **Step 5: Commit**

```bash
git add app/lib/core/models.dart app/lib/core/peer_api.dart
git commit -m "feat(app): add completedSessionCount/experienceLevel to tutor models and API client"
```

---

### Task 3: Flutter — experience badge widget + search screen filter

**Files:**
- Modify: `app/lib/shared/widgets.dart`
- Modify: `app/lib/features/search/search_screen.dart`

**Interfaces:**
- Consumes: `TutorSummary.completedSessionCount`/`.experienceLevel` (Task 2), `PeerApi.searchTutors({..., String? experienceLevel, ...})` (Task 2).
- Produces: `ExperienceBadge` widget (`app/lib/shared/widgets.dart`), constructor `ExperienceBadge({required String experienceLevel, required int completedSessionCount})` — Task 4 also uses this exact widget on the detail screen, so its constructor signature must not change without updating both call sites.

- [ ] **Step 1: Add the `ExperienceBadge` widget**

In `app/lib/shared/widgets.dart`, add after the `StatusPill` class:

```dart
/// Colored-dot badge showing a tutor's experience tier + all-time completed-session count.
/// Always shown — unlike the preferred-meetup-location badge, there's no scenario where
/// showing this is confusing, so it carries no display gate.
class ExperienceBadge extends StatelessWidget {
  const ExperienceBadge({super.key, required this.experienceLevel, required this.completedSessionCount});
  final String experienceLevel;
  final int completedSessionCount;

  static const _tiers = <String, (Color, String)>{
    'new': (Color(0xFF10B981), 'New'),
    'experienced': (Color(0xFF3B82F6), 'Experienced'),
    'veteran': (Color(0xFF8B5CF6), 'Veteran'),
    'expert': (Color(0xFFF59E0B), 'Expert'),
    'master_tutor': (Color(0xFFEF4444), 'Master Tutor'),
  };

  @override
  Widget build(BuildContext context) {
    final (color, label) = _tiers[experienceLevel] ?? _tiers['new']!;
    return Row(mainAxisSize: MainAxisSize.min, children: [
      Container(width: 8, height: 8, decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
      const SizedBox(width: 5),
      Text('$label · $completedSessionCount session${completedSessionCount == 1 ? '' : 's'}',
          style: TextStyle(color: AppColors.inkSoft, fontSize: 12, fontWeight: FontWeight.w600)),
    ]);
  }
}
```

- [ ] **Step 2: Add the experience dropdown filter**

In `app/lib/features/search/search_screen.dart`, add a field to `_SearchScreenState` alongside `_mode`:

```dart
  String _experienceLevel = 'any';
```

Replace `_search()`:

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
        experienceLevel: _experienceLevel == 'any' ? null : _experienceLevel,
      );
    } catch (e) {
      _searchError = e.toString();
    } finally {
      if (mounted) setState(() => _searching = false);
    }
  }
```

In `_pickerCard()`, add a dropdown right after the "Meetup spot" dropdown block and before the "Mode" `Row`:

```dart
          _dropdown(
            'Experience',
            _experienceLevel,
            const [
              ('any', 'Any experience'),
              ('new', 'New'),
              ('experienced', 'Experienced'),
              ('veteran', 'Veteran'),
              ('expert', 'Expert'),
              ('master_tutor', 'Master Tutor'),
            ],
            (v) {
              setState(() => _experienceLevel = v ?? 'any');
              _search();
            },
          ),
```

(This uses the existing `_dropdown(label, value, items, onChanged)` helper already in this file — no new widget needed for the dropdown itself, only the badge from Step 1.)

- [ ] **Step 3: Show the badge on the tutor card**

In `_TutorCard.build`, add the badge right after the rating `Row` and before the `if (tutor.defaultRate != null) ...` price line — i.e., insert a new line between the existing rating row and the price row, both currently inside one `Row` with a `Spacer()`. Keep the rating/price row exactly as-is; add a **new** `Row` after it:

```dart
                const SizedBox(height: 4),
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
                const SizedBox(height: 4),
                ExperienceBadge(
                  experienceLevel: tutor.experienceLevel,
                  completedSessionCount: tutor.completedSessionCount,
                ),
```

(This replaces the existing `const SizedBox(height: 4), Row(children: [...rating/price row...]),` block with the same block plus the two new lines appended after it — the rating/price `Row` itself is unchanged.)

- [ ] **Step 4: Verify with static analysis**

```bash
export PATH="/c/Users/Administrator/flutter/bin:$PATH"
cd app && flutter analyze
```
Expected: no new errors.

- [ ] **Step 5: Commit**

```bash
git add app/lib/shared/widgets.dart app/lib/features/search/search_screen.dart
git commit -m "feat(app): add experience badge and search filter to search screen"
```

---

### Task 4: Flutter — experience badge on tutor detail screen

**Files:**
- Modify: `app/lib/features/search/tutor_detail_screen.dart`

**Interfaces:**
- Consumes: `TutorDetail.completedSessionCount`/`.experienceLevel` (Task 2), `ExperienceBadge` widget (Task 3, imported via `../../shared/widgets.dart` which this file already imports).

- [ ] **Step 1: Add the badge**

In `_body(TutorDetail t)`, insert the badge right after `_ratingRow(t.averageRating, t.reviewCount)` and before the closing of that `Column`/the `SizedBox(height: 18)` that follows it:

```dart
              if (t.university != null)
                Text(t.university!.name, style: TextStyle(color: AppColors.inkSoft)),
              const SizedBox(height: 6),
              _ratingRow(t.averageRating, t.reviewCount),
              const SizedBox(height: 6),
              ExperienceBadge(
                experienceLevel: t.experienceLevel,
                completedSessionCount: t.completedSessionCount,
              ),
```

(This replaces the existing `const SizedBox(height: 6), _ratingRow(t.averageRating, t.reviewCount),` pair with the same two lines plus the badge appended after — the `if (t.university != null) ...` line above it and everything below it in `_body` is unchanged.)

- [ ] **Step 2: Verify with static analysis**

```bash
export PATH="/c/Users/Administrator/flutter/bin:$PATH"
cd app && flutter analyze
```
Expected: no new errors.

- [ ] **Step 3: Commit**

```bash
git add app/lib/features/search/tutor_detail_screen.dart
git commit -m "feat(app): show experience badge on tutor detail screen"
```

---

## Final step: manual pixel-verification and project status update

After all four tasks land, do one consolidated manual pixel-verification pass (same pattern as the location/mode filters feature): run the app, confirm the experience dropdown filters results correctly at a couple of tier boundaries, and confirm the badge renders with the correct color per tier in both light and dark mode. Then append a "Feature 8 — Experience-level search filter" entry to `documentation/PROJECT_STATUS_2026-07-18.md`, following the structure of the existing Feature entries, and strike the now-shipped item from the "Pending feature work" list — including whatever the final whole-branch review actually finds, which can't be known until it runs.
