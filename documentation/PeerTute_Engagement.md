# PeerTute — Engagement & Ranking System

*Draft v1 — July 2026 · Companion to Product Spec v2*
*Scope decision: motivation + a modest, quality-gated search boost. Data hooks land in the MVP; the leaderboard/leagues/badges UI is Phase 2.*

## 1. Goal

Borrow Duolingo's retention mechanics (XP, streaks, leagues, badges) to keep tutors and students coming back — which on a single-campus launch is really a cold-start / retention problem. The system rewards the **healthy** behaviours that make the marketplace work (showing up, paying, reviewing, responding quickly), not raw volume.

## 2. The one rule that keeps it safe

**Quality drives discovery; engagement only motivates.** The ★ trust rating (and verification) remain the primary signal for who gets found. The engagement score adds only a **small, capped boost** on top — enough to break ties between comparable tutors, never enough to float a low-rated tutor above a better one. This is deliberate: letting raw activity drive search would re-open the fake-session and brigading holes that Spec v2 (§6.6) just closed.

To enforce it, XP is split into two buckets:

- **Eligible XP** — earned only from sessions that are *completed, payment-acknowledged by both sides, not stalled/flagged, and between accounts with genuine shared history*. Only this bucket feeds the search boost.
- **Cosmetic XP** — everything else (streak bonuses, badges, small daily-open nudges). Drives leaderboards and levels, but **never** touches search.

Because eligible XP inherits the v2 gating (both timers confirmed, both payment acks), a fake or self-dealt session simply can't mint boost points.

## 3. What earns XP

| Action | Side | Bucket | Notes |
|--------|------|--------|-------|
| Session completed **and** both payment-acks | both | Eligible | Core earner |
| Received a 4–5★ review | tutor | Eligible | Quality-weighted |
| Left a review after a session | both | Cosmetic | Encourages the trust loop |
| Responded to a booking request &lt; 2h | tutor | Cosmetic | Responsiveness |
| Attended with no no-show | student | Cosmetic | Reliability |
| Weekly-active streak kept | both | Cosmetic | Retention |
| Milestone badge unlocked | both | Cosmetic | One-off |

Stalled/auto-resolved sessions (v2 §6.4) and sessions missing a payment-ack earn **no** eligible XP and are excluded from the boost.

## 4. The modest search boost

Search results are ordered by relevance + quality first. Engagement enters only as a capped modifier:

```
rank_score = quality_component            (rating, review count, verification)
           + relevance_component          (course match, availability)
           + min(boost_cap, f(eligible_xp))   // capped engagement bump
```

- `boost_cap` is small (target: the boost can move a tutor at most a fraction of one rating-point-equivalent — a tie-breaker, not an override).
- Boost applies to **verified tutors only**.
- Boost decays toward recent activity (a tutor coasting on old XP slowly loses the bump), so it rewards staying active rather than a one-time grind.

*Exact cap and decay constants are tuning parameters — set them during Phase 2 once real data exists.*

## 5. Motivational mechanics (Phase 2 UI)

- **Levels** — lifetime XP → level, shown on profile. Cosmetic badge of experience.
- **Weekly leagues** — Duolingo-style divisions (e.g. Bronze → Silver → Gold), **per campus**, with a weekly XP reset for standing. Weekly reset keeps new users competitive and fits single-campus scale.
- **Streaks** — a *weekly-active* streak (not daily — tutoring isn't a daily habit). Include a "streak freeze"/grace week so a normal quiet week isn't punishing. Streaks must never pressure students into unnecessary bookings.
- **Badges** — milestone achievements (first 10 sessions, five 5★ reviews in a row, verified-for-a-year, etc.).

## 6. Data hooks (in the MVP)

Even though the UI is Phase 2, the plumbing ships now so history is captured from day one:

- **`xp_event`** — append-only ledger: one row per XP-earning action (`user_id`, optional `session_id`, `type`, `points`, `is_eligible`, `created_at`). Everything else (levels, leagues, boost) is *computed* from this ledger, so nothing is lost by deferring the UI.
- **`engagement_stats`** — cached per-user rollup (`lifetime_xp`, `eligible_xp`, `level`, `weekly_xp`, `current_streak_weeks`, `longest_streak_weeks`, `league_tier`) for fast reads.
- **`badge` / `user_badge`** — badge catalogue + awards (catalogue seeded now, awarding logic Phase 2).
- **`tutor_profile.engagement_boost`** — cached, capped boost value the search query reads.

See migration `db/migrations/0002_engagement.sql`.

## 7. Open tuning questions (Phase 2)

1. Exact XP values per action, `boost_cap`, and decay rate — set empirically.
2. League size / promotion-relegation rules per campus.
3. Whether students see a public leaderboard or only a private profile score (privacy consideration).
4. Anti-collusion: rate-limit eligible XP between the *same* student–tutor pair so a colluding pair can't farm each other.
