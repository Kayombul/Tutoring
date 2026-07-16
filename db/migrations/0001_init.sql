-- PeerTute — Initial schema (Phase 1 MVP)
-- PostgreSQL 14+
-- Synced to Product Spec v2 (peer-review revisions, Section 6).
-- Generated from the ER data model. Run inside a transaction.

BEGIN;

-- Case-insensitive text for emails
CREATE EXTENSION IF NOT EXISTS citext;

-- ---------------------------------------------------------------------------
-- Enumerated types (well-defined state sets)
-- ---------------------------------------------------------------------------
CREATE TYPE verification_status AS ENUM ('unverified', 'pending', 'approved', 'rejected');
CREATE TYPE subscription_status AS ENUM ('trial', 'active', 'grace', 'past_due', 'cancelled', 'expired');
-- session_status: 'stalled' added in v2 (6.4)
CREATE TYPE session_status       AS ENUM ('requested', 'confirmed', 'in_progress', 'completed', 'cancelled', 'declined', 'expired', 'stalled');
CREATE TYPE timer_agreement      AS ENUM ('pending', 'start_agreed', 'stop_agreed', 'disputed');
CREATE TYPE report_status        AS ENUM ('open', 'reviewed', 'resolved');
-- report_type: new in v2 (6.6)
CREATE TYPE report_type          AS ENUM ('misconduct', 'no_show', 'other');
-- doc_type: 'institution_credential' generalized in v2 (6.7)
CREATE TYPE doc_type             AS ENUM ('result_slip', 'live_photo', 'institution_credential', 'admissions_letter', 'union_stamp', 'national_id', 'student_id');
CREATE TYPE doc_status           AS ENUM ('pending', 'approved', 'rejected');
CREATE TYPE staff_role           AS ENUM ('moderator', 'admin');

-- ---------------------------------------------------------------------------
-- Staff (internal admin app users)
-- ---------------------------------------------------------------------------
CREATE TABLE staff_user (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name        TEXT        NOT NULL,
    role        staff_role  NOT NULL DEFAULT 'moderator',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Base account
-- ---------------------------------------------------------------------------
CREATE TABLE app_user (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email          CITEXT      NOT NULL UNIQUE,   -- case-insensitive (citext extension)
    password_hash  TEXT        NOT NULL,
    name           TEXT        NOT NULL,
    phone          TEXT        NOT NULL,           -- captured at signup; default mobile-money number for subscription prompts
    is_student     BOOLEAN     NOT NULL DEFAULT FALSE,
    is_tutor       BOOLEAN     NOT NULL DEFAULT FALSE,
    is_banned      BOOLEAN     NOT NULL DEFAULT FALSE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Academic hierarchy: University > School > Program > Course
-- ---------------------------------------------------------------------------
CREATE TABLE university (
    id    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name  TEXT NOT NULL UNIQUE
);

CREATE TABLE school (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    university_id  BIGINT NOT NULL REFERENCES university(id) ON DELETE CASCADE,
    name           TEXT   NOT NULL,
    UNIQUE (university_id, name)
);

CREATE TABLE program (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    school_id  BIGINT NOT NULL REFERENCES school(id) ON DELETE CASCADE,
    name       TEXT   NOT NULL,
    UNIQUE (school_id, name)
);

CREATE TABLE course (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    program_id  BIGINT NOT NULL REFERENCES program(id) ON DELETE CASCADE,
    code        TEXT   NOT NULL,
    title       TEXT   NOT NULL,
    UNIQUE (program_id, code)
);

-- Curated public meetup locations per campus (v2 6.8) — replaces free-text location
CREATE TABLE meetup_location (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    university_id  BIGINT NOT NULL REFERENCES university(id) ON DELETE CASCADE,
    name           TEXT    NOT NULL,           -- e.g. Main Library, Student Union
    is_active      BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (university_id, name)
);

-- Per-institution list of accepted verification document types (v2 6.7)
CREATE TABLE accepted_credential_type (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    university_id  BIGINT   NOT NULL REFERENCES university(id) ON DELETE CASCADE,
    doc_type       doc_type NOT NULL,
    UNIQUE (university_id, doc_type)
);

-- ---------------------------------------------------------------------------
-- Profiles (1:1 with app_user; a user may have both)
-- ---------------------------------------------------------------------------
CREATE TABLE student_profile (
    user_id        BIGINT PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
    university_id  BIGINT REFERENCES university(id) ON DELETE SET NULL,
    school_id      BIGINT REFERENCES school(id)     ON DELETE SET NULL,
    program_id     BIGINT REFERENCES program(id)    ON DELETE SET NULL,
    bio            TEXT
);

CREATE TABLE tutor_profile (
    user_id              BIGINT PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
    university_id        BIGINT REFERENCES university(id) ON DELETE SET NULL,
    verification_state   verification_status NOT NULL DEFAULT 'unverified',
    default_rate         NUMERIC(10,2) CHECK (default_rate >= 0),
    default_hours        INTEGER       CHECK (default_hours > 0),
    bio                  TEXT,
    trial_start_date     DATE,               -- v2 6.3: set at first confirmed booking, not signup
    trial_end_date       DATE,
    subscription_state   subscription_status NOT NULL DEFAULT 'trial',
    strike_count         SMALLINT NOT NULL DEFAULT 0 CHECK (strike_count >= 0),
    no_show_count        SMALLINT NOT NULL DEFAULT 0 CHECK (no_show_count >= 0)  -- v2 6.6
);

-- Many-to-many: a tutor teaches many courses
CREATE TABLE tutor_specialization (
    tutor_id   BIGINT NOT NULL REFERENCES tutor_profile(user_id) ON DELETE CASCADE,
    course_id  BIGINT NOT NULL REFERENCES course(id)             ON DELETE CASCADE,
    PRIMARY KEY (tutor_id, course_id)
);

-- ---------------------------------------------------------------------------
-- Subscription (tutor-side, subscription-only; no commission field by design)
-- ---------------------------------------------------------------------------
CREATE TABLE subscription (
    tutor_id            BIGINT PRIMARY KEY REFERENCES tutor_profile(user_id) ON DELETE CASCADE,
    plan                TEXT NOT NULL DEFAULT 'standard',
    status              subscription_status NOT NULL DEFAULT 'trial',
    renewal_date        DATE,
    payment_method_ref  TEXT
);

-- ---------------------------------------------------------------------------
-- Verification documents (files in object storage; only a ref stored here)
-- ---------------------------------------------------------------------------
CREATE TABLE verification_document (
    id                    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tutor_id              BIGINT NOT NULL REFERENCES tutor_profile(user_id) ON DELETE CASCADE,
    type                  doc_type   NOT NULL,
    file_ref              TEXT       NOT NULL,
    status                doc_status NOT NULL DEFAULT 'pending',
    reviewed_by_staff_id  BIGINT REFERENCES staff_user(id) ON DELETE SET NULL,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Booking / Session — backbone entity; state machine enforced in the API
-- ---------------------------------------------------------------------------
CREATE TABLE booking_session (
    id                       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    student_id               BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    tutor_id                 BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    course_id                BIGINT NOT NULL REFERENCES course(id)   ON DELETE RESTRICT,
    meetup_location_id       BIGINT REFERENCES meetup_location(id)   ON DELETE SET NULL,  -- v2 6.8 (curated)
    location_note            TEXT,                                    -- optional free-text detail
    agreed_rate              NUMERIC(10,2) CHECK (agreed_rate >= 0),
    agreed_period            TEXT,
    status                   session_status  NOT NULL DEFAULT 'requested',
    request_expires_at       TIMESTAMPTZ,                             -- FR-4.2 auto-decline timeout
    student_timer_start      TIMESTAMPTZ,
    student_timer_end        TIMESTAMPTZ,
    tutor_timer_start        TIMESTAMPTZ,
    tutor_timer_end          TIMESTAMPTZ,
    timer_agreement          timer_agreement NOT NULL DEFAULT 'pending',
    contract_ack             BOOLEAN NOT NULL DEFAULT FALSE,          -- both accepted in-app terms
    payment_ack_student      BOOLEAN NOT NULL DEFAULT FALSE,          -- v2 6.2
    payment_ack_tutor        BOOLEAN NOT NULL DEFAULT FALSE,          -- v2 6.2
    dispute_resolution_value INTEGER,                                 -- v2 6.4: locked lower duration (minutes)
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT student_is_not_tutor CHECK (student_id <> tutor_id)
);

-- ---------------------------------------------------------------------------
-- Session share (optional safety feature — v2 6.8)
-- ---------------------------------------------------------------------------
CREATE TABLE session_share (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    session_id   BIGINT NOT NULL REFERENCES booking_session(id) ON DELETE CASCADE,
    shared_by_id BIGINT NOT NULL REFERENCES app_user(id)        ON DELETE CASCADE,
    contact_ref  TEXT   NOT NULL,        -- phone/email of the outside contact
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Messaging (tied to a session for the MVP)
-- ---------------------------------------------------------------------------
CREATE TABLE message (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    session_id  BIGINT NOT NULL REFERENCES booking_session(id) ON DELETE CASCADE,
    sender_id   BIGINT NOT NULL REFERENCES app_user(id)        ON DELETE CASCADE,
    body        TEXT   NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Reviews (two-directional from MVP in v2 — 6.5)
-- ---------------------------------------------------------------------------
CREATE TABLE review (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    session_id  BIGINT NOT NULL REFERENCES booking_session(id) ON DELETE CASCADE,
    author_id   BIGINT NOT NULL REFERENCES app_user(id)        ON DELETE CASCADE,
    target_id   BIGINT NOT NULL REFERENCES app_user(id)        ON DELETE CASCADE,
    rating      SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment     TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (session_id, author_id)   -- one review per author per session
);

-- ---------------------------------------------------------------------------
-- Reports & strikes (weighted three-strike -> ban, enforced in the API — v2 6.6)
-- ---------------------------------------------------------------------------
CREATE TABLE report (
    id                    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    reporter_id           BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    target_id             BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    session_id            BIGINT REFERENCES booking_session(id)   ON DELETE SET NULL,
    report_type           report_type   NOT NULL DEFAULT 'misconduct',  -- v2 6.6
    reason                TEXT NOT NULL,
    status                report_status NOT NULL DEFAULT 'open',
    reviewed_by_staff_id  BIGINT REFERENCES staff_user(id) ON DELETE SET NULL,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE strike_record (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id    BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    report_id  BIGINT REFERENCES report(id) ON DELETE SET NULL,
    weight     NUMERIC(3,2) NOT NULL DEFAULT 1.0 CHECK (weight >= 0),  -- v2 6.6
    issued_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Indexes for the common access paths
-- ---------------------------------------------------------------------------
CREATE INDEX idx_school_university      ON school(university_id);
CREATE INDEX idx_program_school         ON program(school_id);
CREATE INDEX idx_course_program         ON course(program_id);
CREATE INDEX idx_meetuploc_university   ON meetup_location(university_id);
CREATE INDEX idx_tutorspec_course       ON tutor_specialization(course_id);   -- search: tutors by course
CREATE INDEX idx_tutor_rate             ON tutor_profile(default_rate);        -- filter: by rate
CREATE INDEX idx_session_tutor_status   ON booking_session(tutor_id, status);  -- "tutor occupied" lookup
CREATE INDEX idx_session_student        ON booking_session(student_id);
CREATE INDEX idx_message_session        ON message(session_id);
CREATE INDEX idx_review_target          ON review(target_id);                  -- aggregate rating
CREATE INDEX idx_report_target          ON report(target_id);
CREATE INDEX idx_strike_user            ON strike_record(user_id);

COMMIT;
