-- PeerTute — Subscription tiers, Student+ and Tutor Pro (URGENT_BUGS item 14)
-- PostgreSQL 14+ · depends on 0001_init.sql and 0004_payments.sql
--
-- Design: documentation/specs/2026-08-15-subscription-tiers-design.md
--
-- Why this is a re-key rather than a new column: `subscription` was keyed on tutor_id with
-- a foreign key to tutor_profile, so a student could not hold a subscription row at all.
-- That is a schema identity problem, not a missing feature. The same applied to
-- payment_transaction, which meant a student payment could not even be recorded. Both move
-- from tutor identity to user identity here.
--
-- The FK widening (tutor_profile -> app_user) is safe in ONE DIRECTION ONLY. Every existing
-- row satisfies the wider constraint because every tutor_profile row is an app_user row.
-- Once students hold rows it can never be narrowed back.
--
-- Role/tier consistency — a student on tutor_pro, or a tutor on student_plus — is NOT
-- enforced here. A CHECK constraint cannot see the user's role without a subquery, so the
-- rule lives in EntitlementsService and is covered by e2e tests. Do not assume the database
-- is protecting you.

BEGIN;

CREATE TYPE plan_tier AS ENUM ('free', 'student_plus', 'tutor_standard', 'tutor_pro');

-- 'free' is a real enum value rather than an absent row, so the admin console and analytics
-- can talk about the free cohort without special-casing NULL. Users with no subscription row
-- still resolve to 'free' in application code.

-- ---------------------------------------------------------------------------
-- subscription: re-key from tutor identity to user identity
-- ---------------------------------------------------------------------------

ALTER TABLE subscription RENAME COLUMN tutor_id TO user_id;

ALTER TABLE subscription DROP CONSTRAINT subscription_tutor_id_fkey;
ALTER TABLE subscription
    ADD CONSTRAINT subscription_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES app_user (id) ON DELETE CASCADE;

-- The primary key travels with the rename, so identity stays one row per subscriber.

-- ---------------------------------------------------------------------------
-- plan: inert TEXT column becomes a real enum — and this is the grandfathering step
-- ---------------------------------------------------------------------------
--
-- Every existing subscription row belongs to a tutor on the old single plan, so all of them
-- become tutor_standard at their existing price. Nobody is upgraded, no amount changes,
-- nobody loses access (owner decision, 2026-08-15).
--
-- The CASE deliberately has no ELSE. Any value other than 'standard' yields NULL, which
-- violates the column's NOT NULL and aborts the migration. That is intentional: an
-- unexpected plan value means an assumption is wrong, and failing loudly here is far better
-- than silently coercing a paying user onto a tier nobody chose for them.

ALTER TABLE subscription ALTER COLUMN plan DROP DEFAULT;

ALTER TABLE subscription
    ALTER COLUMN plan TYPE plan_tier
    USING (CASE plan WHEN 'standard' THEN 'tutor_standard'::plan_tier END);

ALTER TABLE subscription ALTER COLUMN plan SET DEFAULT 'tutor_standard'::plan_tier;

-- ---------------------------------------------------------------------------
-- payment_transaction: same re-key, so student payments can be recorded at all
-- ---------------------------------------------------------------------------

ALTER TABLE payment_transaction RENAME COLUMN tutor_id TO user_id;

ALTER TABLE payment_transaction DROP CONSTRAINT payment_transaction_tutor_id_fkey;
ALTER TABLE payment_transaction
    ADD CONSTRAINT payment_transaction_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES app_user (id) ON DELETE CASCADE;

ALTER INDEX idx_paytxn_tutor RENAME TO idx_paytxn_user;

COMMIT;
