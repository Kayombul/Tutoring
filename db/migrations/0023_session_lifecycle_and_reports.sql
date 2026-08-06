-- PeerTute — Session lifecycle + report detail (URGENT_BUGS items 8, 9, 10)
-- PostgreSQL 14+ · depends on 0001_init.sql
--
-- Items 8/9/10 are one change, not three: start handshake -> stop/pause alerting ->
-- 30-minute auto-end -> rate/report. The schema additions they need are small, because
-- the dual-timer columns from 0001 already carry most of the state.
--
--   * booking_session.auto_ended_at — set when the sweep ends a session because the other
--     party never confirmed a stop. Needed as its own column rather than inferred: the
--     resulting row is otherwise indistinguishable from a normal mutual stop, and both the
--     notification wording and the admin view need to tell them apart. Nullable, so its
--     presence *is* the flag.
--
--   * report.violation_category — the tappable violation the reporter picked. TEXT, not a
--     new enum and not more values on report_type, following the same reasoning recorded
--     in 0020_notifications.sql: this project treats enum churn as friction, and a
--     moderation vocabulary is expected to keep changing. report_type is untouched and
--     still drives strike weighting; this is the finer-grained label shown to staff.
--
--   * report.session_snapshot — what the session looked like when the report was filed.
--     Deliberately denormalised. A report is an evidentiary record, and the live row can
--     move underneath it: a meetup location can be renamed, a rate renegotiated, a display
--     name changed, an account deleted. Staff reviewing a report weeks later need what was
--     true at the time, not what is true now. JSONB rather than columns because the shape
--     is a frozen document, never queried field-by-field.

BEGIN;

ALTER TABLE booking_session
    ADD COLUMN auto_ended_at TIMESTAMPTZ NULL;

COMMENT ON COLUMN booking_session.auto_ended_at IS
    'Set when the maintenance sweep ended this session because one party stopped the timer and the other never confirmed within SESSION_STOP_CONFIRM_MINUTES.';

ALTER TABLE report
    ADD COLUMN violation_category TEXT NULL,
    ADD COLUMN session_snapshot   JSONB NULL;

COMMENT ON COLUMN report.violation_category IS
    'Reporter-selected violation label. Free TEXT by design (see 0020_notifications.sql); the known set is validated in the application layer.';
COMMENT ON COLUMN report.session_snapshot IS
    'Frozen copy of the session and both parties as at report time — course, meetup location, agreed rate, and each party name/email. Evidentiary: the live rows can change or be deleted.';

-- Drives the sweep that finds sessions where exactly one party has stopped. Partial, so it
-- stays small: the vast majority of sessions are not sitting in this state.
CREATE INDEX idx_session_awaiting_stop_confirm
    ON booking_session (status)
    WHERE status = 'in_progress'
      AND (student_timer_end IS NULL) <> (tutor_timer_end IS NULL);

COMMIT;
