-- PeerTute — Student budget requests + tutor matching (V1)
-- PostgreSQL 14+ · depends on 0001_init.sql
--
-- Students post a course/description/budget/deadline; tutors who teach that course at the
-- same university browse and express interest; each interested tutor gets a private chat
-- thread with the student (a new table, not a widened `message` or `group_message` — see
-- documentation/specs/2026-07-21-budget-requests-and-home-dashboard-design.md). No payment
-- tracking, no auto-booking-conversion, no deadline enforcement, no editing.

BEGIN;

CREATE TABLE tutoring_request (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    student_id   BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    course_id    BIGINT NOT NULL REFERENCES course(id),
    description  TEXT NOT NULL,
    budget_zmw   NUMERIC(10,2) NOT NULL CHECK (budget_zmw >= 0),
    deadline     DATE NULL,
    closed_at    TIMESTAMPTZ NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_tutoringrequest_student ON tutoring_request(student_id);
CREATE INDEX idx_tutoringrequest_course_open ON tutoring_request(course_id) WHERE closed_at IS NULL;

CREATE TABLE request_interest (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_id   BIGINT NOT NULL REFERENCES tutoring_request(id) ON DELETE CASCADE,
    tutor_id     BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (request_id, tutor_id)
);

CREATE INDEX idx_requestinterest_tutor ON request_interest(tutor_id);

CREATE TABLE request_message (
    id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_interest_id  BIGINT NOT NULL REFERENCES request_interest(id) ON DELETE CASCADE,
    sender_id            BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    body                 TEXT NOT NULL,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_requestmessage_interest ON request_message(request_interest_id);

COMMIT;
