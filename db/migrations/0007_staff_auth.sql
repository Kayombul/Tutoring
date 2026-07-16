-- PeerTute — Staff authentication for the internal admin app
-- PostgreSQL 14+ · depends on 0001_init.sql / 0003_admin.sql
--
-- staff_user modelled the domain (name + role) but not login. Staff authenticate
-- separately from app_user (different table, different JWT secret). Access tokens are
-- stateless; refresh tokens are stored hashed for real logout/revocation, mirroring
-- user_refresh_token (0005).

BEGIN;

ALTER TABLE staff_user
    ADD COLUMN email         CITEXT UNIQUE,   -- nullable: pre-existing rows predate login
    ADD COLUMN password_hash TEXT,
    ADD COLUMN is_active     BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE staff_refresh_token (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    staff_id    BIGINT      NOT NULL REFERENCES staff_user(id) ON DELETE CASCADE,
    token_hash  TEXT        NOT NULL UNIQUE,
    expires_at  TIMESTAMPTZ NOT NULL,
    revoked_at  TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_staff_refresh_staff ON staff_refresh_token(staff_id);

COMMIT;
