-- One public client, one fixed scope set and one token family per consent.
CREATE TABLE agent_grants (
  id TEXT PRIMARY KEY NOT NULL,
  draft_id TEXT NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  resource TEXT NOT NULL,
  challenge TEXT NOT NULL,
  code_hash TEXT UNIQUE,
  access_hash TEXT UNIQUE,
  refresh_hash TEXT UNIQUE,
  access_until INTEGER,
  expires_at INTEGER NOT NULL
);
CREATE INDEX draft_grants ON agent_grants(draft_id, expires_at);
CREATE INDEX expired_grants ON agent_grants(expires_at);

CREATE TABLE agent_candidates (
  id TEXT PRIMARY KEY NOT NULL,
  grant_id TEXT NOT NULL REFERENCES agent_grants(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  object_key TEXT NOT NULL,
  proposal TEXT NOT NULL CHECK(length(proposal) <= 2048),
  expires_at INTEGER NOT NULL
);
CREATE INDEX grant_candidates ON agent_candidates(grant_id, expires_at);
CREATE INDEX expired_candidates ON agent_candidates(expires_at);
