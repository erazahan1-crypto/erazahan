CREATE TABLE IF NOT EXISTS dream_notification_operations (
  id TEXT PRIMARY KEY,
  dream_id TEXT NOT NULL,
  operation_kind TEXT NOT NULL CHECK (operation_kind IN ('initial', 'manual')),
  state TEXT NOT NULL CHECK (state IN ('leased', 'retryable', 'sent', 'unknown')),
  idempotency_key TEXT NOT NULL UNIQUE,
  recipient TEXT NOT NULL,
  recipient_name TEXT,
  locale TEXT NOT NULL CHECK (locale IN ('hy', 'ru', 'en')),
  lease_token TEXT,
  lease_expires_at TEXT,
  idempotency_expires_at TEXT NOT NULL,
  provider_id TEXT,
  sent_at TEXT,
  last_failure_kind TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dream_notification_operations_dream_created
  ON dream_notification_operations (dream_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_dream_notification_operations_active_dream
  ON dream_notification_operations (dream_id)
  WHERE state IN ('leased', 'retryable', 'unknown');
