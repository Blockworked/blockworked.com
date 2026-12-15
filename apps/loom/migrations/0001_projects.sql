-- Dedicated Loom D1. Owner and reviewer IDs come from Community.
CREATE TABLE drafts (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  object_key TEXT NOT NULL UNIQUE,
  updated_at INTEGER NOT NULL
);
CREATE INDEX owner_drafts ON drafts(owner_id, updated_at DESC);

-- A submission pins the exact private R2 object submitted for review.
CREATE TABLE submissions (
  id TEXT PRIMARY KEY NOT NULL,
  draft_id TEXT NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  object_key TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 100),
  kind TEXT NOT NULL CHECK (kind IN ('game', 'app')),
  submitted_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'approved', 'rejected', 'withdrawn')),
  reviewed_at INTEGER,
  reviewer_id TEXT,
  UNIQUE (draft_id, revision),
  CHECK (state <> 'approved' OR (reviewer_id IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE INDEX submission_queue ON submissions(state, submitted_at);
CREATE TRIGGER fixed_snapshot BEFORE UPDATE OF id, draft_id, revision, object_key, title, kind ON submissions
BEGIN
  SELECT RAISE(ABORT, 'Submit a new revision');
END;

-- Public reads can never fall through to the current working copy.
CREATE VIEW published_projects AS
  SELECT s.id, s.draft_id, s.revision, s.title, s.kind, s.reviewed_at, d.owner_id
  FROM submissions s JOIN drafts d ON d.id = s.draft_id
  WHERE s.state = 'approved';
