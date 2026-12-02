import { authorLink } from "./browse.ts";
import type { User } from "./auth.ts";
import { digest, exact, filters, latest, MODELS, objectKey, release, SLUG, VERSION, versions } from "./catalog.ts";
import type { Env } from "./index.ts";
import { t, tp } from "./i18n.ts";
import { note } from "./moderation.ts";
import { esc, message, page } from "./pages.ts";

/** What a detection model listing says about itself. */
export interface ModelMetadata {
  name: string;
  description: string;
  labels: string[];
  input_size: number;
}

const LABEL = /^[\p{L}\p{N} _.-]{1,40}$/u;

/** Checks the publish form's fields; null if any is unusable. */
export function modelMetadata(form: FormData): ModelMetadata | null {
  const name = form.get("name"), description = form.get("description"), labels = form.get("labels"), size = form.get("input_size");
  if (typeof name !== "string" || typeof description !== "string" || typeof labels !== "string" || typeof size !== "string") return null;
  const list = labels.split(",").map(label => label.trim()).filter(label => label);
  const inputSize = Number(size);
  if (!name.trim() || name.length > 80 || description.length > 1000) return null;
  if (!list.length || list.length > 80 || !list.every(label => LABEL.test(label)) || new Set(list).size !== list.length) return null;
  if (!Number.isInteger(inputSize) || inputSize < 32 || inputSize > 2048 || inputSize % 32) return null;
  return { name: name.trim(), description: description.trim(), labels: list, input_size: inputSize };
}

/** An ONNX file is a protobuf ModelProto, which starts with its ir_version field. */
export function looksLikeOnnx(bytes: Uint8Array): boolean {
  return bytes.length > 16 && bytes[0] === 0x08;
}

function megabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

export async function modelBrowse(env: Env, user: User | null, admin: boolean, url: URL): Promise<Response> {
  const { query, pageNumber } = filters(url);
  const { items, next_page } = await latest<ModelMetadata>(env, query, pageNumber, MODELS);
  const pageLink = (n: number) => "/models?" + new URLSearchParams({ q: query, page: String(n) }).toString().replaceAll("&", "&amp;");
  return page(tp("Detection models"), user, admin,
    `<section class="hero"><h1>${t("Detection models")}</h1><p>${t("Models that let Blockwork macros find things on screen.")}</p></section>
    <form method="get" action="/models">
      <label for="model-query" class="sr">${t("Search models")}</label>
      <input type="text" id="model-query" name="q" value="${esc(query)}" maxlength="100" placeholder="${t("Search models")}">
      <button class="primary">${t("Search")}</button>
    </form>
    <div class="pack-list">${items.map(item => `<article class="block-item">
      <h2><a href="/models/${item.slug}">${esc(item.metadata.name)}</a> <span class="version">${item.version}</span></h2>
      <p class="muted">${esc(item.publisher.name)} · ${t("Finds {labels}", { labels: esc(item.metadata.labels.join(", ")) })}</p>
      <p>${esc(item.metadata.description)}</p>
    </article>`).join("") || `<p class="muted">${t("No models found.")}</p>`}</div>
    ${pageNumber > 1 ? `<a class="button" href="${pageLink(pageNumber - 1)}">${t("Previous")}</a>` : ""}
    ${next_page ? `<a class="button" href="${pageLink(next_page)}">${t("Next")}</a>` : ""}
    ${admin && env.MODEL_PUBLISH_ENABLED === "true" ? `<p><a href="/admin/models/publish">${t("Publish a model")}</a></p>` : ""}`);
}

export async function modelPage(env: Env, user: User | null, admin: boolean, slug: string, version: string | null): Promise<Response> {
  if (!SLUG.test(slug) || slug.length > 64 || (version !== null && !VERSION.test(version))) {
    return message(user, admin, tp("Not found"), tp("That model version doesn't exist."), 404);
  }
  const history = await versions<ModelMetadata>(env, slug, MODELS);
  const exactRow = version && history.every(row => row.version !== version) ? await exact(env, slug, version, MODELS) : null;
  const selected = version ? history.find(row => row.version === version) ?? (exactRow && release<ModelMetadata>(exactRow, MODELS)) : history[0];
  if (!selected) return message(user, admin, tp("Not found"), tp("That model version doesn't exist."), 404);
  const { metadata, publisher } = selected;
  return page(metadata.name, user, admin, `<p class="crumbs"><a href="/models">${t("All models")}</a></p>
    <h1>${esc(metadata.name)} <span class="version">${selected.version}</span></h1>
    <p class="muted">${authorLink(publisher.name, publisher.id, false)}</p>
    <p>${esc(metadata.description)}</p>
    <p><a class="button primary" href="${MODELS.api}/${slug}/versions/${selected.version}/download">${t("Download {version}", { version: selected.version })}</a>
      <span class="muted">${t("{size} MB", { size: megabytes(selected.byte_length) })}</span></p>
    <p class="muted mono">SHA-256 ${selected.sha256}</p>
    <h2>${t("What it finds")}</h2><ul>${metadata.labels.map(label => `<li>${esc(label)}</li>`).join("")}</ul>
    <h2>${t("Input size")}</h2><p>${t("{size} px", { size: metadata.input_size })}</p>
    <h2>${t("Using it")}</h2><p>${t("Install it from Blockwork's model picker on an object detection block, or download the file and add it there.")}</p>
    <h2>${t("Versions")}</h2>
    <ul>${history.map(row => `<li><a href="/models/${slug}?version=${row.version}"${row.version === selected.version ? ' aria-current="page"' : ""}>${row.version}</a></li>`).join("")}</ul>`);
}

export async function publishModel(req: Request, env: Env, user: User): Promise<Response> {
  if (env.MODEL_PUBLISH_ENABLED !== "true") return new Response("Not found", { status: 404 });
  if (req.method === "GET") {
    return page(tp("Publish a model"), user, true, `<h1>${t("Publish a model")}</h1>
      <p>${t("Upload a YOLO-style .onnx detection model, like one trained from Blockwork's detector trainer export.")}</p>
      <form method="post" enctype="multipart/form-data">
        <p><label>${t("Listing name in URL")} <input required type="text" name="slug" maxlength="64" pattern="[a-z0-9]+(?:-[a-z0-9]+)*"></label></p>
        <p><label>${t("Version")} <input required type="text" name="version" maxlength="20" placeholder="1.0.0"></label></p>
        <p><label>${t("Name")} <input required type="text" name="name" maxlength="80"></label></p>
        <p><label>${t("Description")} <textarea name="description" maxlength="1000"></textarea></label></p>
        <p><label>${t("Labels, in class order, separated by commas")} <input required type="text" name="labels" maxlength="2000"></label></p>
        <p><label>${t("Input size in pixels")} <input required type="number" name="input_size" min="32" max="2048" step="32" value="640"></label></p>
        <p><label>${t("Model file")} <input required type="file" name="model" accept=".onnx"></label></p>
        <button class="primary">${t("Publish")}</button>
      </form>`);
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (req.headers.get("Origin") !== new URL(env.SITE_URL).origin) return new Response("Cross-site request refused", { status: 403 });
  const fail = (text: string, status = 400) => message(user, true, tp("Couldn't publish model"), text, status);
  const tooBig = tp("Choose a model file no larger than 64 MB.");
  if (Number(req.headers.get("Content-Length") ?? 0) > MODELS.maxBytes + 64 * 1024) return fail(tooBig, 413);
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail(tp("Choose a model file and try again."));
  }
  const slug = form.get("slug"), version = form.get("version"), file = form.get("model");
  if (typeof slug !== "string" || slug.length > 64 || !SLUG.test(slug) || typeof version !== "string" || !VERSION.test(version)) {
    return fail(tp("Enter a lowercase listing name with hyphens and a version such as 1.0.0."));
  }
  const metadata = modelMetadata(form);
  if (!metadata) return fail(tp("Give the model a name, its labels in class order and an input size that's a multiple of 32."));
  if (!(file instanceof File) || !file.size || file.size > MODELS.maxBytes) return fail(tooBig);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!looksLikeOnnx(bytes)) return fail(tp("That file isn't an ONNX model: export the model with format=onnx and try again."));
  const existing = await env.DB.prepare(`SELECT publisher_id,
    EXISTS (SELECT 1 FROM catalog_releases WHERE kind = ? AND slug = ? AND version = ?) AS taken
    FROM catalog_artifacts WHERE kind = ? AND slug = ?`).bind(MODELS.kind, slug, version, MODELS.kind, slug)
    .first<{ publisher_id: string; taken: number }>();
  if (existing && (existing.publisher_id !== user.id || existing.taken)) {
    return fail(tp("Choose an unused version of a listing you own."), 409);
  }
  const sha = await digest(bytes);
  await env.PACKS.put(objectKey(sha, MODELS), bytes);
  const now = Date.now();
  const [, inserted] = await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO catalog_artifacts (kind, slug, publisher_id) VALUES (?, ?, ?)").bind(MODELS.kind, slug, user.id),
    env.DB.prepare(`INSERT OR IGNORE INTO catalog_releases (kind, slug, version, sha256, byte_length, metadata, published_at)
      SELECT kind, slug, ?, ?, ?, ?, ? FROM catalog_artifacts WHERE kind = ? AND slug = ? AND publisher_id = ?`)
      .bind(version, sha, bytes.byteLength, JSON.stringify(metadata), now, MODELS.kind, slug, user.id),
  ]);
  if (!inserted.meta.changes) return fail(tp("Choose an unused version of a listing you own."), 409);
  await note(env, user.id, "publish-model", { kind: "model", id: slug }, version);
  return new Response(null, { status: 303, headers: { Location: `/models/${slug}?version=${version}` } });
}
