# Flexible Tutor Pricing — Design (2026-07-19)

## Purpose

Today a tutor has a single `default_rate`/`default_hours` pair to describe their pricing.
The project owner's strategy doc ("PeerTute – Business Features & Product strategy
considerations.txt", §1 "Flexible Tutor Pricing") wants tutors able to publish a structured
set of rates instead of one number, so students can compare pricing transparently before
reaching out. This is item #2 on the pending-feature list in
`documentation/PROJECT_STATUS_2026-07-18.md`.

## Scope (v1)

In scope:
- Two new, independent, optional rate fields on a tutor's profile: **hourly rate** and
  **online-session rate**.
- Both shown in tutor search results and tutor detail, alongside the existing
  `defaultRate`/`defaultHours`.
- The search `minRate`/`maxRate` filter matches against any of the three rate fields, not
  just `default_rate`, so a tutor who only sets `hourlyRate` isn't invisible to a
  price-filtered search.

Explicitly out of scope (deliberate, per brainstorming decisions):
- **Group session pricing** — belongs to the deferred "Group tutoring sessions" feature
  (already flagged in the project status doc as large enough to need its own brainstorm/spec
  cycle; this feature does not touch it).
- **Physical session price, home-visit surcharge, free-consultation flag** — considered
  during brainstorming and deliberately left out of v1; only hourly rate and online rate were
  chosen. `default_rate`/`default_hours` continues to serve as the tutor's general "usual
  package" rate for any other case (including in-person).
- **Wiring rates into the booking flow's price computation** — booking creation keeps its
  existing freeform `agreedRate`/`agreedPeriod` negotiation (FR-2.5) completely unchanged.
  These new rates are display-only reference information, not an enforced billing engine.
  This avoids introducing a "session mode" (online/physical/home-visit) concept into
  `booking_session`, which doesn't exist today and would be a materially larger change.
- **An "edit my rates after registration" Flutter screen** — there is currently no Flutter UI
  at all for `PUT /api/me/tutor-profile` (only the one-time registration form sets rates).
  That gap is pre-existing and unrelated to this feature; not addressed here.

## Schema

New migration `db/migrations/0010_tutor_pricing.sql`:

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

After the migration: regenerate Prisma (`db:pull` + `db:gen`) and commit the resulting
`api/prisma/schema.prisma`, per this project's schema-is-the-contract convention.

## API

### DTOs

`api/src/profiles/dto/tutor-registration.dto.ts` and
`api/src/profiles/dto/update-tutor-profile.dto.ts` each gain:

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

(Identical validation shape to the existing `defaultRate` field in both DTOs.)

### `ProfilesService`

- `registerTutor()`: pass `hourlyRate`/`onlineRate` through to the `tutor_profile` insert
  (`hourly_rate`, `online_rate` columns), same pattern as `defaultRate`/`defaultHours`.
- `updateTutorProfile()`: same, for the update path.
- `getTutorProfile()` (backs `GET /api/me/tutor-profile`): response adds `hourlyRate`,
  `onlineRate`.

### `TutorsService`

- `search()`: the raw SQL `SELECT` adds `tp.hourly_rate::float AS hourly_rate,
  tp.online_rate::float AS online_rate`; the mapped response item adds `hourlyRate`,
  `onlineRate`. The price-range filter changes from matching only `default_rate` to matching
  if any of the three rates falls in range:
  ```sql
  Prisma.sql`(
    tp.default_rate BETWEEN ${dto.minRate ?? 0} AND ${dto.maxRate ?? 100000}
    OR tp.hourly_rate BETWEEN ${dto.minRate ?? 0} AND ${dto.maxRate ?? 100000}
    OR tp.online_rate BETWEEN ${dto.minRate ?? 0} AND ${dto.maxRate ?? 100000}
  )`
  ```
  (Only added to the `conditions[]` array when `dto.minRate != null || dto.maxRate != null`,
  matching the existing pattern where `minRate`/`maxRate` are independently optional — the
  exact bound substitution needs to handle each being independently present, following
  `tutors.service.ts`'s existing per-filter `if` blocks rather than a single combined clause
  when only one of the two is set.)
- `getTutorDetail()`: response adds `hourlyRate`, `onlineRate` alongside `defaultRate`/
  `defaultHours`.

## Flutter

- `become_tutor_screen.dart`: the existing "Your rate" section (a `Row` with Rate and Usual
  length `TextField`s) gains two more optional fields — "Hourly rate" and "Online rate" —
  same `TextField`/`InputDecoration` styling (`prefixText: 'K '`, `suffixText: '/ hr'` for
  hourly; same for online). Values parsed with `double.tryParse` exactly like the existing
  `_rate` field, passed to `PeerApi.registerTutor()`.
- `models.dart`: `TutorSearchItem`, `TutorDetail`, `MyTutorProfile` each add
  `final double? hourlyRate;` and `final double? onlineRate;`, parsed in `fromJson` the same
  way as the existing `defaultRate: (j['defaultRate'] as num?)?.toDouble()`.
- `search_screen.dart` result card: alongside the existing `K{defaultRate}/hr` text, show
  hourly/online rate when set — only rendered if at least one is non-null, so tutors who
  haven't set them see no layout change.
- `tutor_detail_screen.dart`: extend the existing stat row (`_stat('Rate', ...)`,
  `_stat('Usual length', ...)`, `_stat('Status', ...)`) with the new rates via the same
  `_stat()` helper, shown only when set.

## Testing

- Backend e2e (live server, per this project's convention):
  - a tutor can register with `hourlyRate`/`onlineRate` set, and `GET /api/tutors/:id`
    returns both.
  - `GET /api/tutors?minRate=&maxRate=` finds a tutor who set only `hourlyRate` (not
    `default_rate`) within that range — the exact gap this feature's search-filter change
    closes.
  - `PUT /api/me/tutor-profile` can update `hourlyRate`/`onlineRate` independently of
    `defaultRate`.
- Flutter: no automated test — this codebase has no HTTP-mocking harness for form/search
  screens (consistent with prior features this session). Verified manually via the
  Flutter-web pixel-verification recipe: register a tutor with hourly + online rates set,
  confirm they render in search results and tutor detail.

## Open questions resolved during brainstorming

- Group session pricing excluded — belongs to the deferred group-tutoring redesign.
- Only hourly rate and online rate included in v1 (not physical rate, home-visit surcharge,
  or free-consultation flag).
- New fields are additive alongside `default_rate`/`default_hours`, not a replacement.
- Search price filter matches against any of the three rate fields, not just `default_rate`.
- Booking creation's freeform negotiation (`agreedRate`/`agreedPeriod`) is unchanged — these
  rates are reference/display information only.
