-- Opt-in crash reports from Blockloom (src/crash-reports.ts). Kept 90 days.
CREATE TABLE crash_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  app TEXT NOT NULL,
  version TEXT NOT NULL,
  os TEXT NOT NULL,
  arch TEXT NOT NULL,
  kind TEXT NOT NULL,
  -- The same crash from many machines groups under one signature.
  signature TEXT NOT NULL,
  message TEXT NOT NULL,
  location TEXT NOT NULL,
  thread TEXT NOT NULL,
  backtrace TEXT NOT NULL,
  log TEXT NOT NULL,
  crashed_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX crash_reports_signature ON crash_reports (signature, created_at);
CREATE INDEX crash_reports_created ON crash_reports (created_at);
