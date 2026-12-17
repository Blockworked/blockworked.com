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

// Resolve both link types against public snapshots only.
export function approved(db, id, latest, fields) {
  return db
    .prepare(
      `SELECT ${fields} FROM submissions s
      WHERE ${latest ? "s.draft_id" : "s.id"}=? AND s.state='approved'
      ORDER BY s.revision DESC LIMIT 1`,
    )
    .bind(id)
    .first();
}

export async function replayCreate(db, owner, request, hash, fail) {
  const receipt = await db
    .prepare(
      `SELECT r.body_hash,d.id FROM create_requests r
      LEFT JOIN drafts d ON d.id=r.draft_id AND d.owner_id=r.owner_id
      WHERE r.owner_id=? AND r.request_id=?`,
    )
    .bind(owner, request)
    .first();
  if (!receipt) return null;
  if (!receipt.id || receipt.body_hash !== hash)
    fail(409, "Create request already used. Start a new request.");
  return { id: receipt.id, revision: 1 };
}

export async function insertDraft(db, meta, id, owner, request, hash) {
  const insert = db
    .prepare(
      `INSERT INTO drafts(title,kind,description,cover,object_key,updated_at,id,owner_id)
      SELECT ?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM drafts WHERE owner_id=?) < 50
      AND NOT EXISTS (SELECT 1 FROM create_requests WHERE owner_id=? AND request_id=?)`,
    )
    .bind(...meta, id, owner, owner, owner, request ?? null);
  if (!request) return insert.run();
  // D1 batches are transactional. Only the winning insert records a receipt.
  const [saved] = await db.batch([
    insert,
    db
      .prepare(
        `INSERT INTO create_requests(owner_id,request_id,body_hash,draft_id)
      SELECT owner_id,?,?,id FROM drafts WHERE id=? AND owner_id=?`,
      )
      .bind(request, hash, id, owner),
  ]);
  return saved;
}
