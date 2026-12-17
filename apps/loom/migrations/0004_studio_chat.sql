-- Existing grants belong to the loopback client. Bind both token exchanges to their client.
ALTER TABLE agent_grants ADD COLUMN client_id TEXT NOT NULL DEFAULT 'loom-local';
