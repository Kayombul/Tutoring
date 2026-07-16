-- PeerTute — Engagement & Ranking hooks (Phase 2 feature, data captured from MVP)
-- PostgreSQL 14+ · depends on 0001_init.sql
-- See PeerTute_Engagement.md for the design. UI is Phase 2; this migration lands
-- the append-only XP ledger + cached rollups so history is captured day one.

BEGIN;

-- XP bucket: 'eligible' XP can feed the capped search boost; 'cosmetic' never does.
CREATE TYPE xp_bucket AS ENUM ('eligible', 'cosmetic');

-- The kind of action that earned XP (extend as mechanics are tuned).
CREATE TYPE xp_event_type AS ENUM (
    'session_completed_paid',   -- eligible
    'review_received_high',     -- eligible (4-5 star)
    'review_left',              -- cosmetic
    'fast_response',            -- cosmetic
    'no_show_free_session',     -- cosmetic
    'weekly_streak',            -- cosmetic
    'badge_unlocked'            -- cosmetic
);

-- ---------------------------------------------------------------------------
-- Append-only XP ledger — the single source of truth for all engagement.
-- Levels, leagues, streaks and the boost are all COMPUTED from these rows.
-- ---------------------------------------------------------------------------
CREATE TABLE xp_event (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    session_id  BIGINT REFERENCES booking_session(id)   ON DELETE SET NULL,
    type        xp_event_type NOT NULL,
    bucket      xp_bucket     NOT NULL,
    points      INTEGER       NOT NULL CHECK (points >= 0),
    created_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
);

-- Cached per-user rollup for fast reads (recomputable from xp_event).
CREATE TABLE engagement_stats (
    user_id               BIGINT PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
    lifetime_xp           INTEGER  NOT NULL DEFAULT 0 CHECK (lifetime_xp >= 0),
    eligible_xp           INTEGER  NOT NULL DEFAULT 0 CHECK (eligible_xp >= 0),  -- feeds boost only
    level                 INTEGER  NOT NULL DEFAULT 1 CHECK (level >= 1),
    weekly_xp             INTEGER  NOT NULL DEFAULT 0 CHECK (weekly_xp >= 0),    -- resets weekly for leagues
    current_streak_weeks  INTEGER  NOT NULL DEFAULT 0 CHECK (current_streak_weeks >= 0),
    longest_streak_weeks  INTEGER  NOT NULL DEFAULT 0 CHECK (longest_streak_weeks >= 0),
    league_tier           TEXT,                                                  -- bronze/silver/gold/... per campus
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Badge catalogue (seeded now) + awards (awarding logic Phase 2).
CREATE TABLE badge (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code         TEXT NOT NULL UNIQUE,       -- e.g. 'first_10_sessions'
    name         TEXT NOT NULL,
    description  TEXT,
    icon_ref     TEXT
);

CREATE TABLE user_badge (
    user_id     BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    badge_id    BIGINT NOT NULL REFERENCES badge(id)    ON DELETE CASCADE,
    awarded_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, badge_id)
);

-- Cached, capped boost the tutor search query reads. Kept small on purpose:
-- quality/verification remain the primary sort; this is only a tie-breaker.
ALTER TABLE tutor_profile
    ADD COLUMN engagement_boost NUMERIC(4,3) NOT NULL DEFAULT 0
    CHECK (engagement_boost >= 0 AND engagement_boost <= 0.100);  -- hard ceiling (tuning param)

-- Indexes for leaderboard / ledger reads
CREATE INDEX idx_xp_event_user      ON xp_event(user_id);
CREATE INDEX idx_xp_event_created   ON xp_event(created_at);
CREATE INDEX idx_engstats_weeklyxp  ON engagement_stats(weekly_xp DESC);   -- weekly league board
CREATE INDEX idx_userbadge_user     ON user_badge(user_id);

COMMIT;
