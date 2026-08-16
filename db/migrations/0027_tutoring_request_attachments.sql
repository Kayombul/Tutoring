-- PeerTute — Attachments on a tutoring-request brief (URGENT_BUGS item 14, Student+)
-- PostgreSQL 14+ · depends on 0014_tutoring_requests.sql and 0019_message_attachments.sql
--
-- Why a child table rather than the inline attachment_* columns used by the three message
-- tables (0019): a message is one utterance and carries at most one file, but a request is a
-- brief. "Attach files so tutors can better understand the problem" is plural in the product
-- text and plural in practice — the assignment sheet AND last year's past paper AND a
-- screenshot of the error. Inline columns would cap that at one and force a second migration
-- the first time someone needed two.
--
-- Storage keys only. attachment_key is a server-generated StorageProvider key, never a
-- client-supplied path (same rule as 0019).

BEGIN;

CREATE TABLE tutoring_request_attachment (
    id                  BIGSERIAL   PRIMARY KEY,
    tutoring_request_id BIGINT      NOT NULL
                          REFERENCES tutoring_request (id) ON DELETE CASCADE,
    attachment_key      TEXT        NOT NULL,
    attachment_name     TEXT        NOT NULL,
    attachment_mime     TEXT        NOT NULL,
    attachment_size     INT         NOT NULL CHECK (attachment_size >= 0),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Every read is "the attachments for this request", so the FK is the only index needed.
CREATE INDEX idx_reqattach_request ON tutoring_request_attachment (tutoring_request_id);

COMMIT;
