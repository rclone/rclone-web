CREATE TABLE IF NOT EXISTS status_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('operational', 'degraded')),
  http_status INTEGER,
  latency_ms INTEGER,
  checked_at TEXT NOT NULL,
  note TEXT
);

CREATE INDEX IF NOT EXISTS idx_status_checks_service_checked_at
  ON status_checks(service, checked_at DESC);

CREATE INDEX IF NOT EXISTS idx_status_checks_checked_at
  ON status_checks(checked_at DESC);
