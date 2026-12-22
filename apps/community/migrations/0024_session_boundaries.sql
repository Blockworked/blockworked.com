-- Invalidate shared cookies and outstanding proofs at the host-only cutover.
DELETE FROM sessions;
DELETE FROM auth_flows;
DELETE FROM app_codes;
DELETE FROM email_changes;
UPDATE users SET auth_version = auth_version + 1;

ALTER TABLE sessions ADD COLUMN device_id TEXT;
ALTER TABLE sessions ADD COLUMN refresh_hash TEXT;
ALTER TABLE sessions ADD COLUMN refresh_until INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN last_used INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX sessions_device ON sessions(device_id);
CREATE UNIQUE INDEX sessions_refresh ON sessions(refresh_hash);

CREATE TABLE service_sessions (
  token_hash TEXT PRIMARY KEY,
  audience TEXT NOT NULL,
  parent TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX service_parent ON service_sessions(parent);
CREATE INDEX service_expiry ON service_sessions(expires_at);

UPDATE tickets SET access_key = '';
ALTER TABLE tickets ADD COLUMN link_expires INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tickets ADD COLUMN sender_verified INTEGER NOT NULL DEFAULT 0;
CREATE TABLE ticket_sessions (
  token_hash TEXT PRIMARY KEY,
  ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX ticket_session_ticket ON ticket_sessions(ticket_id);
CREATE INDEX ticket_session_expiry ON ticket_sessions(expires_at);
ALTER TABLE support_recovery_audit ADD COLUMN outcome TEXT NOT NULL DEFAULT 'recorded';

CREATE TRIGGER revoke_on_ban AFTER UPDATE OF banned ON users
WHEN NEW.banned = 1 AND OLD.banned = 0 AND NEW.deleted_at = 0
BEGIN
  UPDATE users SET auth_version = auth_version + 1 WHERE id = NEW.id;
  DELETE FROM sessions WHERE user_id = NEW.id;
  DELETE FROM app_codes WHERE user_id = NEW.id;
  DELETE FROM auth_flows WHERE user_id = NEW.id;
  DELETE FROM email_changes WHERE user_id = NEW.id;
END;

CREATE TRIGGER close_ticket_access AFTER UPDATE OF status ON tickets
WHEN NEW.status IN ('closed','spam')
BEGIN
  UPDATE tickets SET access_key = '', link_expires = 0 WHERE id = NEW.id;
  DELETE FROM ticket_sessions WHERE ticket_id = NEW.id;
END;
