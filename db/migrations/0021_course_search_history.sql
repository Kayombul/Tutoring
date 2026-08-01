-- PeerTute — Course search history (drives "Recommended tutors" relevance)
-- PostgreSQL 14+ · depends on 0001_init.sql
--
-- One row per (student, course), upserted (searched_at bumped) on every tutor search that
-- specifies a courseId — bounded growth, and ORDER BY searched_at DESC directly gives
-- "recently searched courses" with no separate cleanup job needed. Recording lives at the
-- controller level (api/src/tutors/tutors.controller.ts), not inside TutorsService.search()
-- itself, since dashboard.service.ts also calls search() internally to build recommendations
-- — recording those internal calls would create a feedback loop where recommendations
-- perpetuate themselves regardless of the student's actual search activity.

BEGIN;

CREATE TABLE course_search_history (
    student_id  BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    course_id   BIGINT NOT NULL REFERENCES course(id) ON DELETE CASCADE,
    searched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (student_id, course_id)
);

CREATE INDEX idx_coursesearchhistory_student_searched
    ON course_search_history(student_id, searched_at DESC);

COMMIT;
