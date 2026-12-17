-- A pending grant holds a one-minute code until the first exchange.
CREATE TABLE desktop_grants (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  auth_version INTEGER NOT NULL,
  client_id TEXT NOT NULL,
  resource TEXT NOT NULL,
  scope TEXT NOT NULL,
  label TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  challenge TEXT NOT NULL,
  code_hash TEXT UNIQUE,
  refresh_hash TEXT UNIQUE,
  access_hash TEXT UNIQUE,
  access_until INTEGER,
  created_at INTEGER NOT NULL,
  last_used INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX desktop_owner ON desktop_grants(owner_id, expires_at);
CREATE INDEX desktop_expiry ON desktop_grants(expires_at);

CREATE TABLE desktop_used_refresh (
  token_hash TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL REFERENCES desktop_grants(id) ON DELETE CASCADE
);
CREATE INDEX desktop_family ON desktop_used_refresh(grant_id);
