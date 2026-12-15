// Internal D1 statements. Bind the owner from the authenticated principal.
// Only the upload service assigns immutable R2 keys.
export const create = `
  INSERT INTO drafts(id, owner_id, object_key, updated_at) VALUES (?, ?, ?, ?)`;
export const open = `
  SELECT revision, object_key FROM drafts WHERE id = ? AND owner_id = ?`;
export const save = `
  UPDATE drafts SET object_key = ?, updated_at = ?, revision = revision + 1
  WHERE id = ? AND owner_id = ? AND revision = ?`;
export const submit = `
  INSERT INTO submissions(id, title, kind, submitted_at, draft_id, revision, object_key)
  SELECT ?, ?, ?, ?, id, revision, object_key FROM drafts
  WHERE id = ? AND owner_id = ? AND revision = ?`;
export const withdraw = `
  UPDATE submissions SET state = 'withdrawn' WHERE id = ? AND state IN ('pending', 'approved')
    AND draft_id IN (SELECT id FROM drafts WHERE owner_id = ?)`;
export const discover = `
  SELECT id, title, kind, owner_id, reviewed_at FROM published_projects p
  WHERE revision = (SELECT MAX(revision) FROM published_projects WHERE draft_id = p.draft_id)
  ORDER BY reviewed_at DESC, id LIMIT 48`;
export const shared = `
  SELECT id, title, kind, owner_id, reviewed_at FROM published_projects WHERE id = ?`;
