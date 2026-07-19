-- PeerTute — Flexible tutor pricing: hourly and online rates
-- PostgreSQL 14+ · depends on 0001_init.sql
--
-- Two new independent, optional rate fields alongside the existing default_rate/
-- default_hours pair. A tutor can set any combination — setting one does not require
-- setting another, per the strategy doc's own pricing philosophy. No FK/enum changes;
-- these are plain nullable numeric columns, same shape as the existing default_rate.

BEGIN;

ALTER TABLE tutor_profile
    ADD COLUMN hourly_rate NUMERIC(10,2) CHECK (hourly_rate >= 0),
    ADD COLUMN online_rate NUMERIC(10,2) CHECK (online_rate >= 0);

COMMIT;
