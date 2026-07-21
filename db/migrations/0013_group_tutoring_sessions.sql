-- PeerTute — Group tutoring sessions (V1)
-- PostgreSQL 14+ · depends on 0001_init.sql, 0012_tutor_preferred_meetup_location.sql
--
-- Adds group tutoring sessions as a parallel offering to one-on-one bookings. Reviews are
-- pooled with one-on-one reviews (one tutor rating average across both session types) via a
-- widened `review` table; messaging stays a separate table since the one-on-one `message`
-- table's participant check is a hard two-party comparison a group thread can't reuse. No
-- payment tracking, no cancellation, no editing — see
-- documentation/specs/2026-07-21-group-tutoring-sessions-v1-design.md.

BEGIN;

CREATE TYPE group_session_mode AS ENUM ('online', 'in_person');

CREATE TABLE group_session (
    id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tutor_id            BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    course_id           BIGINT NOT NULL REFERENCES course(id),
    title               TEXT NOT NULL,
    description         TEXT NULL,
    mode                group_session_mode NOT NULL,
    meetup_location_id  BIGINT NULL REFERENCES meetup_location(id),
    scheduled_start_at  TIMESTAMPTZ NOT NULL,
    duration_minutes    INT NOT NULL CHECK (duration_minutes > 0),
    price_per_student   NUMERIC(10,2) NOT NULL CHECK (price_per_student >= 0),
    max_seats           INT NOT NULL CHECK (max_seats > 0),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_groupsession_tutor ON group_session(tutor_id);
CREATE INDEX idx_groupsession_course_start ON group_session(course_id, scheduled_start_at);

CREATE TABLE group_session_participant (
    group_session_id  BIGINT NOT NULL REFERENCES group_session(id) ON DELETE CASCADE,
    student_id        BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    joined_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (group_session_id, student_id)
);

CREATE INDEX idx_groupsessionparticipant_student ON group_session_participant(student_id);

CREATE TABLE group_message (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    group_session_id   BIGINT NOT NULL REFERENCES group_session(id) ON DELETE CASCADE,
    sender_id          BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    body               TEXT NOT NULL,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_groupmessage_session ON group_message(group_session_id);

-- Widen `review` to accept either a one-on-one session or a group session, so the tutor's
-- overall average rating (GROUP BY target_id, unchanged anywhere it's queried) pools both.
ALTER TABLE review
    ALTER COLUMN session_id DROP NOT NULL,
    ADD COLUMN group_session_id BIGINT NULL REFERENCES group_session(id) ON DELETE CASCADE,
    ADD CONSTRAINT review_exactly_one_session_type
        CHECK ((session_id IS NOT NULL) <> (group_session_id IS NOT NULL));

ALTER TABLE review DROP CONSTRAINT review_session_id_author_id_key;
CREATE UNIQUE INDEX review_session_author_unique
    ON review(session_id, author_id) WHERE session_id IS NOT NULL;
CREATE UNIQUE INDEX review_group_session_author_unique
    ON review(group_session_id, author_id) WHERE group_session_id IS NOT NULL;

COMMIT;
