-- PeerTute — Notifications (in-app + push)
-- PostgreSQL 14+ · depends on 0001_init.sql, 0013_group_tutoring_sessions.sql
--
-- Adds in-app notifications and a device-token table for push delivery. `notification.type`
-- is TEXT, not a Postgres enum (this project's no-migration-schema philosophy already treats
-- enum churn as friction, and the set of notification kinds is expected to keep growing) —
-- validation of known values lives in the application layer. `device_token` is a separate
-- table, not a column on app_user, since an FCM token is inherently multi-device; the nearest
-- existing precedent for a one-row-per-device table is user_refresh_token. See
-- documentation/specs/2026-08-01-notifications-design.md.

BEGIN;

CREATE TABLE notification (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    type        TEXT NOT NULL,
    title       TEXT NOT NULL,
    body        TEXT NOT NULL,
    data        JSONB NULL,
    read_at     TIMESTAMPTZ NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_notification_user_created ON notification(user_id, created_at DESC);
CREATE INDEX idx_notification_user_unread ON notification(user_id) WHERE read_at IS NULL;

CREATE TABLE device_token (
    token         TEXT PRIMARY KEY,
    user_id       BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    platform      TEXT NOT NULL CHECK (platform IN ('android', 'ios', 'web')),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_devicetoken_user ON device_token(user_id);

-- One-shot guard for the group-session reminder sweep (Task 5) — without it, a cron running
-- every few minutes would re-notify every participant on every tick until the session starts.
ALTER TABLE group_session ADD COLUMN reminder_sent_at TIMESTAMPTZ NULL;

COMMIT;
