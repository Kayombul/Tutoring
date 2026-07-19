# Session-Based Tutor Pricing — Design (2026-07-19)

## Purpose

A revision of the just-built "flexible tutor pricing" feature
(`documentation/specs/2026-07-19-flexible-tutor-pricing-design.md`), requested before that
feature's branch (`feat/flexible-tutor-pricing`) merged. The original design added a
tutor-entered "Hourly rate" field alongside the existing "Rate"/"Usual length" pair, which
turned out to be redundant and confusing — two different hourly-ish numbers on one form. This
revision removes the hourly-rate concept from data entry entirely: tutors set session prices
(in-person, optional online), an hourly figure is only ever *derived* for students, never
entered.

Continues on the same branch (`feat/flexible-tutor-pricing`) since it hasn't merged yet —
this replaces part of that work rather than building on top of it.

## What changes from the original feature

- **Removed:** the `hourlyRate`/`hourly_rate` field added by the original feature, end to
  end (DB column, DTOs, service, search filter, Flutter model/API/form/display).
- **Kept, relabeled:** `default_rate`/`default_hours` (DB/API names unchanged) become
  "In-person session price" / "Typical session length" in the UI. `online_rate` (DB/API name
  unchanged) becomes "Online session price (optional)" in the UI.
- **New:** a derived, client-side-only "≈ K{price}/hour" display on the tutor detail screen,
  computed as `price / hours` — never stored, never sent to the backend.

## Schema

New migration `db/migrations/0011_drop_tutor_hourly_rate.sql` (forward-only — the just-added
`hourly_rate` column is dropped via a new migration, not by editing `0010_tutor_pricing.sql`
in place, consistent with this project's migration-immutability discipline):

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

After the migration: regenerate Prisma (`db:pull` + `db:gen`), commit the resulting
`schema.prisma`.

## Backend

- `TutorRegistrationDto` / `UpdateTutorProfileDto`: remove the `hourlyRate` field added by
  the original feature. `onlineRate` stays, unchanged validation.
- `ProfilesService.registerTutor()` / `getTutorProfile()` / `updateTutorProfile()`: remove
  all `hourly_rate`/`hourlyRate` read/write code added by the original feature.
- `TutorsService`: remove `hourly_rate`/`hourlyRate` from the `SearchRow` interface, the
  SELECT, and the response mapping in `search()`; remove `hourlyRate` from
  `getTutorDetail()`. The price-filter condition-building (the AND-per-column/OR-across-
  columns logic added by the original feature) drops from three rate columns to two
  (`default_rate`, `online_rate`) — same structure, one fewer branch in both the column list
  and the regression test.

## Flutter

### Registration form (`become_tutor_screen.dart`)

- Section label: "Your rate" → **"Pricing"**.
- `_rate` field: label "Rate" → **"In-person session price"**; remove the `/ hr` suffix
  (it's a session price, not hourly).
- `_hours` field: label "Usual length" → **"Typical session length"**.
- `_onlineRate` field: label "Online rate (optional)" → **"Online session price
  (optional)"**; remove the `/ hr` suffix.
- Remove the `_hourlyRate` controller entirely (field declaration, `dispose()`, form widget,
  the `hourlyRate:` argument in the `_api.registerTutor(...)` call).

### Student-facing display

Asymmetric treatment — compact on the dense search list, full breakdown on the roomier
detail screen:

**`search_screen.dart`** (`_TutorCard`): replace the current rate-line block (which showed
`K{hourlyRate}/hr` / `K{onlineRate} online`) with:
- A compact combined line: `K{defaultRate} • {defaultHours}h session` (only rendered when
  `defaultRate != null`; when `defaultHours` is also null, just `K{defaultRate}`).
- A second line `K{onlineRate} online` when `onlineRate != null` (unchanged from the
  original feature's treatment of this field, just no longer paired with the removed hourly
  line).
- No `≈/hour` approximation here — not enough room in a dense list row.

**`tutor_detail_screen.dart`**: collapse the existing 3-stat `Row` (`_stat('Rate', ...)`,
`_stat('Usual length', ...)`, `_stat('Status', ...)`) into a **2-stat Row**
(`_stat('Pricing', ...)`, `_stat('Status', ...)`), where the Pricing stat's value is
`K{defaultRate} • {defaultHours}h session` (or `K{defaultRate}` alone if `defaultHours` is
null, or `—` if `defaultRate` itself is null — matching the existing null-handling
convention). Below the `Card`, add a derived-approximation block:
```dart
if (t.defaultRate != null && t.defaultHours != null && t.defaultHours! > 0) ...[
  const SizedBox(height: 12),
  Text('≈ K${(t.defaultRate! / t.defaultHours!).toStringAsFixed(0)}/hour',
      style: TextStyle(color: AppColors.inkSoft, fontSize: 13, fontWeight: FontWeight.w600)),
],
if (t.onlineRate != null && t.defaultHours != null && t.defaultHours! > 0) ...[
  const SizedBox(height: 4),
  Text('Online: K${t.onlineRate!.toStringAsFixed(0)} · ≈ K${(t.onlineRate! / t.defaultHours!).toStringAsFixed(0)}/hour',
      style: TextStyle(color: AppColors.inkSoft, fontSize: 13, fontWeight: FontWeight.w600)),
],
```
Both the in-person and online approximations use the same `defaultHours` ("Typical session
length") as the divisor — there is only one session-length field in this design; online
sessions are assumed to run the same typical length as in-person ones. Division only happens
when `defaultHours` is a positive number, avoiding a divide-by-zero/null crash.

### Models (`models.dart`) and API client (`peer_api.dart`)

- `TutorSummary`, `TutorDetail`, `MyTutorProfile`: remove the `hourlyRate` field added by the
  original feature (constructor param, field, `fromJson` line). `onlineRate` stays.
- `PeerApi.registerTutor()`: remove the `hourlyRate` parameter and its conditional body
  entry.

## Testing

- Backend: remove/adjust the e2e assertions the original feature added for `hourlyRate` in
  `profiles.e2e-spec.ts` and `tutors.e2e-spec.ts` (the T6 price-filter regression fixture
  drops its `hourlyRate` value and uses `onlineRate` alone to keep exercising the
  multi-column AND-per-column/OR-across-columns correctness property with 2 columns instead
  of 3).
- Flutter: no automated test (consistent with this project's convention for these screens);
  manual pixel-verification of the registration form and both display surfaces (search card,
  tutor detail) in both light and dark mode, following the project's established recipe.

## Non-goals (unchanged from the original feature)

Group session pricing, physical-session-specific pricing beyond the renamed
"in-person session price", home-visit surcharge, free-consultation flag, and wiring prices
into the booking-creation flow's price computation remain out of scope.
