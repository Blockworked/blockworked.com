-- Grants without a known account generation must be authorized again.
ALTER TABLE agent_grants ADD COLUMN auth_version INTEGER NOT NULL DEFAULT -1;
DELETE FROM agent_grants;
