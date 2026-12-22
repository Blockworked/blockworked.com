-- Run offline on a restored Community database after migration 0024.
DELETE FROM service_sessions;
DELETE FROM sessions;
DELETE FROM app_codes;
DELETE FROM auth_flows;
DELETE FROM email_changes;
DELETE FROM ticket_sessions;
UPDATE tickets SET access_key = '', link_expires = 0;
-- Restoring an old database could make a spent code valid again.
DELETE FROM backup_codes;
UPDATE users SET auth_version = auth_version + 1;
