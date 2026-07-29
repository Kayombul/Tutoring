# Tutor-curated testimonials — Design

Status: approved, not yet built. Written 2026-07-28.

## Problem

The Find tab's "Success stories" section (shown on the student dashboard, before a course
is picked — `_StudentDashboard` in `search_screen.dart`) currently auto-selects up to 5
platform-wide 5-star reviews with a comment, most recent first
(`DashboardService.testimonials()`). No tutor has any say in which of their own reviews —
if any — represents them there. Product direction: let each tutor pick **one** of their
own received reviews to feature as their testimonial; students only ever see
tutor-selected testimonials, not an algorithmic pick.

## Approach

One nullable pointer, not a new table: `tutor_profile.featured_review_id → review.id`.
A tutor may feature at most one review at a time (matches "pick *a* review," singular) —
setting a new one replaces the old, setting it to `null` un-features. No new concept for
"my reviews" either — `GET /me/reviews` already returns exactly the reviews a tutor has
received (author, rating, comment, course); the tutor picks from that existing list.

**Validation**: a tutor may only feature a review where `review.target_id` is their own
user id (a review *they received*, not one they wrote about someone else). Enforced
server-side on every write — the client can't be trusted to only offer legitimate
choices.

**Display**: `DashboardService.testimonials()` changes from "top-rated reviews
platform-wide" to "reviews explicitly featured by their tutor," joined through
`tutor_profile.featured_review_id`, most-recently-reviewed first, same `LIMIT 5` and same
response shape (`rating`, `comment`, `tutorName`, `courseTitle`) — no Flutter change
needed on the *display* side, since `search_screen.dart`'s existing "Success stories"
card and its already-correct "hide the whole section if empty" behavior both keep working
unmodified. If no tutor has featured anything yet, the section simply doesn't render,
same as it already does today when the query returns nothing.

## Data model

New migration (next number after `0014`):

```sql
ALTER TABLE tutor_profile
    ADD COLUMN featured_review_id BIGINT NULL
        REFERENCES review(id) ON DELETE SET NULL;
```

`ON DELETE SET NULL` — if a review is ever deleted (cascade from its session/group-session
being deleted), the tutor's featured slot just clears rather than leaving a dangling
reference or blocking the delete.

## Backend (`api/`)

**`UpdateTutorProfileDto`** (`api/src/profiles/dto/update-tutor-profile.dto.ts`): add a
genuinely nullable field (the only field on this DTO that needs "send `null` to clear" —
existing fields are all "omit to leave unchanged, provide to set," never "provide null"):

```ts
@IsOptional()
@ValidateIf((o) => o.featuredReviewId !== null)
@IsNumberString()
featuredReviewId?: string | null;
```

**`profiles.service.ts`** `updateTutorProfile()`: when `featuredReviewId !== undefined`,
either clear it (`null`) or validate the referenced review exists and
`review.target_id === (this tutor's own uid)`, rejecting with 400 otherwise (same
"only enable choices the caller is actually allowed to make" pattern
`resolvePreferredMeetupLocationId` already uses for cross-campus locations).

**`getTutorProfile()`**: include the currently-featured review (if any) in the response
as `featuredReview: { id, rating, comment, courseLabel } | null`, so the tutor's own
picker screen can show what's currently set without a second round-trip.

**`dashboard.service.ts`** `testimonials()`: rewrite the query to join through
`tutor_profile.featured_review_id` instead of ranking all reviews by rating — see
Display above for the exact shape (unchanged).

## Flutter app (`app/`)

- **New screen** `app/lib/features/tutor/testimonial_screen.dart`, reached from a new
  "Testimonial" row in the Profile screen's existing "Tutoring" card (alongside
  Verification/Subscription/Analytics — same `ListTile` pattern). Shows the tutor's
  currently-featured review (if any) at the top, then their full received-reviews list
  (reusing `GET /me/reviews`) each with a "Feature this" / "Featured" action, and a
  "Remove" action when one is currently featured.
- `PeerApi`/`models.dart`: a new `myReceivedReviews()` method (thin wrapper on the
  existing `GET /me/reviews`, previously uncalled from Flutter — `ReviewItem` isn't
  reused here since its shape doesn't carry a review `id`, needed here to submit
  `featuredReviewId`) and `setFeaturedReview(String? reviewId)` (thin wrapper on
  `PUT /me/tutor-profile`, also previously never called from Flutter — this is the first
  Flutter code path that writes to a tutor's profile after initial registration).
  `MyTutorProfile` gains a `featuredReview` field.

## Out of scope

- Multiple simultaneous featured reviews per tutor — one at a time, per the design intent
  above.
- Any admin-side moderation/removal of a tutor's featured choice — same "no admin
  curation in V1" stance the original testimonials feature already documented.
- Ranking/ordering testimonials by anything other than recency — matches the existing
  behavior being replaced.

## Testing

- Backend e2e: a tutor can feature one of their own received reviews and it appears via
  `GET /me/tutor-profile`; featuring a review authored *about* someone else (not
  targeting this tutor) is rejected with 400; un-featuring (`featuredReviewId: null`)
  clears it; `GET /me/dashboard`'s testimonials only include tutor-featured reviews, not
  arbitrary 5-star ones.
- Manual pixel-verification: the Testimonial screen's feature/un-feature flow, and that
  the Find tab's "Success stories" card shows the newly-featured review after refresh, in
  both light and dark mode.
