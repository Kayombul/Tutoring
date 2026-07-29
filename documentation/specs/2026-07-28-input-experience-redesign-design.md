# Input experience redesign: autocomplete catalog + year of study — Design

Status: approved, not yet built. Written 2026-07-28.

## Problem

Every academic-hierarchy picker in the app (University → School → Program → Course, plus
tutor registration/search/request forms) is a cascading set of dropdowns sourced from a
small, admin-seeded reference catalog. Two things prompted this redesign: the app is
about to be used at Copperbelt University specifically (not University of Zambia, the
current seed data), and as the catalog grows across multiple campuses/programs, static
dropdowns stop scaling — a Computer Science student and a student in a program that
happens to share a course code shouldn't have to hunt through a four-level cascade to
find "MA110." The product direction is: replace free-standing dropdowns with searchable
autocomplete text fields wherever the option set is large/open-ended, and let the
catalog grow from real user input rather than only from admin seeding — but with real
duplicate/spam protection, since two students typing "CS110" and "CSC 110" for the same
real course must not silently fork into two unrelated catalog entries.

## Scope decisions (confirmed)

- **University**: no longer a user-facing picker anywhere. The app is single-campus for
  now (Copperbelt University) — the seed script's one university row changes name, and
  every screen that used to show a University dropdown just doesn't ask anymore
  (resolved server-side to "the one university that exists").
- **School**: also retired as a user-facing concept. `program` gets a direct
  `university_id` (denormalized) so it no longer needs to route through `school` at all
  for anything user-facing. `school_id` on both `program` and existing `student_profile`
  rows stays as a legacy nullable column (no backfill migration risk on existing data,
  no new writes to it going forward).
- **Program of study** and **Course**: become fuzzy-matched autocomplete text fields,
  with controlled catalog growth (see below) — everywhere they currently appear as
  dropdowns (student profile, tutor registration, search filters, new tutoring request).
- **Course selector inside group-session creation**: stays a dropdown, unchanged. The
  product owner's rationale: a tutor creating a group session is already restricted to
  courses in their own `tutor_specialization` list — a short, already-known set for that
  one tutor — so a dropdown there is exactly right-sized and a fuzzy free-text field
  would add friction for no benefit.
- **Meetup spot**: stays a dropdown, unchanged. Unlike courses/programs, a bad or joke
  entry here is a real-world safety surface (a fabricated or unsafe meeting location),
  not just untidy data — the curated list stays admin-controlled only.
- **Experience level filter**: already a dropdown (5 fixed tiers), unchanged.
- **Year of study**: a new dropdown (1st–5th year), added to two forms that don't have it
  today — tutor registration (the year level a tutor primarily teaches at) and new
  tutoring request (the student's current year when asking for help). Not added to the
  general student profile screen — scope is exactly these two forms, per product
  direction.

## Catalog growth model (programs and courses)

Both `program` and `course` gain a `status` column: `'approved'` (the admin-seeded/
promoted state, searchable and suggestable to everyone) or `'pending'` (a user-submitted
candidate, invisible to other users' suggestions until promoted). All existing rows are
backfilled to `'approved'`.

**Submission flow**, identical for both program and course, when a user's typed text
doesn't match an existing `'approved'` row closely enough to just pick it:

1. Fuzzy-search `'pending'` rows too (same trigram similarity search, just filtered to
   the other status) — if a close-enough pending row already exists (someone else typed
   almost the same thing first), reuse that row instead of creating a second near-dupe.
2. Record this user as a distinct endorser of that row (`program_endorsement` /
   `course_endorsement`, unique on `(row_id, user_id)` — a user endorsing their own
   earlier submission again is a no-op, not a second vote).
3. If no close-enough pending row exists either, create a brand-new `'pending'` row and
   endorse it (endorsement count 1).
4. **Promotion to `'approved'`** happens when either: (a) distinct endorsement count
   reaches **2** (two different users independently landed on the same text — strong
   signal it's real, not a typo or spam), or (b) a staff member approves it directly in
   the admin console (covers the legitimate one-person-knows-a-real-course case, e.g. a
   tutor registering to teach a genuinely obscure elective nobody's requested yet).
   Promotion is a one-way status flip — no separate "promoted" table, the row itself just
   becomes visible.
5. **Rejection** (admin-only) sets a `rejected_at` timestamp instead of deleting the row —
   the submitter's own request/registration keeps pointing at a real `course_id`/
   `program_id` (never deletes/nullifies data someone already saved), it just never
   becomes suggestable to anyone else. A previously-rejected row is excluded from the
   pending-fuzzy-match step above, so a second independent submission of the same bad
   text creates its own new pending row rather than reviving a rejected one silently.

Fuzzy matching uses Postgres's `pg_trgm` trigram similarity (`similarity()` / the `%`
operator) — the standard fit for "handles spacing/punctuation/capitalization/
abbreviation differences" fuzzy text matching in Postgres, no new infra. Similarity
threshold and "good enough to just use it directly vs. offer as a suggestion to confirm"
are implementation-tuning constants, not product decisions — starting points: `>0.35`
similarity to appear as a suggestion at all, top 8 suggestions shown.

**Suggestions never include pending rows to anyone** — there's no user-facing signal
that a "pending" row exists as pending; it just quietly participates in matching for the
dedup-on-submission step. Only the admin console shows pending status explicitly.

## Data model

New migration `0016_catalog_moderation_and_year_of_study.sql`:

```sql
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TYPE catalog_status AS ENUM ('approved', 'pending');

ALTER TABLE program
  ADD COLUMN university_id BIGINT REFERENCES university(id) ON DELETE CASCADE,
  ADD COLUMN status catalog_status NOT NULL DEFAULT 'approved',
  ADD COLUMN submitted_by_user_id BIGINT REFERENCES app_user(id) ON DELETE SET NULL,
  ADD COLUMN rejected_at TIMESTAMPTZ NULL,
  ALTER COLUMN school_id DROP NOT NULL;

UPDATE program p SET university_id = s.university_id FROM school s WHERE p.school_id = s.id;
ALTER TABLE program ALTER COLUMN university_id SET NOT NULL;

CREATE INDEX idx_program_university_status ON program(university_id, status);
CREATE INDEX idx_program_name_trgm ON program USING gin (name gin_trgm_ops);

ALTER TABLE course
  ADD COLUMN status catalog_status NOT NULL DEFAULT 'approved',
  ADD COLUMN submitted_by_user_id BIGINT REFERENCES app_user(id) ON DELETE SET NULL,
  ADD COLUMN rejected_at TIMESTAMPTZ NULL;

CREATE INDEX idx_course_program_status ON course(program_id, status);
CREATE INDEX idx_course_code_title_trgm ON course USING gin ((code || ' ' || title) gin_trgm_ops);

CREATE TABLE program_endorsement (
  program_id BIGINT NOT NULL REFERENCES program(id) ON DELETE CASCADE,
  user_id    BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (program_id, user_id)
);

CREATE TABLE course_endorsement (
  course_id BIGINT NOT NULL REFERENCES course(id) ON DELETE CASCADE,
  user_id   BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (course_id, user_id)
);

ALTER TABLE tutor_profile ADD COLUMN year_of_study SMALLINT NULL CHECK (year_of_study BETWEEN 1 AND 5);
ALTER TABLE tutoring_request ADD COLUMN year_of_study SMALLINT NULL CHECK (year_of_study BETWEEN 1 AND 5);
```

(`program.school_id` becomes nullable and stops being written to going forward, but is
not dropped — existing rows/joins that still read it, if any, keep working.)

Regenerate `api/prisma/schema.prisma` via `db:pull` + `db:gen` after applying, per this
project's golden rule.

Seed script (`db/scripts/seed.js`): change `'University of Zambia'` → `'Copperbelt
University'` (single seeded university, matching the confirmed single-campus launch
target). Existing dev data referencing the old name is a local/dev-only concern, not a
production migration issue.

## Backend (`api/`)

**New `academics` endpoints** (suggest-only, `'approved'` rows only, fuzzy-ranked):

- `GET /academics/programs/suggest?q=` — university-scoped (the one seeded university,
  resolved server-side, not a query param) trigram search over `program.name`, top 8 by
  similarity.
- `GET /academics/courses/suggest?q=` — trigram search over `code || ' ' || title`
  (matches on either field), top 8 by similarity, **not** program-scoped — a course
  search should surface a match regardless of which program a different user filed it
  under, since the same course can legitimately sit under more than one program (this is
  explicitly why the product direction dropped the program→course cascade for input
  purposes).

**Resolve-or-create helper**, shared by every endpoint that currently takes a
`programId`/`courseId` and will now also accept free text
(`ProfilesService`/`TutoringRequestsService`):

```ts
async resolveOrCreateProgram(text: string, universityId: bigint, userId: bigint): Promise<bigint> {
  const approved = await this.fuzzyFind('program', text, { status: 'approved', universityId });
  if (approved) return approved.id;
  const pending = await this.fuzzyFind('program', text, { status: 'pending', universityId });
  if (pending) {
    await this.endorse('program', pending.id, userId);
    return pending.id;
  }
  const created = await this.prisma.program.create({
    data: { name: text, university_id: universityId, status: 'pending', submitted_by_user_id: userId },
  });
  await this.endorse('program', created.id, userId);
  return created.id;
}
```

`resolveOrCreateCourse` mirrors this (not university-scoped for matching, per the
suggest-endpoint note above; still requires a `program_id` to satisfy the existing
`NOT NULL` FK — uses whichever `program_id` this call site already resolved in the same
request).

`endorse(kind, id, userId)`: upsert into the endorsement table, then count distinct
`user_id` rows for that `(kind, id)` — if the count reaches 2, flip `status` to
`'approved'` in the same transaction.

**DTOs accept either an id or free text**, e.g. on `TutorRegistrationDto`:

```ts
@IsOptional() @IsNumberString() programId?: string;
@IsOptional() @IsString() @MaxLength(120) programText?: string;
```

Service-layer rule, applied consistently everywhere both appear: exactly one of the pair
must be present (reject 400 if both or neither) — `programId` means "the user picked an
existing suggestion," `programText` means "the user typed past the suggestions and
submitted free text," and the service resolves the latter via
`resolveOrCreateProgram`/`resolveOrCreateCourse` before proceeding as if `programId` had
been given directly. Same pattern for `courseId`/`courseText` on
`TutorRegistrationDto`, `UpdateStudentProfileDto`, `CreateTutoringRequestDto`, and the
tutor-specialization endpoint.

**Year of study**: `yearOfStudy?: number` (`@IsInt() @Min(1) @Max(5)`) added to
`TutorRegistrationDto`/`UpdateTutorProfileDto` (persists to `tutor_profile.year_of_study`)
and `CreateTutoringRequestDto` (persists to `tutoring_request.year_of_study`). Returned
as `yearOfStudy` in the corresponding response shapes.

**Admin console API** (`api/src/admin/`, extending the existing admin module):

- `GET /admin/catalog/pending?type=program|course` — list pending rows with their
  distinct-endorsement count and submitter name.
- `POST /admin/catalog/:type/:id/approve` — force-promote regardless of endorsement count.
- `POST /admin/catalog/:type/:id/reject` — set `rejected_at`.

## Admin app (`admin/`)

New page `PendingCatalog.tsx`, same list/approve/reject pattern as the existing
`Verifications.tsx` (reuse `useAsync`, `runAction`, `Pill`, `Empty`, `ErrorBanner`,
`ListSkeleton`, `Pager` — no new UI primitives needed), with a type toggle
(Programs/Courses) and each row showing the submitted text, submitter name, and
endorsement count out of the promotion threshold (2).

## Flutter app (`app/`)

**New shared widget** `AutocompleteField` in `shared/widgets.dart`, wrapping Flutter's
built-in `Autocomplete<T>` (keyboard navigation and filtering are free from the
framework — no new package needed):

- Debounced (~300ms) calls to a suggestion callback as the user types.
- Renders suggestions in a dropdown-like overlay under the field (standard
  `Autocomplete` behavior).
- If the user's final text doesn't exactly match a selected suggestion, the field's
  value is treated as free text (the `...Text` DTO field) rather than an id — the
  calling screen is responsible for tracking "did the user select a suggestion (have an
  id) or just type (have text)."
- Placeholder text is a required parameter so every call site supplies its own example
  (`"BSc Computer Science"`, `"CS110 - Programming I"`), per the confirmed guidance.

**Screens updated**:

- `become_tutor_screen.dart`: remove University/School dropdowns entirely. Replace
  Program dropdown with `AutocompleteField` hitting `/academics/programs/suggest`.
  Replace the course-teaching multi-select with `AutocompleteField`-driven
  add-a-course-at-a-time hitting `/academics/courses/suggest` (existing
  multi-course-selection UI shape, new input mechanism underneath). Add a Year of study
  dropdown (1st–5th).
- `create_request_screen.dart`: same Course `AutocompleteField` swap. Add a Year of study
  dropdown (1st–5th).
- Student profile screen: same Program `AutocompleteField` swap (University/School
  dropdowns removed).
- `search_screen.dart`: Course filter becomes `AutocompleteField`; University/School/
  Program cascade above it is removed entirely (search was always course-first anyway —
  this screen only ever used University/School/Program to narrow down to a course list,
  which the new course-suggest endpoint does directly without the cascade).
- Group-session creation screen: **unchanged** — course selector stays the existing
  dropdown, per the confirmed scope decision above.
- `PeerApi`/`models.dart`: add `suggestPrograms(q)`/`suggestCourses(q)`, thread
  `programText`/`courseText`/`yearOfStudy` through the relevant existing calls
  (`registerTutor`, `updateStudentProfile`, `createTutoringRequest`), add `yearOfStudy` to
  `MyTutorProfile`/`TutoringRequest` models.

## Out of scope

- Any merge/rename tooling in the admin console for pending entries that are near-dupes
  of each other or of an existing approved entry beyond what the automatic fuzzy-match
  step already catches at submission time — approve/reject only.
- Retroactively re-matching or cleaning up any pre-existing duplicate courses/programs
  already in the seed data.
- Changing `meetup_location` or the group-session course selector — both explicitly
  confirmed to stay as dropdowns.
- A configurable/multi-university flow — the university is resolved to "the one that
  exists" server-side; this is not a multi-campus-ready redesign, just this campus's
  launch shape.
- Backfilling `year_of_study` onto existing tutor/request rows created before this
  feature — new field, nullable, `null` for pre-existing rows.

## Testing

- Backend e2e: submitting free text that fuzzy-matches an approved row resolves to that
  row's id (no new row created); submitting free text with no match creates a pending
  row; a second, different user submitting matching-fuzzy text on the same pending row
  promotes it to approved; a rejected row doesn't get silently revived by a later
  independent submission of the same text; suggest endpoints never return pending or
  rejected rows; year-of-study accepts 1–5 and rejects out-of-range.
- Manual pixel-verification: autocomplete suggestions appear while typing on every
  updated screen, keyboard navigation works, submitting novel text succeeds without an
  id, the group-session course dropdown is confirmed untouched, light/dark mode.
