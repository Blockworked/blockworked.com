CREATE TABLE catalog_artifacts (
  kind TEXT NOT NULL,
  slug TEXT NOT NULL,
  publisher_id TEXT NOT NULL REFERENCES users(id),
  listed INTEGER NOT NULL DEFAULT 1 CHECK (listed IN (0, 1)),
  PRIMARY KEY (kind, slug)
);

CREATE TABLE catalog_releases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  slug TEXT NOT NULL,
  version TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  byte_length INTEGER NOT NULL CHECK (byte_length > 0),
  metadata TEXT NOT NULL CHECK (json_valid(metadata)),
  published_at INTEGER NOT NULL,
  UNIQUE (kind, slug, version),
  FOREIGN KEY (kind, slug) REFERENCES catalog_artifacts(kind, slug)
);

CREATE INDEX catalog_releases_latest ON catalog_releases (kind, slug, id DESC);
