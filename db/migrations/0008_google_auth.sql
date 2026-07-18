-- PeerTute — Google Sign-In identity linking
-- PostgreSQL 14+ · depends on 0001_init.sql
--
-- A Google-only account has no password: password_hash becomes nullable (NULL = "no
-- password, must sign in via a linked identity provider"). user_identity is a separate
-- table (not columns bolted onto app_user) so multiple providers can link to one account
-- later without a further migration, and "how does this account authenticate" stays
-- explicit and queryable. phone stays NOT NULL — collected immediately after a Google
-- signup via a short follow-up step (see the API layer), not deferred.

BEGIN;

ALTER TABLE app_user ALTER COLUMN password_hash DROP NOT NULL;

CREATE TYPE identity_provider AS ENUM ('google');

CREATE TABLE user_identity (
    id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id          BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    provider         identity_provider NOT NULL,
    provider_subject TEXT NOT NULL,
    linked_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (provider, provider_subject),
    UNIQUE (user_id, provider)
);

CREATE INDEX idx_user_identity_user ON user_identity(user_id);

COMMIT;
