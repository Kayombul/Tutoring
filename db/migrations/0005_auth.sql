-- PeerTute — Auth infrastructure: rotating refresh tokens
-- PostgreSQL 14+ · depends on 0001_init.sql
--
-- The ER data model covers the domain but not auth plumbing. Access tokens are
-- stateless JWTs; to support real logout and revocation we store a HASH of each
-- issued refresh token. On refresh we rotate (revoke the old, issue a new); on
-- logout we revoke. Raw tokens are never stored — only sha256(token).

BEGIN;

CREATE TABLE user_refresh_token (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     BIGINT      NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    token_hash  TEXT        NOT NULL UNIQUE,          -- sha256 hex of the opaque refresh token
    expires_at  TIMESTAMPTZ NOT NULL,
    revoked_at  TIMESTAMPTZ,                          -- set on logout or rotation
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Look up a presented token by hash, and list a user's active sessions.
CREATE INDEX idx_refresh_user ON user_refresh_token(user_id);

COMMIT;
