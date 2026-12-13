ALTER TABLE dream_submissions ADD COLUMN publication_consent_at TEXT;
ALTER TABLE dream_submissions ADD COLUMN publication_consent_version TEXT;
ALTER TABLE dream_submissions ADD COLUMN publication_consent_revoked_at TEXT;

-- A separate snapshot prevents an admin redaction from overwriting the original submission.
ALTER TABLE dream_submissions ADD COLUMN public_dream_text TEXT;

CREATE INDEX idx_dream_submissions_publication_consent
  ON dream_submissions (locale, publication_consent_revoked_at, status, created_at DESC);
