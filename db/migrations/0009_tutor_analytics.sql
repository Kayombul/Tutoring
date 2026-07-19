-- PeerTute — Tutor analytics event log
-- PostgreSQL 14+ · depends on 0001_init.sql
--
-- Generic event log rather than a dedicated counter column: event_type is an enum so
-- future event types (e.g. search_appearance) can be added with ALTER TYPE ... ADD VALUE,
-- no new table/migration needed. actor_user_id is nullable so a row survives if the
-- viewing user's account is later deleted.

BEGIN;

CREATE TYPE analytics_event_type AS ENUM ('profile_view');

CREATE TABLE tutor_analytics_event (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tutor_id      BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    event_type    analytics_event_type NOT NULL,
    actor_user_id BIGINT REFERENCES app_user(id) ON DELETE SET NULL,
    occurred_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_tutor_analytics_event_tutor ON tutor_analytics_event(tutor_id, event_type, occurred_at);

COMMIT;
