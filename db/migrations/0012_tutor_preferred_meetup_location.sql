-- PeerTute — Tutor preferred meetup location (search location filter, FR-3.7)
-- PostgreSQL 14+ · depends on 0001_init.sql
--
-- Optional per-tutor pointer into the existing curated meetup_location list (already
-- used at booking time, not previously stored on the tutor). No cross-field
-- requirement against default_rate/online_rate — storage is unconditional; the
-- API/app decide when to display it (see design doc
-- documentation/specs/2026-07-20-search-location-mode-filters-design.md).

BEGIN;

ALTER TABLE tutor_profile
    ADD COLUMN preferred_meetup_location_id BIGINT NULL
        REFERENCES meetup_location(id) ON DELETE SET NULL;

CREATE INDEX idx_tutorprofile_preferred_location
    ON tutor_profile(preferred_meetup_location_id);

COMMIT;
