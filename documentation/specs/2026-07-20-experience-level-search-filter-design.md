# Experience-level search filter — Design

Status: approved, not yet built. Written 2026-07-20.

## Problem

Tutor search has no way to filter by tutor experience, even though the strategy doc lists
it alongside subject/university/location/mode/price/rating/availability as one of the
filters students should have (`PeerTute – Business Features & Product strategy
considerations.txt`, §9 "Student Experience"). From the project status doc's "missing
search filter: experience level" backlog item.

## Approach

No new schema field, no tutor-entered input. "Experience level" is derived live from
`booking_session` rows where `status = 'completed'` and `tutor_id` matches — the same
underlying signal `analytics.service.ts` already counts for the tutor's own dashboard
(Feature 4), but counted **all-time** here, not range-scoped: experience is a career total,
not recent activity, so a tutor who was very active two years ago and quiet since should
still show as experienced today.

Five tiers, by completed-session count:

| Tier | Range | Badge color |
|---|---|---|
| New | 0 | `#10B981` (green) |
| Experienced | 1–10 | `#3B82F6` (blue) |
| Veteran | 11–20 | `#8B5CF6` (purple) |
| Expert | 21–50 | `#F59E0B` (amber) |
| Master Tutor | 51+ | `#EF4444` (red) |

These are evenly-spaced, growth-friendly milestones (not the original 1–19/20+ split, which
collapsed a 1-session tutor and a 19-session tutor into the same bucket) — chosen so the
platform has meaningful tiers to grow into over years of usage, not just at launch.

The five colors are a small, self-contained set for this one badge — not additions to the
shared `AppColors` semantic-status palette (`ok`/`warn`/`danger`/`neutral` in
`app_theme.dart`), since those tokens carry an existing meaning (approved/active,
pending/grace, banned/expired, closed) that doesn't map cleanly onto experience tiers.

## Backend (`api/`)

**`SearchTutorsDto`** (`api/src/tutors/dto/search-tutors.dto.ts`): add

```ts
@IsOptional()
@IsIn(['new', 'experienced', 'veteran', 'expert', 'master_tutor'])
experienceLevel?: 'new' | 'experienced' | 'veteran' | 'expert' | 'master_tutor';
```

**`tutors.service.ts`** `search()`: join a `COUNT(*)` subquery on `booking_session`
(`status = 'completed'`, grouped by `tutor_id`), following the same pattern already used for
the `avg_rating`/`review_count` aggregate join in this query. Select it as
`completed_session_count` and filter on it when `experienceLevel` is present:

- `new` → `= 0`
- `experienced` → `BETWEEN 1 AND 10`
- `veteran` → `BETWEEN 11 AND 20`
- `expert` → `BETWEEN 21 AND 50`
- `master_tutor` → `>= 51`

Return `completedSessionCount: number` and a derived `experienceLevel: string` (computed
from the same count, via a `CASE` expression or a small pure function applied after the
query — implementer's choice, whichever reads cleaner in that file) in each search row.

**`getTutorDetail()`**: add the same `completed_session_count` subquery/join and return
`completedSessionCount`/`experienceLevel` in the detail response, so the tier is available
without requiring a search first.

**`tutors.controller.ts`**: update the route comment to include `experienceLevel=`.

## Flutter app (`app/`)

**`models.dart`**: add `completedSessionCount` (`int`) and `experienceLevel` (`String`) to
`TutorSummary` and `TutorDetail`.

**`peer_api.dart`**: thread `experienceLevel` through `searchTutors(...)`.

**`search_screen.dart`**: a fourth filter row — an "Experience" dropdown (Any experience /
New / Experienced / Veteran / Expert / Master Tutor), same dropdown pattern as the meetup-spot
filter (a `SegmentedButton` would be cramped with 5 options plus the existing 3-segment Mode
control on a 375px screen). Triggers `_search()` on change, same as the other filters.

**Tutor card (`_TutorCard`) and `tutor_detail_screen.dart`**: a small badge showing a colored
dot + tier name + count, e.g. "● Veteran · 15 sessions" — **always shown, no display gate**.
Unlike the location filter's display gate (Feature 7), there is no scenario here where showing
the badge is confusing: a completed-session count is meaningful regardless of a tutor's
pricing, mode, or location fields.

## Out of scope

- No self-reported "years of experience" field.
- No change to the tutor analytics dashboard's own range-scoped completed-sessions stat
  (Feature 4) — this is a separate, all-time-only derivation for the filter/badge.
- No new entries in the shared `AppColors` semantic-status palette.

## Testing

- Backend e2e: search with each `experienceLevel` value returns only tutors whose completed
  count falls in that tier's range; boundary values (0, 1, 10, 11, 20, 21, 50, 51) get
  explicit coverage given the "evenly spaced but still has edges" tier design; `getTutorDetail()`
  returns the same tier/count consistently with search.
- Manual pixel-verification (established project practice): confirm the badge renders with
  the right color per tier, in both light and dark mode, and that the dropdown filter
  actually narrows results.
