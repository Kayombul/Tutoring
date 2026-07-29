# Find-screen filter redesign — Design

Status: approved, not yet built. Written 2026-07-28.

## Problem

`search_screen.dart`'s `_pickerCard()` renders every filter control inline, always
expanded, above the results list: the Tutors/Group-sessions toggle, up to four cascading
academic dropdowns (University/School/Program/Course — most collapse to zero rows once a
campus has only one option, but Course always shows), Meetup spot, Experience, a Mode
segmented button, and an Available-now switch. On a real phone this routinely eats half
the screen before any results are visible. Product owner sketched a concept (`Drop down
concept.jpeg`, repo root): the secondary filters collapse into a single expandable
panel with a "Done" button, and closed by default the screen is just a slim filter
toggle plus the results list.

## Approach

Split `_pickerCard()`'s contents into two tiers instead of one flat list:

- **Always visible** (this is what makes searching possible at all, not a "filter" in the
  refine-your-results sense): the Tutors/Group-sessions toggle and the Course picker
  chain (University → School → Program → Course, same cascading-collapse behavior as
  today).
- **Collapsed behind a "Filters" toggle**: Meetup spot, Experience, Mode, and Available
  now — everything that refines an already-runnable search rather than making one
  possible. Collapsed by default. Tapping the toggle expands an inline panel (not a modal
  bottom sheet — the sketch shows it pushing the results down in place, scrollable
  itself if the device is short, not overlaying them) containing those four controls plus
  a **Done** button that collapses the panel back. There is no separate "Apply" step:
  each control already triggers `_search()`/`_loadGroupSessions()` on change today, same
  as now — Done only dismisses the panel, it doesn't gate when filtering happens.

No new state beyond a `bool _filtersExpanded = false`. No API, model, or backend changes
— this is a pure rearrangement of controls that already exist and already work.

## Filter-toggle affordance

A single row above the Course picker: a small button reading `Filters` with a
funnel/chevron icon, right-aligned (mirrors the sketch's bottom-left filter icon that
"highlights after pressing it" — adapted here to sit next to the segmented toggle rather
than floating over the search bar, since this screen has no separate search bar to
anchor to). While expanded, the icon/label switches to a filled/highlighted state
(`FilterChip`-style selected look) so it's visually obvious the panel is open, matching
the sketch's "highlighted after pressing it" annotation. Show a small badge/dot on the
toggle when any collapsed filter is non-default (`_locationId != null`, `_experienceLevel
!= 'any'`, `_mode != 'any'`, or `_availableOnly`) so a student doesn't forget an active
filter is narrowing results while the panel is collapsed.

## Flutter app (`app/`) — `search_screen.dart` only

- Add `bool _filtersExpanded = false;` to `_SearchScreenState`.
- Split `_pickerCard()`'s `Column` into: toggle row + course-picker chain (unconditional),
  then `AnimatedCrossFade` (or a plain `if (_filtersExpanded)` — no need for the fade to
  be fancy, just avoid a hard visual pop) wrapping the Meetup spot / Experience / Mode /
  Available-now block, ending in a `TextButton` labeled "Done" that sets
  `_filtersExpanded = false`.
- The active-filter badge is a small derived getter (`bool get _hasActiveFilters =>
  _locationId != null || _experienceLevel != 'any' || _mode != 'any' ||
  _availableOnly;`) — no new fields to track it separately.
- Everything downstream (`_dropdown`, `_search`, `_loadGroupSessions`, the two results
  areas) is unchanged; this is purely reorganizing what's already in `_pickerCard()`.

## Out of scope

- The Tutors/Group-sessions toggle and Course-picker chain moving behind the panel too —
  sketch and product intent are clear these stay always-visible since they're what makes
  a search possible, not a refinement.
- Any change to what filters exist or how they behave server-side.
- A modal/bottom-sheet presentation — sketch shows the panel pushing content in place,
  not overlaying it.

## Testing

Manual pixel-verification only (no backend/model change to e2e-test): confirm collapsed
state is visibly shorter than today's always-expanded card, confirm Done collapses the
panel, confirm each filter still triggers a re-search exactly as it does today, confirm
the active-filter badge appears/disappears correctly, and confirm both light and dark
theme render cleanly in both collapsed and expanded states.
