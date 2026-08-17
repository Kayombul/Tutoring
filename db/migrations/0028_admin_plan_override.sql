-- PeerTute — Audit action for a staff plan override (URGENT_BUGS item 14, Task 7)
-- PostgreSQL 14+ · depends on 0003_admin.sql and 0026_subscription_tiers.sql
--
-- Staff can already comp, extend and cancel a subscription, and each of those has its own
-- admin_action_type. Moving someone between tiers is a distinct act with distinct blast
-- radius — it changes what a paying user is entitled to — so it gets its own value rather
-- than being folded into `other`, where it would be invisible in an audit filter.
--
-- ALTER TYPE ... ADD VALUE cannot run inside a transaction block in PostgreSQL, which is why
-- this migration has no BEGIN/COMMIT. It is a single statement, so there is nothing to make
-- atomic: it either adds the value or it does not.

ALTER TYPE admin_action_type ADD VALUE IF NOT EXISTS 'subscription_plan_changed';
