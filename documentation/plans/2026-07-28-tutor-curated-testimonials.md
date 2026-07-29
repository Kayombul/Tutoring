# Tutor-curated testimonials — Implementation Plan

**Status: DONE.** All 5 tasks built and verified (backend e2e: 4 new tests in
`reviews.e2e-spec.ts` + 135/135 full suite pass; `flutter analyze`: clean; manual
pixel-verification on the Android emulator — feature/un-feature round-trip and the
Find-tab "Success stories" card picking up the change, dark mode). One deviation from
plan: the e2e tests were added to `reviews.e2e-spec.ts` rather than a new block in
`profiles.e2e-spec.ts` — that file already had the exact tutor/student/closeSession
fixtures needed, avoiding a lot of duplicate setup.

**Goal:** Let a tutor pick one of their own received reviews to feature as their Find-tab
testimonial, replacing the current auto-picked-top-rated-reviews behavior. Per
`documentation/specs/2026-07-28-tutor-curated-testimonials-design.md`.

**Tech Stack:** NestJS 11 + PostgreSQL 16 + Prisma 7 (queries-only, raw-SQL migrations
own the schema) for `api/`; Flutter (provider + http) for `app/`.

## Global Constraints

- Raw SQL migrations in `db/migrations/` own the schema; never hand-edit
  `api/prisma/schema.prisma` — regenerate via `npm run db:pull && npm run db:gen` in
  `api/` after the migration.
- A tutor may only feature a review where `review.target_id` equals their own user id —
  enforced server-side, not just hidden client-side.
- Flutter has no HTTP-mocking test harness — verify Flutter changes with
  `flutter analyze` plus manual pixel-verification, not automated tests.

---

### Task 1: Database migration — `featured_review_id`

**Files:**
- Create: `db/migrations/0015_tutor_featured_review.sql`
- Modify (regenerated, not hand-edited): `api/prisma/schema.prisma`

- [ ] **Step 1: Write the migration**

```sql
-- PeerTute — Tutor-curated testimonial (Find-tab "Success stories")
-- PostgreSQL 14+ · depends on 0001_init.sql, 0013_group_tutoring_sessions.sql (widened review)
--
-- A tutor picks at most one of their own received reviews to feature as their
-- testimonial (documentation/specs/2026-07-28-tutor-curated-testimonials-design.md).
-- ON DELETE SET NULL: if the review is ever deleted, the featured slot just clears.

BEGIN;

ALTER TABLE tutor_profile
    ADD COLUMN featured_review_id BIGINT NULL
        REFERENCES review(id) ON DELETE SET NULL;

COMMIT;
```

Save to `db/migrations/0015_tutor_featured_review.sql`.

- [ ] **Step 2: Ensure Postgres is running, apply the migration**

```bash
powershell -File db/scripts/pg-dev.ps1 status   # start if not running
cd db && npm run migrate
cd db && npm run migrate:status                 # confirm 0015 applied
```

- [ ] **Step 3: Regenerate the Prisma schema and client**

```bash
cd api && npm run db:pull && npm run db:gen
```

- [ ] **Step 4: Confirm the relation field name**

```bash
grep -n "model tutor_profile" -A 20 api/prisma/schema.prisma
```

Note the exact name of the new relation field (expected: `review`, since `tutor_profile`
has no prior relation to `review` to collide with — the *existing* `review` model's two
relations to `app_user` are named things like `app_user_review_author_idToapp_user`
because *that* model has two FKs to the same target table; this new FK has no such
collision). Task 2 below assumes `review` — substitute if introspection named it
differently.

- [ ] **Step 5: Commit**

```bash
git add db/migrations/0015_tutor_featured_review.sql api/prisma/schema.prisma
git commit -m "feat(db): add tutor_profile.featured_review_id"
```

---

### Task 2: Backend — set/clear and validate the featured review

**Files:**
- Modify: `api/src/profiles/dto/update-tutor-profile.dto.ts`
- Modify: `api/src/profiles/profiles.service.ts`
- Test: `api/test/profiles.e2e-spec.ts`

**Interfaces:**
- Consumes: `PrismaService` (`this.prisma.review.findUnique`), `toBigId`.
- Produces: `UpdateTutorProfileDto.featuredReviewId?: string | null`.
  `ProfilesService.updateTutorProfile()` validates and persists it.
  `ProfilesService.getTutorProfile()` returns `featuredReview: { id, rating, comment,
  courseLabel } | null`. Task 4 (Flutter data layer) consumes this shape.

- [ ] **Step 1: Write the failing e2e tests**

Open `api/test/profiles.e2e-spec.ts`. This needs a review the tutor has actually
received, which needs a real closed session — reuse whatever booking/session-closing
helper pattern the existing tests in this file (or `bookings.e2e-spec.ts`, for reference
on driving a session to `closed`) already use. Add tests after the existing
preferred-meetup-location tests:

```ts
  it('features one of the tutor\'s own received reviews', async () => {
    // ... drive a session between this tutor and a student to `closed`, have the
    // student POST a review on it (rating 5, comment 'Great tutor!'), capturing the
    // review's id from that response.
    const featured = await auth(request(BASE).put('/api/me/tutor-profile'))
      .send({ featuredReviewId: reviewId })
      .expect(200);
    expect(featured.body.featuredReview.id).toBe(reviewId);
    expect(featured.body.featuredReview.rating).toBe(5);
    expect(featured.body.featuredReview.comment).toBe('Great tutor!');
  });

  it('rejects featuring a review not targeting this tutor (400)', async () => {
    // a review where author_id or target_id doesn't include this tutor as target —
    // e.g. a review this tutor WROTE about a student, if the test fixtures have one, or
    // insert one directly via db.query for a throwaway pair.
    await auth(request(BASE).put('/api/me/tutor-profile'))
      .send({ featuredReviewId: someoneElsesReviewId })
      .expect(400);
  });

  it('un-features by sending null', async () => {
    const cleared = await auth(request(BASE).put('/api/me/tutor-profile'))
      .send({ featuredReviewId: null })
      .expect(200);
    expect(cleared.body.featuredReview).toBeNull();
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
cd api && npx jest --config ./test/jest-e2e.json test/profiles.e2e-spec.ts
```
Expected: FAIL — `featuredReviewId` isn't recognized yet.

- [ ] **Step 3: Add the DTO field**

In `update-tutor-profile.dto.ts`, add `ValidateIf` to the import list and the field:

```ts
import {
  IsInt,
  IsNumber,
  IsNumberString,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
```

```ts
  @IsOptional()
  @ValidateIf((o) => o.featuredReviewId !== null)
  @IsNumberString()
  featuredReviewId?: string | null;
```

- [ ] **Step 4: Implement validation and persistence in `profiles.service.ts`**

In `updateTutorProfile()`, alongside the existing `preferredMeetupLocationId` handling:

```ts
    let featuredReviewId: bigint | null | undefined;
    if (dto.featuredReviewId !== undefined) {
      if (dto.featuredReviewId === null) {
        featuredReviewId = null;
      } else {
        const rid = toBigId(dto.featuredReviewId, 'featuredReviewId');
        const review = await this.prisma.review.findUnique({ where: { id: rid } });
        if (!review || review.target_id !== uid) {
          throw new BadRequestException('You can only feature a review you received');
        }
        featuredReviewId = rid;
      }
    }
```

Add to the `data:` object in the same method's `update()` call:

```ts
        ...(featuredReviewId !== undefined ? { featured_review_id: featuredReviewId } : {}),
```

In `getTutorProfile()`, add `review: { include: { booking_session: { include: { course: true } }, group_session: { include: { course: true } } } }` to the `include`, and add to the returned object (right after `preferredMeetupLocation`):

```ts
      featuredReview: p.review
        ? {
            id: p.review.id.toString(),
            rating: p.review.rating,
            comment: p.review.comment,
            courseLabel: (() => {
              const course = p.review.booking_session?.course ?? p.review.group_session?.course;
              return course ? `${course.code} · ${course.title}` : null;
            })(),
          }
        : null,
```

(Substitute the actual Prisma relation field name confirmed in Task 1 Step 4 if it isn't
`review`.)

- [ ] **Step 5: Rebuild, restart the API server, run the tests**

```bash
cd api && npm run build
```
Stop/restart `node dist/main.js`, then:
```bash
cd api && npx jest --config ./test/jest-e2e.json test/profiles.e2e-spec.ts
```
Expected: PASS.

- [ ] **Step 6: Full e2e regression check**

```bash
cd api && npm run test:e2e
```
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add api/src/profiles/dto/update-tutor-profile.dto.ts api/src/profiles/profiles.service.ts api/test/profiles.e2e-spec.ts
git commit -m "feat(api): let a tutor feature one of their own reviews"
```

---

### Task 3: Backend — dashboard testimonials from tutor-featured reviews

**Files:**
- Modify: `api/src/dashboard/dashboard.service.ts`
- Test: a dashboard e2e spec if one exists, otherwise add a focused test to
  `profiles.e2e-spec.ts` or a new `dashboard.e2e-spec.ts` — check first with
  `find api/test -iname "*dashboard*"`.

**Interfaces:**
- Produces: `DashboardService.testimonials()` returns only tutor-featured reviews.
  Response shape (`rating`, `comment`, `tutorName`, `courseTitle`) is unchanged from
  today — no Flutter change needed for this task.

- [ ] **Step 1: Write the failing e2e test**

If `api/test/dashboard.e2e-spec.ts` doesn't exist yet, create it following this file's
established pattern (signup, walk academic hierarchy, `db.query` for direct setup).
Assert: a tutor with a featured review appears in `GET /me/dashboard`'s `testimonials`;
a *different* 5-star reviewed tutor who has **not** featured anything does **not**
appear (this is the actual behavior change from today — proves the old
"any 5-star review" behavior is gone).

- [ ] **Step 2: Run it, confirm it fails** against the current (unmodified) query.

- [ ] **Step 3: Rewrite the query**

Replace `testimonials()`'s SQL:

```ts
  private async testimonials() {
    const rows = await this.prisma.$queryRaw<TestimonialRow[]>(Prisma.sql`
      SELECT r.rating::int AS rating, r.comment, u.name AS tutor_name,
        COALESCE(bc.title, gc.title) AS course_title
      FROM tutor_profile tp
      JOIN review r ON r.id = tp.featured_review_id
      JOIN app_user u ON u.id = tp.user_id
      LEFT JOIN booking_session bs ON bs.id = r.session_id
      LEFT JOIN course bc ON bc.id = bs.course_id
      LEFT JOIN group_session gs ON gs.id = r.group_session_id
      LEFT JOIN course gc ON gc.id = gs.course_id
      WHERE tp.featured_review_id IS NOT NULL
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
```

Update the doc comment above it — it currently says "no admin curation in V1"; replace
with something reflecting tutor curation now exists.

- [ ] **Step 4: Rebuild, restart, run the test**

```bash
cd api && npm run build
```
Restart `node dist/main.js`, run the new/updated test, confirm PASS.

- [ ] **Step 5: Full e2e regression check**

```bash
cd api && npm run test:e2e
```

- [ ] **Step 6: Commit**

```bash
git add api/src/dashboard/dashboard.service.ts api/test/
git commit -m "feat(api): Find-tab testimonials come from tutor-featured reviews"
```

---

### Task 4: Flutter — data layer

**Files:**
- Modify: `app/lib/core/models.dart`
- Modify: `app/lib/core/peer_api.dart`

- [ ] **Step 1: Add models**

In `models.dart`, add a `FeaturedReview` (nested in `MyTutorProfile`) and a
`MyReceivedReview` (distinct from the existing `ReviewItem` — that one has no `id`,
needed here to submit `featuredReviewId`):

```dart
class FeaturedReview {
  FeaturedReview({required this.id, required this.rating, required this.comment, required this.courseLabel});
  final String id;
  final int rating;
  final String? comment;
  final String? courseLabel;

  factory FeaturedReview.fromJson(Map<String, dynamic> j) => FeaturedReview(
        id: j['id'] as String,
        rating: j['rating'] as int,
        comment: j['comment'] as String?,
        courseLabel: j['courseLabel'] as String?,
      );
}

class MyReceivedReview {
  MyReceivedReview({required this.id, required this.rating, required this.comment, required this.courseLabel, required this.createdAt});
  final String id;
  final int rating;
  final String? comment;
  final String? courseLabel;
  final DateTime createdAt;

  factory MyReceivedReview.fromJson(Map<String, dynamic> j) {
    final course = j['course'] as Map<String, dynamic>?;
    return MyReceivedReview(
      id: j['id'] as String,
      rating: j['rating'] as int,
      comment: j['comment'] as String?,
      courseLabel: course == null ? null : '${course['code']} · ${course['title']}',
      createdAt: DateTime.parse(j['createdAt'] as String),
    );
  }
}
```

Add `featuredReview` to `MyTutorProfile` (constructor, field, and `fromJson`):

```dart
        featuredReview: j['featuredReview'] == null ? null : FeaturedReview.fromJson(j['featuredReview'] as Map<String, dynamic>),
```

- [ ] **Step 2: Add API methods**

In `peer_api.dart`, add near `myTutorProfile()`:

```dart
  Future<Paged<MyReceivedReview>> myReceivedReviews({int page = 1, int pageSize = 20}) async {
    final r = await _api.get('/me/reviews?page=$page&pageSize=$pageSize');
    return Paged.fromJson(r as Map<String, dynamic>, MyReceivedReview.fromJson);
  }

  Future<MyTutorProfile> setFeaturedReview(String? reviewId) async {
    final r = await _api.put('/me/tutor-profile', {'featuredReviewId': reviewId});
    return MyTutorProfile.fromJson(r as Map<String, dynamic>);
  }
```

(Confirm `ApiClient.put` sends a JSON body with an explicit `null` value rather than
omitting the key when the Dart value is `null` — check `core/api_client.dart`'s `put`
implementation and its JSON encoder; if it drops null values, un-featuring won't work.
If it does drop nulls, use a raw `Map<String, dynamic>{'featuredReviewId': reviewId}`
plus whatever low-level escape hatch the client offers for an explicit null, or send it
through a raw json-encoded body.)

- [ ] **Step 3: Verify with static analysis**

```bash
cd app && flutter analyze
```

- [ ] **Step 4: Commit**

```bash
git add app/lib/core/models.dart app/lib/core/peer_api.dart
git commit -m "feat(app): add data layer for tutor-curated testimonials"
```

---

### Task 5: Flutter — Testimonial screen + Profile entry point

**Files:**
- Create: `app/lib/features/tutor/testimonial_screen.dart`
- Modify: `app/lib/features/profile/profile_screen.dart`

**Interfaces:**
- Consumes: `PeerApi.myReceivedReviews()`, `PeerApi.setFeaturedReview()`,
  `PeerApi.myTutorProfile()` (Task 4).

- [ ] **Step 1: Build the screen**

A simple `StatefulWidget`: loads `myTutorProfile()` (for the current `featuredReview.id`,
to know what's already selected) and `myReceivedReviews()` in parallel. Renders:
- A header showing the currently-featured review (if any), with a "Remove" button
  (`setFeaturedReview(null)`, then reload).
- A list of all received reviews (`Card` per review — rating stars, comment, course
  label, date), each with a "Feature this" button, or a disabled/labeled state on
  whichever one is currently featured. Tapping "Feature this" calls
  `setFeaturedReview(review.id)`, then reloads both futures.
- Empty state ("No reviews yet") if the tutor has none.

Follow this project's existing screen conventions (`LoadingView`/`ErrorView`/
`EmptyView`/`SectionLabel` from `shared/widgets.dart`, `AppColors` from
`theme/app_theme.dart`) rather than inventing new patterns.

- [ ] **Step 2: Wire the Profile entry point**

In `profile_screen.dart`'s "Tutoring" `Card`, add a fourth `ListTile` (after Analytics):

```dart
              const Divider(height: 1),
              ListTile(
                leading: Icon(Icons.format_quote_rounded, color: AppColors.teal),
                title: const Text('Testimonial'),
                subtitle: const Text('Feature a review on the Find tab'),
                trailing: const Icon(Icons.chevron_right_rounded),
                onTap: () => Navigator.of(context).push(
                    MaterialPageRoute(builder: (_) => const TestimonialScreen())),
              ),
```

Add the import: `import '../tutor/testimonial_screen.dart';`

- [ ] **Step 3: Verify with static analysis**

```bash
cd app && flutter analyze
```

- [ ] **Step 4: Manual pixel-verification**

Run the app, sign in as a tutor with at least one received review, go to Profile →
Testimonial:
- Confirm the received-reviews list renders correctly.
- Feature one, confirm it shows as featured and the Profile round-trip reflects it.
- Switch to the Find tab (student role or a separate student account), confirm the
  newly-featured review appears in "Success stories."
- Un-feature it, confirm the Find-tab section either shows nothing or falls back
  cleanly if other tutors have testimonials featured.
- Light and dark mode.

- [ ] **Step 5: Commit**

```bash
git add app/lib/features/tutor/testimonial_screen.dart app/lib/features/profile/profile_screen.dart
git commit -m "feat(app): add tutor testimonial-picker screen"
```

---

## Final step: update the project status doc

After all five tasks are merged, append a "Feature — Tutor-curated testimonials" entry to
`documentation/PROJECT_STATUS_2026-07-18.md`, following the structure of the existing
"Feature N" entries.
