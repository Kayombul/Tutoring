-- PeerTute — Password reset tokens (URGENT_BUGS item 3)
-- PostgreSQL 14+ · depends on 0001_init.sql
--
-- Until now there was no way to recover an account: a forgotten password was permanent.
-- This table backs a request -> emailed link -> set-new-password flow.
--
-- Shape follows user_refresh_token deliberately, since it is the same kind of object (a
-- bearer credential with an expiry and a revocation point) and the existing code already
-- knows how to reason about that shape.
--
-- Only the SHA-256 hash of the token is stored. The plaintext exists in exactly two
-- places, both transient: the email that was sent, and the link in the user's hands. A
-- database leak therefore does not hand the attacker a set of working reset links. SHA-256
-- rather than argon2 (which guards the password column) is right here because the token is
-- 32 bytes of CSPRNG output, not a human-chosen secret — there is no dictionary to slow
-- down, and reset verification happens on a request path that should stay fast.
--
-- used_at makes a token single-use. It is kept rather than deleted so that a second click
-- on an already-used link can be told apart from a link that never existed, and so a
-- disputed reset has a record.

BEGIN;

CREATE TABLE password_reset_token (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id    BIGINT NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at    TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Recorded at request time for abuse investigation: repeated resets aimed at one
    -- account are the signal worth seeing, and it is unavailable after the fact.
    requested_ip TEXT NULL
);

CREATE INDEX idx_password_reset_user ON password_reset_token (user_id);

-- Supports the sweep of expired/used rows without scanning the table.
CREATE INDEX idx_password_reset_expires ON password_reset_token (expires_at);

COMMIT;
