BEGIN;
-- One optional file attachment per message, across all three chat surfaces (1:1 session
-- chat, group session chat, tutoring-request interest chat) — e.g. a student's question
-- document, a tutor's solution/notes. attachment_key is a storage key (see StorageProvider),
-- never a client-supplied path.
ALTER TABLE message
    ADD COLUMN attachment_key  TEXT NULL,
    ADD COLUMN attachment_name TEXT NULL,
    ADD COLUMN attachment_mime TEXT NULL,
    ADD COLUMN attachment_size INT  NULL;

ALTER TABLE group_message
    ADD COLUMN attachment_key  TEXT NULL,
    ADD COLUMN attachment_name TEXT NULL,
    ADD COLUMN attachment_mime TEXT NULL,
    ADD COLUMN attachment_size INT  NULL;

ALTER TABLE request_message
    ADD COLUMN attachment_key  TEXT NULL,
    ADD COLUMN attachment_name TEXT NULL,
    ADD COLUMN attachment_mime TEXT NULL,
    ADD COLUMN attachment_size INT  NULL;
COMMIT;
