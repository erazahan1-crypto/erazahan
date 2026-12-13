ALTER TABLE dream_submissions
  ADD COLUMN locale TEXT NOT NULL DEFAULT 'hy'
  CHECK (locale IN ('hy', 'ru', 'en'));

CREATE INDEX idx_dream_submissions_locale_status_created
  ON dream_submissions (locale, status, created_at DESC);
