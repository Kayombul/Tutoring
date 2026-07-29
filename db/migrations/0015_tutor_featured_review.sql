-- PeerTute — Tutor-curated testimonial (Find-tab "Success stories")
-- PostgreSQL 14+ · depends on 0001_init.sql, 0013_group_tutoring_sessions.sql (widened review)
--
-- A tutor picks at most one of their own received reviews to feature as their
-- testimonial (documentation/specs/2026-07-28-tutor-curated-testimonials-design.md).
-- ON DELETE SET NULL: if the review is ever deleted, the featured slot just clears.

BEGIN;

ALTER TABLE tutor_profile
    ADD COLUMN featured_review_id BIGINT NULL
        REFERENCES review(id) ON DELETE SET NULL;

COMMIT;
