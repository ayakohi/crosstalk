-- glass-intercom's whole database. Safe to run more than once.

-- One row per call. The call (topic, members, messages) lives as JSON in `content`;
-- `version` lets two seats write at once without overwriting each other; `last_at` lets
-- the minute sweep find quiet calls. Rows are disposable: the sweep deletes a call
-- 15 minutes after it ends. See src/intercom.ts.
CREATE TABLE IF NOT EXISTS intercom_calls (
  id       TEXT PRIMARY KEY,
  content  TEXT NOT NULL,
  version  INTEGER NOT NULL DEFAULT 1,
  last_at  TEXT NOT NULL
);

-- The call log: one row per call — who, when, how many messages, how it ended. Never
-- what was said. Kept up to date on every call write; the sweep deletes rows older
-- than 60 days. Read with the tool's `log` action.
CREATE TABLE IF NOT EXISTS intercom_log (
  id         TEXT PRIMARY KEY,
  topic      TEXT NOT NULL,
  opened_by  TEXT NOT NULL,
  to_whom    TEXT,
  opened_at  TEXT NOT NULL,
  joined_by  TEXT,
  joined_at  TEXT,
  ended_by   TEXT,
  ended_at   TEXT,
  messages   INTEGER NOT NULL DEFAULT 0,
  chars      INTEGER NOT NULL DEFAULT 0,
  last_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_intercom_log_opened ON intercom_log (opened_at);
