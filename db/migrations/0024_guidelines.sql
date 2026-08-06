-- PeerTute — Community guidelines gates (URGENT_BUGS item 12)
-- PostgreSQL 14+ · depends on 0001_init.sql
--
-- Records that a user agreed to a specific version of a specific document, and when.
--
-- The document text itself is NOT stored here. It lives in
-- api/src/guidelines/guidelines.content.ts under version control, so a given `version`
-- string always means exactly one text. A table anyone with database access can edit is a
-- poor home for terms someone is later held to; a git object is a good one.
--
-- The primary key is (user_id, audience, version), not (user_id, audience). Acceptances
-- accumulate rather than overwrite: when the guidelines change, the new agreement is a new
-- row and the old one stays. "Has this user accepted the current version" is an existence
-- check; "what did they agree to in March" is answerable, which it would not be if each
-- acceptance clobbered the last. This is the whole reason to keep the record at all.
--
-- `audience` is TEXT rather than an enum, matching 0020_notifications.sql and 0023 — the
-- known values are validated in the application layer.

BEGIN;

CREATE TABLE guidelines_acceptance (
    user_id     BIGINT      NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    audience    TEXT        NOT NULL,
    version     TEXT        NOT NULL,
    accepted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, audience, version)
);

COMMENT ON TABLE guidelines_acceptance IS
    'One row per (user, document, version) the user has agreed to. Append-only in practice: a new version is a new row, so prior agreements remain auditable.';
COMMENT ON COLUMN guidelines_acceptance.audience IS
    'Which document: student or tutor. Validated in the application layer (see guidelines.content.ts).';
COMMENT ON COLUMN guidelines_acceptance.version IS
    'The document version agreed to. Resolves to exact text via api/src/guidelines/guidelines.content.ts in version control.';

-- The gate asks "what does this user still owe me?" on effectively every request, so that
-- lookup must be cheap. The PK's leading user_id column already serves it; this index
-- exists for the reverse question staff will ask — "who has accepted the new version?"
CREATE INDEX idx_guidelines_acceptance_audience_version
    ON guidelines_acceptance (audience, version);

COMMIT;
