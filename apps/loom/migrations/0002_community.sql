ALTER TABLE drafts ADD COLUMN title TEXT NOT NULL DEFAULT 'Untitled';
ALTER TABLE drafts ADD COLUMN kind TEXT NOT NULL DEFAULT 'game' CHECK (kind IN ('game','app'));
ALTER TABLE drafts ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE drafts ADD COLUMN cover TEXT NOT NULL DEFAULT '{}';

ALTER TABLE submissions ADD COLUMN author TEXT NOT NULL DEFAULT '';
ALTER TABLE submissions ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE submissions ADD COLUMN cover TEXT NOT NULL DEFAULT '{}';
CREATE TRIGGER fixed_listing BEFORE UPDATE OF author, description, cover, submitted_at ON submissions
BEGIN
  SELECT RAISE(ABORT, 'Submit a new revision');
END;
CREATE INDEX release_objects ON submissions(object_key);
CREATE INDEX release_history ON submissions(draft_id, revision DESC);

-- Register before writing R2 so interrupted writes can also be reclaimed.
CREATE TABLE objects (
  object_key TEXT PRIMARY KEY NOT NULL,
  sha256 TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX oldest_objects ON objects(created_at);
