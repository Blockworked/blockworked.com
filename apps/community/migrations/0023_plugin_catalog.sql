-- Allow plugin submissions alongside macros and models.
-- SQLite cannot alter a CHECK constraint, so rebuild the table and keep its rows.
CREATE TABLE catalog_submissions_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('macro', 'model', 'plugin')),
  slug TEXT NOT NULL,
  version TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  byte_length INTEGER NOT NULL CHECK (byte_length > 0),
  metadata TEXT NOT NULL CHECK (json_valid(metadata)),
  submitted_by TEXT NOT NULL REFERENCES users(id),
  submitted_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_at INTEGER,
  reviewed_by TEXT REFERENCES users(id),
  reason TEXT NOT NULL DEFAULT ''
);

INSERT INTO catalog_submissions_new
  (id, kind, slug, version, sha256, byte_length, metadata, submitted_by, submitted_at, status, reviewed_at, reviewed_by, reason)
  SELECT id, kind, slug, version, sha256, byte_length, metadata, submitted_by, submitted_at, status, reviewed_at, reviewed_by, reason
  FROM catalog_submissions;

DROP TABLE catalog_submissions;
ALTER TABLE catalog_submissions_new RENAME TO catalog_submissions;

CREATE UNIQUE INDEX catalog_submissions_open_version
  ON catalog_submissions (kind, slug, version, submitted_by) WHERE status = 'pending';
CREATE INDEX catalog_submissions_owner ON catalog_submissions (submitted_by, submitted_at DESC);
CREATE INDEX catalog_submissions_queue ON catalog_submissions (status, submitted_at);

-- A failed release insert rolls back the decision with it.
CREATE TRIGGER publish_reviewed_catalog_release AFTER UPDATE OF status ON catalog_submissions
WHEN OLD.status = 'pending' AND NEW.status = 'approved'
BEGIN
  INSERT INTO catalog_artifacts (kind, slug, publisher_id)
    VALUES (NEW.kind, NEW.slug, NEW.submitted_by)
    ON CONFLICT(kind, slug) DO NOTHING;
  INSERT INTO catalog_releases (kind, slug, version, sha256, byte_length, metadata, published_at)
    VALUES (NEW.kind, NEW.slug, NEW.version, NEW.sha256, NEW.byte_length, NEW.metadata, NEW.reviewed_at);
END;
