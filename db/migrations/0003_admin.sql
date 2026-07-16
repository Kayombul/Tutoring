-- PeerTute — Admin console support: staff action audit log
-- PostgreSQL 14+ · depends on 0001_init.sql
-- Any platform where staff can ban users or change subscriptions needs an
-- accountability trail. This records every state-changing staff action.

BEGIN;

-- What kind of action a staff member took.
CREATE TYPE admin_action_type AS ENUM (
    'user_ban',
    'user_unban',
    'strike_issued',
    'strike_removed',
    'verification_approved',
    'verification_rejected',
    'subscription_extended',
    'subscription_comped',
    'subscription_cancelled',
    'report_resolved',
    'session_force_resolved',
    'other'
);

CREATE TABLE admin_action (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    staff_id     BIGINT NOT NULL REFERENCES staff_user(id) ON DELETE RESTRICT,   -- who acted (kept for audit)
    action       admin_action_type NOT NULL,
    target_user  BIGINT REFERENCES app_user(id)         ON DELETE SET NULL,      -- affected user (if any)
    target_session BIGINT REFERENCES booking_session(id) ON DELETE SET NULL,     -- affected session (if any)
    detail       JSONB,                                                          -- before/after or free context
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_admin_action_staff   ON admin_action(staff_id);
CREATE INDEX idx_admin_action_target  ON admin_action(target_user);
CREATE INDEX idx_admin_action_created ON admin_action(created_at);

COMMIT;
