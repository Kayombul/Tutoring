# Search filters: location and mode — Design

Status: approved, not yet built. Written 2026-07-20.

## Problem

Tutor search (FR-2.2) has no way to filter by meetup location or session mode
(online / in-person), even though the underlying data mostly already exists. From the
project status doc's "missing search filters" list.

## Approach

Reuse existing data wherever possible instead of adding new concepts:

- **Location**: the curated per-university `meetup_location` list already exists (used
  today only at booking time). Add an optional preferred-location field to
  `tutor_profile`, sourced from that same list. This is also FR-3.7 ("a tutor can set a
  preferred meetup location"), which exists in the requirements doc but was never built.
- **Mode**: no new field. A tutor already has independent optional `default_rate`
  (in-person price) and `online_rate` (online price) from Feature 6. Derive "in-person"
  from `default_rate != null` and "online" from `online_rate != null`. A tutor with both
  set matches both filters.

## Data model

New migration (next sequential number after `0011`):

```sql
ALTER TABLE tutor_profile
  ADD COLUMN preferred_meetup_location_id BIGINT NULL
    REFERENCES meetup_location(id) ON DELETE SET NULL;

CREATE INDEX idx_tutorprofile_preferred_location
  ON tutor_profile(preferred_meetup_location_id);
```

Nullable, no cross-field constraint against `default_rate`/`online_rate` — a tutor can
set a preferred spot independent of which prices they've filled in (see Display logic
below for why this doesn't leak into a confusing UI).

Regenerate `api/prisma/schema.prisma` via `db:pull` + `db:gen` after the migration, per
this project's golden rule (raw SQL migrations own the schema).

## Backend (`api/`)

**`TutorRegistrationDto`, `UpdateTutorProfileDto`** (`api/src/profiles/dto/`): add

```ts
@IsOptional()
@IsNumberString()
preferredMeetupLocationId?: string;
```

**`profiles.service.ts`** (`registerAsTutor`, `updateTutorProfile`): when
`preferredMeetupLocationId` is present, validate it exists **and** belongs to the
tutor's own `universityId` — same pattern `bookings.service.ts` already uses to
validate `meetupLocationId` at booking time. Reject cross-campus locations.

**`SearchTutorsDto`** (`api/src/tutors/dto/search-tutors.dto.ts`): add

```ts
@IsOptional()
@IsNumberString()
meetupLocationId?: string;

@IsOptional()
@IsIn(['in_person', 'online'])
mode?: 'in_person' | 'online';
```

**`tutors.service.ts`** `search()`: two more entries in the `conditions` array,
following the existing pattern:

- `meetupLocationId` → `tp.preferred_meetup_location_id = ${toBigId(...)}`
- `mode === 'in_person'` → `tp.default_rate IS NOT NULL`
- `mode === 'online'` → `tp.online_rate IS NOT NULL`

Join `meetup_location` (left join, same style as the existing `university` join) and
return `{ id, name }` as `preferredMeetupLocation` in each search row and in
`getTutorDetail()`.

## Display logic (the one contested part of this design)

**Only show the preferred-location on tutor cards and the tutor detail screen when
`defaultRate != null`.** The field is still stored and still filterable regardless of
`defaultRate` — but rendering it unconditionally produces a confusing state: a search
for "In-person" correctly excludes an online-only tutor, but if that tutor's profile
still displayed "Preferred meetup: Library," a student who opened it from elsewhere
would reasonably wonder why an online-only tutor has an in-person meetup spot. Gating
display on `defaultRate != null` keeps what's shown consistent with what search means
by "in-person." This is a display-only rule — no storage or validation change, and no
new field.

## Flutter app (`app/`)

**`become_tutor_screen.dart`**: new "Preferred meetup spot (optional)" dropdown in the
Pricing section, populated via the existing `_api.meetupLocations(uniId)` call
(`GET /academics/universities/:id/meetup-locations`, already used elsewhere), enabled
once a university is selected. Same dropdown pattern as the existing School/Program
pickers on this screen.

**`search_screen.dart`**: the filter card currently has course pickers plus an
"Available now only" switch — `minRate`/`maxRate`/`q` exist in the API but were never
wired into this screen either; out of scope here, not touching them. Add, next to
"Available now only":

- A location dropdown, populated the same way as on `become_tutor_screen.dart`, once a
  university is resolved (reuses the picker's existing `_uniId`).
- A three-way mode selector (Any / In-person / Online), `SegmentedButton` to match the
  existing analytics-screen range selector's pattern.

Both trigger `_search()` on change, same as the existing `_availableOnly` switch.

**`models.dart` / `peer_api.dart`**: thread `meetupLocationId` and `mode` through
`searchTutors(...)`; add `preferredMeetupLocation` (`Ref?`) to `TutorSummary` and
`TutorDetail`.

**Tutor card (`_TutorCard` in `search_screen.dart`) and `tutor_detail_screen.dart`**:
show `Preferred meetup: {name}` only when `tutor.defaultRate != null &&
tutor.preferredMeetupLocation != null` — see Display logic above.

## Out of scope

- Admin console — doesn't currently expose tutor pricing for editing either; staying
  consistent with that precedent (Feature 6 was also Flutter+API only).
- Any cross-field requirement or warning (e.g. blocking/nudging a tutor who sets a
  location but no in-person price) — storage stays unconditional, only display is
  gated.
- `minRate`/`maxRate`/`q` UI wiring in `search_screen.dart` — pre-existing gap, not
  introduced or worsened by this feature.

## Testing

- Backend e2e: search with `mode=in_person` excludes an online-only tutor and vice
  versa; search with `meetupLocationId` matches only tutors with that exact preferred
  location; registration/update rejects a `preferredMeetupLocationId` from a different
  university than the tutor's own.
- Manual pixel-verification (per this project's established practice — every prior
  feature this session found real bugs only at this step): confirm the online-only
  tutor case above — search filters correctly, and the location does **not** appear on
  that tutor's card or detail screen despite being stored.
