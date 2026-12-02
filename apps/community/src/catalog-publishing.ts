import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { User } from "./auth.ts";
import { catalogDownload, MACROS, macroPreview, MODELS, objectKey, SLUG, verifiedCatalogObject, VERSION, type Kind } from "./catalog.ts";
import { t, tp } from "./i18n.ts";
import type { Env } from "./index.ts";
import { inspectMacro, type MacroMetadata } from "./macro-release.ts";
import { looksLikeOnnx, modelDetails, modelMetadata, type ModelMetadata } from "./model-catalog.ts";
import { note, passedTurnstile, screen, TURNSTILE_FAILED, turnstileWidget } from "./moderation.ts";
import { notify } from "./notifications.ts";
import { esc, message, page } from "./pages.ts";

const title = (spec: Kind, direct: boolean) => spec.kind === "macro"
  ? (direct ? tp("Publish a macro") : tp("Submit a macro"))
  : (direct ? tp("Publish a model") : tp("Submit a detection model"));
const enabled = (env: Env, spec: Kind) => (spec.kind === "macro" ? env.MACRO_PUBLISH_ENABLED : env.MODEL_PUBLISH_ENABLED) === "true";
const pathOf = (kind: Kind["kind"], slug: string, version: string) => `/${kind}s/${slug}?version=${version}`;
const reviewPath = (id: number) => `/admin/catalog/submissions/${id}`;
const redirect = (location: string) => new Response(null, { status: 303, headers: { Location: location } });
const activeAccount = (alias: string) => `${alias}.banned = 0 AND ${alias}.deactivated_at = 0 AND ${alias}.deleted_at = 0`;
const pendingUploadAllowed = `FROM users u WHERE u.id = ?4 AND ${activeAccount("u")}
  AND NOT EXISTS (SELECT 1 FROM catalog_artifacts WHERE kind = ?1 AND slug = ?2 AND (publisher_id != ?4 OR listed = 0))
  AND NOT EXISTS (SELECT 1 FROM catalog_releases WHERE kind = ?1 AND slug = ?2 AND version = ?3)
  AND NOT EXISTS (SELECT 1 FROM catalog_submissions
    WHERE kind = ?1 AND slug = ?2 AND version = ?3 AND submitted_by = ?4 AND status = 'pending')
  AND (SELECT count(*) FROM catalog_submissions WHERE submitted_by = ?4 AND status = 'pending') < 5
  AND (SELECT count(*) FROM catalog_submissions WHERE submitted_by = ?4 AND submitted_at > ?5 - 86400000) < 20`;

export function createPage(user: User, admin: boolean): Response {
  return page(tp("Create"), user, admin, `<h1>${t("Create")}</h1>
    <div class="pack-list">
      <article class="block-item"><h2><a href="/submit/pack">${t("Block pack")}</a></h2><p>${t("Share custom blocks exported as a pack from Blockwork.")}</p></article>
      <article class="block-item"><h2><a href="/submit/macro">${t("Macro")}</a></h2><p>${t("Share a workflow exported from Blockwork.")}</p></article>
      <article class="block-item"><h2><a href="/submit/model">${t("Detection model")}</a></h2><p>${t("Share an ONNX model that finds objects on screen.")}</p></article>
    </div><p><a href="/me">${t("My submissions")}</a></p>`);
}

function modelFields() {
  return `<p><label>${t("Name")}<br><input required type="text" name="name" maxlength="80"></label></p>
    <p><label>${t("Description")}<br><textarea name="description" maxlength="1000"></textarea></label></p>
    <p><label>${t("Labels, in class order, separated by commas")}<br><input required type="text" name="labels" maxlength="3300"></label></p>
    <p><label>${t("Input size in pixels")}<br><input required type="number" name="input_size" min="32" max="2048" step="32" value="640"></label></p>`;
}

async function uploadForm(env: Env, user: User, admin: boolean, spec: Kind, direct: boolean) {
  const heading = title(spec, direct);
  return page(heading, user, admin, `
    ${direct ? "" : `<p class="crumbs"><a href="/submit">${t("Create")}</a></p>`}
    <h1>${esc(heading)}</h1>
    <p>${spec.kind === "macro"
      ? t("Upload a single exported macro with a manual trigger, waits or log messages. Review the export for credentials and local settings before uploading.")
      : t("Upload a YOLO-style .onnx detection model, like one trained from Blockwork's detector trainer export.")}</p>
    ${direct ? "" : `<p>${t("Use the same listing name and a new version to update a listing you own. After approval, anyone can download the file and see your account name.")}</p>`}
    <form method="post" enctype="multipart/form-data">
      <p><label>${t("Listing name in URL")}<br><input required type="text" name="slug" maxlength="64" pattern="[a-z0-9]+(?:-[a-z0-9]+)*"></label></p>
      <p><label>${t("Version")}<br><input required type="text" name="version" maxlength="20" placeholder="1.0.0"></label></p>
      ${spec.kind === "model" ? modelFields() : ""}
      <p><label>${spec.kind === "macro" ? t("Macro file") : t("Model file")}<br><input required type="file" name="${spec.kind}" accept=".${spec.extension}"></label></p>
      ${admin ? "" : await turnstileWidget(env)}
      <p><button class="primary">${direct ? t("Publish") : t("Submit for review")}</button></p>
    </form>`);
}

class UploadTooLarge extends Error {}

async function boundedForm(req: Request, max: number): Promise<FormData> {
  if (Number(req.headers.get("Content-Length")) > max) throw new UploadTooLarge();
  if (!req.body) throw new Error("Missing upload");
  let length = 0;
  let exceeded = false;
  const stream = req.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      length += chunk.byteLength;
      if (length > max) {
        exceeded = true;
        controller.error(new UploadTooLarge());
      } else controller.enqueue(chunk);
    },
  }));
  try {
    return await new Response(stream, { headers: { "Content-Type": req.headers.get("Content-Type") ?? "" } }).formData();
  } catch (error) {
    if (exceeded) throw new UploadTooLarge();
    throw error;
  }
}

async function hashFile(file: File): Promise<string> {
  const hash = sha256.create();
  for await (const bytes of file.stream()) hash.update(bytes);
  return bytesToHex(hash.digest());
}

async function saveFile(env: Env, file: File, sha: string, spec: Kind): Promise<void> {
  const stream = new FixedLengthStream(file.size);
  await Promise.all([file.stream().pipeTo(stream.writable), env.PACKS.put(objectKey(sha, spec), stream.readable)]);
}

export async function catalogUpload(req: Request, env: Env, user: User, admin: boolean, spec: Kind, direct = false): Promise<Response> {
  if (direct && !enabled(env, spec)) return new Response("Not found", { status: 404 });
  if (req.method === "GET") return uploadForm(env, user, admin, spec, direct);
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (req.headers.get("Origin") !== new URL(env.SITE_URL).origin) return new Response("Cross-site request refused", { status: 403 });
  const fail = (text: string, status = 400) => message(user, admin, title(spec, direct), text, status);
  const verdict = await screen(env, req, user, "pack");
  if (!verdict.ok) return fail(verdict.error, verdict.status);
  const tooBig = spec.kind === "macro" ? tp("Choose a macro file no larger than 256 KiB.") : tp("Choose a model file no larger than 64 MiB.");
  let form: FormData;
  try {
    form = await boundedForm(req, spec.maxBytes + (spec.kind === "macro" ? 8192 : 65536));
  } catch (error) {
    if (error instanceof UploadTooLarge) return fail(tooBig, 413);
    return fail(tp("Choose a file and try again."));
  }
  if (!admin && !await passedTurnstile(env, req, form.get("cf-turnstile-response"))) return fail(TURNSTILE_FAILED, 403);
  const slug = form.get("slug"), version = form.get("version"), file = form.get(spec.kind);
  if (typeof slug !== "string" || slug.length > 64 || !SLUG.test(slug) || typeof version !== "string" || !VERSION.test(version)) {
    return fail(tp("Enter a lowercase listing name with hyphens and a version such as 1.0.0."));
  }
  if (!(file instanceof File) || !file.size || file.size > spec.maxBytes) return fail(tooBig, file instanceof File && file.size ? 413 : 400);
  let metadata;
  if (spec.kind === "macro") {
    metadata = inspectMacro(new Uint8Array(await file.arrayBuffer()));
    if (!metadata) return fail(tp("Export a manual macro with literal Wait and Log blocks, default settings, and no external dependencies, credentials or local paths."));
  } else {
    metadata = modelMetadata(form);
    if (!metadata) return fail(tp("Give the model a name, its labels in class order and an input size that's a multiple of 32."));
    if (!looksLikeOnnx(new Uint8Array(await file.slice(0, 17).arrayBuffer()))) {
      return fail(tp("That file isn't an ONNX model: export the model with format=onnx and try again."));
    }
  }
  const now = Date.now();
  const submission = [spec.kind, slug, version, user.id, now];
  const submissionConflict = () => fail(tp("Choose an available listing and version, or wait for your pending submissions to be reviewed."), 409);
  if (!direct && !await env.DB.prepare(`SELECT 1 ${pendingUploadAllowed}`).bind(...submission).first()) return submissionConflict();
  const sha = await hashFile(file);
  await saveFile(env, file, sha, spec);
  if (direct) {
    await saveFile(env, file, sha, spec);
    const [, inserted] = await env.DB.batch([
      env.DB.prepare(`INSERT OR IGNORE INTO catalog_artifacts (kind, slug, publisher_id)
        SELECT ?, ?, id FROM users u WHERE id = ? AND ${activeAccount("u")} AND u.shadowbanned = 0`)
        .bind(spec.kind, slug, user.id),
      env.DB.prepare(`INSERT OR IGNORE INTO catalog_releases (kind, slug, version, sha256, byte_length, metadata, published_at)
        SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 FROM catalog_artifacts a JOIN users u ON u.id = a.publisher_id
        WHERE a.kind = ?1 AND a.slug = ?2 AND u.id = ?8 AND a.listed = 1 AND ${activeAccount("u")} AND u.shadowbanned = 0`)
        .bind(spec.kind, slug, version, sha, file.size, JSON.stringify(metadata), now, user.id),
    ]);
    if (!inserted.meta.changes) return fail(tp("Choose an unused version of a published listing you own, or a new listing name."), 409);
    await note(env, user.id, `publish-${spec.kind}`, { kind: spec.kind, id: slug }, version);
    return redirect(pathOf(spec.kind, slug, version));
  }

  // Check again in the write. A concurrent release or submission can win while the file is stored.
  const inserted = await env.DB.prepare(`INSERT INTO catalog_submissions
    (kind, slug, version, submitted_by, submitted_at, sha256, byte_length, metadata)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8 ${pendingUploadAllowed}`)
    .bind(...submission, sha, file.size, JSON.stringify(metadata)).run();
  if (!inserted.meta.changes) return submissionConflict();
  if (!verdict.hidden) await notify(env, {
    title: `Catalog submission: ${metadata.name}`,
    text: `${user.name} submitted ${metadata.name} (${version}) for review.`,
    url: new URL(reviewPath(inserted.meta.last_row_id), env.SITE_URL).href,
  });
  return redirect("/me");
}

interface Submission {
  id: number;
  kind: Kind["kind"];
  slug: string;
  version: string;
  sha256: string;
  byte_length: number;
  metadata: string;
  submitted_by: string;
  status: "pending" | "approved" | "rejected";
  reason: string;
}

interface ReviewSubmission extends Submission {
  author: string;
  shadowbanned: number;
  can_publish: number;
}

function nameOf(row: Submission): string {
  return (JSON.parse(row.metadata) as { name: string }).name;
}

function kindLabel(kind: Kind["kind"]): string {
  return kind === "macro" ? t("Macro") : t("Detection model");
}

function statusLabel(status: Submission["status"]): string {
  switch (status) {
    case "pending": return t("Waiting for review");
    case "approved": return t("Approved");
    case "rejected": return t("Rejected");
  }
}

export async function myCatalogSubmissions(env: Env, user: User): Promise<string> {
  const { results } = await env.DB.prepare(
    "SELECT * FROM catalog_submissions WHERE submitted_by = ? ORDER BY id DESC LIMIT 100",
  ).bind(user.id).all<Submission>();
  return results.map(row => `<article class="block-item">
    <h3>${row.status === "approved" ? `<a href="${pathOf(row.kind, row.slug, row.version)}">${esc(nameOf(row))}</a>` : esc(nameOf(row))}
      <span class="version">${esc(row.version)}</span></h3>
    <p class="muted">${kindLabel(row.kind)} · ${statusLabel(row.status)}</p>
    ${row.reason ? `<p>${esc(row.reason)}</p>` : ""}
  </article>`).join("");
}

const reviewSelect = `SELECT s.*, u.name AS author, u.shadowbanned, (${activeAccount("u")} AND u.shadowbanned = 0) AS can_publish
  FROM catalog_submissions s JOIN users u ON u.id = s.submitted_by`;

export async function catalogQueue(env: Env): Promise<string> {
  const { results } = await env.DB.prepare(
    `${reviewSelect} WHERE s.status = 'pending' ORDER BY s.submitted_at, s.id`,
  ).all<ReviewSubmission>();
  const entries = (shadowbanned: boolean) => results.filter(row => !!row.shadowbanned === shadowbanned).map(row => `<article class="block-item">
    <h3><a href="${reviewPath(row.id)}">${esc(nameOf(row))}</a> <span class="version">${esc(row.version)}</span></h3>
    <p class="muted">${kindLabel(row.kind)} · ${esc(row.author)}</p>
  </article>`).join("");
  const visible = entries(false);
  const hidden = entries(true);
  return `<h2>${t("Macros and detection models")}</h2>
    ${visible || `<p class="muted">${t("No macros or detection models waiting for review.")}</p>`}
    ${hidden ? `<h3>${t("From shadowbanned accounts")}</h3>${hidden}` : ""}`;
}

function missing(user: User): Response {
  return message(user, true, tp("Not found"), tp("That submission doesn't exist."), 404);
}

export async function reviewCatalog(req: Request, env: Env, actor: User, id: number, file: boolean): Promise<Response> {
  if (req.method !== "GET" && (req.method !== "POST" || file)) return new Response("Method not allowed", { status: 405 });
  const row = await env.DB.prepare(`${reviewSelect} WHERE s.id = ?`).bind(id).first<ReviewSubmission>();
  if (!row) return missing(actor);
  const spec = row.kind === "macro" ? MACROS : MODELS;
  if (file) return catalogDownload(env, row, spec);
  if (req.method === "POST") {
    if (req.headers.get("Origin") !== new URL(env.SITE_URL).origin) return new Response("Cross-site request refused", { status: 403 });
    let form: FormData;
    try {
      form = await boundedForm(req, 4096);
    } catch {
      return new Response("Bad request", { status: 400 });
    }
    const action = form.get("action");
    const value = form.get("reason");
    const reason = typeof value === "string" ? value.trim().slice(0, 300) : "";
    if (action !== "approve" && action !== "reject") return new Response("Bad request", { status: 400 });
    if (action === "reject" && !reason) return catalogReviewPage(actor, row, tp("Enter a reason for rejection."), 400);
    if (row.status !== "pending") return redirect(reviewPath(id));

    const eligibility = `AND EXISTS (SELECT 1 FROM users u WHERE u.id = s.submitted_by AND ${activeAccount("u")} AND u.shadowbanned = 0)
      AND NOT EXISTS (SELECT 1 FROM catalog_artifacts a WHERE a.kind = s.kind AND a.slug = s.slug
        AND (a.publisher_id != s.submitted_by OR a.listed = 0))
      AND NOT EXISTS (SELECT 1 FROM catalog_releases r WHERE r.kind = s.kind AND r.slug = s.slug AND r.version = s.version)`;
    if (action === "approve" && row.can_publish && !await verifiedCatalogObject(env, row, spec)) {
      return catalogReviewPage(actor, row, tp("The file couldn't be verified. Try again or reject the submission."), 502);
    }
    const saved = await env.DB.prepare(`UPDATE catalog_submissions AS s SET status = ?, reviewed_at = ?, reviewed_by = ?, reason = ?
      WHERE id = ? AND status = 'pending' ${action === "approve" ? eligibility : ""}`)
      .bind(action === "approve" ? "approved" : "rejected", Date.now(), actor.id, reason, id).run();
    if (!saved.meta.changes) {
      const updated = await env.DB.prepare(`${reviewSelect} WHERE s.id = ?`).bind(id).first<ReviewSubmission>();
      if (!updated) return missing(actor);
      if (updated.status !== "pending") return redirect(reviewPath(id));
      return catalogReviewPage(actor, updated, tp("This account or version is no longer eligible for approval. Check the listed versions and the account status."), 409);
    }
    await note(env, actor.id, action, { kind: "catalog-submission", id }, reason);
    return redirect("/admin");
  }
  return catalogReviewPage(actor, row);
}

function catalogReviewPage(actor: User, row: ReviewSubmission, error = "", status = 200): Response {
  const metadata = JSON.parse(row.metadata) as MacroMetadata | ModelMetadata;
  const details = "preview" in metadata ? macroPreview(metadata) : modelDetails(metadata);
  const response = page(tp("Review"), actor, true, `<p class="crumbs"><a href="/admin">${t("Review")}</a></p>
    <h1>${esc(metadata.name)} <span class="version">${esc(row.version)}</span></h1>
    <p class="muted meta"><span>${kindLabel(row.kind)}</span><span>${esc(row.slug)}</span>
      <a href="/admin/users/${encodeURIComponent(row.submitted_by)}">${esc(row.author)}</a></p>
    <p>${esc(metadata.description)}</p>
    ${details}
    <h2>${t("File")}</h2>
    <p><a class="button" href="${reviewPath(row.id)}/file">${t("Download submitted file")}</a></p>
    <p class="muted mono">SHA-256 ${esc(row.sha256)}</p>
    <h2>${t("Decision")}</h2>
    <p><strong>${statusLabel(row.status)}</strong></p>
    ${row.reason ? `<p>${esc(row.reason)}</p>` : ""}
    ${error ? `<p class="risky" role="alert">${esc(error)}</p>` : ""}
    ${row.status === "pending" ? `<form method="post">
      ${row.can_publish ? "" : `<p class="muted">${t("This account can't publish right now.")}</p>`}
      <p><label>${t("Reason shown to the submitter (required for rejection)")}<br><textarea name="reason" maxlength="300"></textarea></label></p>
      <p>${row.can_publish ? `<button class="primary" name="action" value="approve">${t("Approve")}</button> ` : ""}
        <button name="action" value="reject">${t("Reject")}</button></p>
    </form>` : ""}`, status);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
