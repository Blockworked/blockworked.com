-- Keep the receipt after draft deletion so a delayed retry cannot recreate it.
CREATE TABLE create_requests (
  owner_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  body_hash TEXT NOT NULL,
  draft_id TEXT NOT NULL,
  PRIMARY KEY (owner_id, request_id)
) WITHOUT ROWID;
