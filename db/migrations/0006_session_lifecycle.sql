-- PeerTute — Session lifecycle: terminal states + timing columns
-- PostgreSQL 14+ · depends on 0001_init.sql
--
-- The state-machine diagram has terminal states the coarse session_status enum lacked.
-- We add 'closed' (fully done — both payment acks) and 'staff_flagged' (needs staff
-- attention — e.g. missing payment ack). 'stalled' (timer dispute) already exists.
-- Timing columns drive the trial clock (FR-7.1) and the timeout sweeps (FR-4.2/4.5/4.6).
--
-- Note: ADD VALUE runs fine inside this transaction on PG12+; the new values are only
-- USED at runtime (later transactions), never within this migration.

BEGIN;

ALTER TYPE session_status ADD VALUE IF NOT EXISTS 'closed';
ALTER TYPE session_status ADD VALUE IF NOT EXISTS 'staff_flagged';

ALTER TABLE booking_session
    ADD COLUMN confirmed_at         TIMESTAMPTZ,   -- tutor accepted (also the trial-clock trigger, FR-7.1)
    ADD COLUMN completed_at         TIMESTAMPTZ,   -- duration locked; drives the payment-ack window
    ADD COLUMN payment_ack_deadline TIMESTAMPTZ,   -- both parties must ack before this (FR-4.6)
    ADD COLUMN staff_flag_reason    TEXT;          -- 'timer_stall' | 'missing_payment_ack' when flagged

COMMIT;
