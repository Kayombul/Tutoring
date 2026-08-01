BEGIN;
-- Soft-delete marker for self-service account deletion. Deletion anonymizes name/email/
-- phone/avatar and blocks login (password_hash cleared), but never cascades to delete
-- historical bookings/reviews/messages — those stay intact for the other party's history
-- and the marketplace's integrity.
ALTER TABLE app_user ADD COLUMN deleted_at TIMESTAMPTZ NULL;
COMMIT;
