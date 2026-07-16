-- PeerTute — Mobile money payments for the tutor subscription
-- PostgreSQL 14+ · depends on 0001_init.sql
-- Single flat monthly tier, collected via mobile money (MTN / Airtel / Zamtel),
-- typically through an aggregator. See PeerTute_Monetization.md.

BEGIN;

-- Mobile money network the tutor pays from.
CREATE TYPE momo_provider AS ENUM ('mtn', 'airtel', 'zamtel', 'other');

-- Async collection lifecycle: request is 'pending' until the webhook confirms.
CREATE TYPE payment_status AS ENUM ('pending', 'successful', 'failed', 'cancelled');

-- What a payment was for (subscription-only today; extensible).
CREATE TYPE payment_purpose AS ENUM ('subscription_trial_start', 'subscription_renewal', 'subscription_reactivation', 'other');

-- Extend the existing subscription with mobile-money billing fields.
ALTER TABLE subscription
    ADD COLUMN provider          momo_provider,
    ADD COLUMN payer_number_ref  TEXT,                              -- tutor's chosen number (masked/tokenised, not raw secret)
    ADD COLUMN amount            NUMERIC(10,2) CHECK (amount >= 0),
    ADD COLUMN currency          CHAR(3) NOT NULL DEFAULT 'ZMW',
    ADD COLUMN billing_cycle     TEXT    NOT NULL DEFAULT 'monthly',
    ADD COLUMN grace_until       DATE,                              -- end of grace window if a renewal is unpaid
    ADD COLUMN auto_renew        BOOLEAN NOT NULL DEFAULT TRUE;     -- send a collection request each cycle

-- Append-only ledger of every mobile-money collection attempt.
CREATE TABLE payment_transaction (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tutor_id          BIGINT NOT NULL REFERENCES tutor_profile(user_id) ON DELETE CASCADE,
    provider          momo_provider   NOT NULL,
    payer_number_ref  TEXT            NOT NULL,
    amount            NUMERIC(10,2)   NOT NULL CHECK (amount >= 0),
    currency          CHAR(3)         NOT NULL DEFAULT 'ZMW',
    status            payment_status  NOT NULL DEFAULT 'pending',
    purpose           payment_purpose NOT NULL DEFAULT 'subscription_renewal',
    external_ref      TEXT,             -- aggregator/telco transaction id (for reconciliation)
    failure_reason    TEXT,
    requested_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at      TIMESTAMPTZ       -- set when the webhook confirms success/failure
);

CREATE INDEX idx_paytxn_tutor        ON payment_transaction(tutor_id);
CREATE INDEX idx_paytxn_status       ON payment_transaction(status);
CREATE INDEX idx_paytxn_external_ref ON payment_transaction(external_ref);
CREATE INDEX idx_paytxn_requested    ON payment_transaction(requested_at);

COMMIT;
