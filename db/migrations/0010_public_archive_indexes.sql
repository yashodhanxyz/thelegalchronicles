-- Match the archive's effective decision year, including its existing SCR fallback.
-- Partial indexes are restricted to published records and do not change source data.
CREATE INDEX IF NOT EXISTS judgments_public_archive_date_idx
  ON judgments (source_system, COALESCE(decision_year, source_citation_year),
                decision_date_iso DESC, id DESC)
  WHERE content_status = 'published';

CREATE INDEX IF NOT EXISTS judgments_public_citation_date_idx
  ON judgments (source_system, source_citation_year, decision_date_iso DESC, id DESC)
  WHERE content_status = 'published';
