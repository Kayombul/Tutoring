-- PeerTute — Ban notices (URGENT_BUGS item 13)
-- PostgreSQL 14+ · depends on 0001_init.sql and 0024_guidelines.sql
--
-- Item 13 originally asked for an emailed PDF of the violated guidelines. The project
-- owner replaced that with an email carrying the same content on 2026-08-06, so the
-- guidelines text is in the message body rather than an attachment. The record kept here
-- is unchanged by that decision.
--
-- Why this table exists at all: Resend's free tier retains message history for 30 days
-- (verified 2026-08-06, recorded in URGENT_BUGS "Cross-cutting dependencies"). A ban
-- notice is exactly the kind of message that gets disputed later — "I was never told
-- why" — and the provider dashboard will not have it. So PeerTute keeps its own copy of
-- what was sent, to whom, and when, and does not rely on the provider as the audit trail.
--
-- body_text stores the message as sent, not a template reference. Templates and guideline
-- text change; the point of this row is what that person actually received.

BEGIN;

CREATE TABLE ban_notice (
    id                 BIGSERIAL   PRIMARY KEY,
    user_id            BIGINT      NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    -- The address at the time of sending. Denormalised because the account's email can be
    -- changed afterwards, and "where did we actually send it" is the question being asked.
    to_email           TEXT        NOT NULL,
    subject            TEXT        NOT NULL,
    body_text          TEXT        NOT NULL,
    -- Which guideline documents and versions were cited, and which sections within them.
    cited_guidelines   JSONB       NOT NULL,
    -- False when the mailer could not deliver (unconfigured, provider error). The row is
    -- still written: that PeerTute *tried* and failed is itself worth knowing, and a
    -- missing row would be indistinguishable from a ban nobody was told about.
    delivered          BOOLEAN     NOT NULL DEFAULT FALSE,
    -- Provider message id when delivered, or the reason it was not.
    detail             TEXT,
    sent_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE ban_notice IS
    'Local, permanent record of ban notices sent. Exists because the email provider only retains message history for 30 days and a ban notice may be disputed long after that.';
COMMENT ON COLUMN ban_notice.body_text IS
    'The message as actually sent. Not a template reference — templates and guideline text change, and this row must remain what that person received.';
COMMENT ON COLUMN ban_notice.delivered IS
    'False means the send failed or no mailer was configured. The row is written either way.';

CREATE INDEX idx_ban_notice_user ON ban_notice (user_id, sent_at DESC);

COMMIT;
