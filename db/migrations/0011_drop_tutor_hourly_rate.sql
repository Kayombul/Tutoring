-- PeerTute — Drop tutor_profile.hourly_rate
-- PostgreSQL 14+ · depends on 0010_tutor_pricing.sql
--
-- Redesign: tutors never enter an hourly rate directly. An hourly figure is only ever
-- derived for display (session price ÷ typical session length), computed client-side.
-- default_rate/default_hours (relabeled "in-person session price"/"typical session
-- length" in the UI, DB/API names unchanged) and online_rate remain the only tutor-
-- entered pricing fields.

BEGIN;

ALTER TABLE tutor_profile DROP COLUMN hourly_rate;

COMMIT;
