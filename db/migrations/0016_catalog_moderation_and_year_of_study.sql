-- PeerTute — Autocomplete catalog moderation + year of study
-- PostgreSQL 14+ · depends on 0001_init.sql
--
-- Programs/courses become fuzzy-matched autocomplete fields instead of dropdowns
-- (documentation/specs/2026-07-28-input-experience-redesign-design.md). User-submitted
-- text either matches an existing approved row, joins an existing pending row (endorsing
-- it), or creates a new pending row. A pending row becomes approved (searchable by
-- everyone) once 2 distinct users have endorsed it, or a staff member approves it.
--
-- School is retired as a user-facing concept — program gets a direct university_id so
-- it no longer needs to route through school for anything user-facing. school_id stays
-- as a legacy nullable column, no longer written to going forward.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TYPE catalog_status AS ENUM ('approved', 'pending');

ALTER TABLE program
    ADD COLUMN university_id BIGINT REFERENCES university(id) ON DELETE CASCADE,
    ADD COLUMN status catalog_status NOT NULL DEFAULT 'approved',
    ADD COLUMN submitted_by_user_id BIGINT REFERENCES app_user(id) ON DELETE SET NULL,
    ADD COLUMN rejected_at TIMESTAMPTZ NULL,
    ALTER COLUMN school_id DROP NOT NULL;

UPDATE program p SET university_id = s.university_id FROM school s WHERE p.school_id = s.id;

ALTER TABLE program ALTER COLUMN university_id SET NOT NULL;

CREATE INDEX idx_program_university_status ON program(university_id, status);
CREATE INDEX idx_program_name_trgm ON program USING gin (name gin_trgm_ops);

ALTER TABLE course
    ADD COLUMN status catalog_status NOT NULL DEFAULT 'approved',
    ADD COLUMN submitted_by_user_id BIGINT REFERENCES app_user(id) ON DELETE SET NULL,
    ADD COLUMN rejected_at TIMESTAMPTZ NULL;

CREATE INDEX idx_course_program_status ON course(program_id, status);
CREATE INDEX idx_course_code_title_trgm ON course USING gin ((code || ' ' || title) gin_trgm_ops);

CREATE TABLE program_endorsement (
    program_id BIGINT NOT NULL REFERENCES program(id) ON DELETE CASCADE,
    user_id    BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (program_id, user_id)
);

CREATE TABLE course_endorsement (
    course_id  BIGINT NOT NULL REFERENCES course(id) ON DELETE CASCADE,
    user_id    BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (course_id, user_id)
);

ALTER TABLE tutor_profile
    ADD COLUMN year_of_study SMALLINT NULL CHECK (year_of_study BETWEEN 1 AND 5);

ALTER TABLE tutoring_request
    ADD COLUMN year_of_study SMALLINT NULL CHECK (year_of_study BETWEEN 1 AND 5);

COMMIT;
