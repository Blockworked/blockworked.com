import { authorLink, catalogHeader } from "./browse.ts";
import type { User } from "./auth.ts";
import { exact, filters, latest, MODELS, release, SLUG, VERSION, versions } from "./catalog.ts";
import type { Env } from "./index.ts";
import { t, tp } from "./i18n.ts";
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
  return page(tp("Community"), user, admin,
    `${catalogHeader("/models", query)}
    <div class="pack-list">${items.map(item => `<article class="block-item">
      <h2><a href="/models/${item.slug}">${esc(item.metadata.name)}</a> <span class="version">${item.version}</span></h2>
      <p class="muted">${esc(item.publisher.name)} · ${t("Finds {labels}", { labels: esc(item.metadata.labels.join(", ")) })}</p>
      <p>${esc(item.metadata.description)}</p>
    </article>`).join("") || `<p class="muted">${t("No models found.")}</p>`}</div>
    ${pageNumber > 1 ? `<a class="button" href="${pageLink(pageNumber - 1)}">${t("Previous")}</a>` : ""}
    ${next_page ? `<a class="button" href="${pageLink(next_page)}">${t("Next")}</a>` : ""}
    ${admin && env.MODEL_PUBLISH_ENABLED === "true" ? `<p><a href="/admin/models/publish">${t("Publish a model")}</a></p>` : ""}`);
}

export function modelDetails(metadata: ModelMetadata): string {
  return `<h2>${t("What it finds")}</h2><ul>${metadata.labels.map(label => `<li>${esc(label)}</li>`).join("")}</ul>
    <h2>${t("Input size")}</h2><p>${t("{size} px", { size: metadata.input_size })}</p>`;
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
    ${modelDetails(metadata)}
    <h2>${t("Using it")}</h2><p>${t("Install it from Blockwork's model picker on an object detection block, or download the file and add it there.")}</p>
    <h2>${t("Versions")}</h2>
    <ul>${history.map(row => `<li><a href="/models/${slug}?version=${row.version}"${row.version === selected.version ? ' aria-current="page"' : ""}>${row.version}</a></li>`).join("")}</ul>`);
}
