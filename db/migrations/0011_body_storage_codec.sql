-- Only on the verified replacement database; legacy documents remain identity.
ALTER TABLE judgment_body_documents
  ADD COLUMN storage_codec TEXT NOT NULL DEFAULT 'identity'
  CHECK(storage_codec IN ('identity','gzip'));
