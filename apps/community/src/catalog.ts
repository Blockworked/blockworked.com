import { json } from "./api.ts";
import { authorLink } from "./browse.ts";
import type { User } from "./auth.ts";
import type { Env } from "./index.ts";
import { t, tp } from "./i18n.ts";
import { inspectMacro, MAX_MACRO_BYTES, type MacroMetadata } from "./macro-release.ts";
import { note } from "./moderation.ts";
import { capabilityList, esc, message, page } from "./pages.ts";

export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const VERSION = /^(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})$/;
// What each catalog section stores: its kind column, API path, file and size cap.
export interface Kind {
  kind: "macro" | "model";
  api: string;
  extension: string;
  maxBytes: number;
  noun: string;
}
export const MACROS: Kind = { kind: "macro", api: "/api/catalog/v1/macros", extension: "macro", maxBytes: MAX_MACRO_BYTES, noun: "macro" };
export const MODELS: Kind = { kind: "model", api: "/api/catalog/v1/models", extension: "onnx", maxBytes: 64 * 1024 * 1024, noun: "model" };
const kind = MACROS.kind;
const api = MACROS.api;

export interface ReleaseRow {
  slug: string;
  version: string;
  sha256: string;
  byte_length: number;
  metadata: string;
  published_at: number;
  publisher: string;
  publisher_slug: string;
  publisher_id: string;
}

const visible = `SELECT r.*, u.name AS publisher, coalesce(u.username, u.public_id) AS publisher_slug, a.publisher_id
  FROM catalog_artifacts a JOIN catalog_releases r USING (kind, slug)
  JOIN users u ON u.id = a.publisher_id
  WHERE a.kind = ? AND a.listed = 1 AND u.banned = 0 AND u.shadowbanned = 0
    AND u.deactivated_at = 0 AND u.deleted_at = 0`;

export function release<M = MacroMetadata>(row: ReleaseRow, spec: Kind = MACROS) {
  const { slug, version, sha256, byte_length, published_at } = row;
  return {
    kind: spec.kind, slug, version, sha256, byte_length, published_at,
    publisher: { name: row.publisher, id: row.publisher_slug },
    metadata: JSON.parse(row.metadata) as M,
  };
}

export async function latest<M = MacroMetadata>(env: Env, query: string, pageNumber: number, spec: Kind = MACROS) {
  const kind = spec.kind;
  const { results } = await env.DB.prepare(`${visible}
    AND r.id = (SELECT max(id) FROM catalog_releases WHERE kind = a.kind AND slug = a.slug)
    AND (instr(lower(json_extract(r.metadata, '$.name')), lower(?)) > 0
      OR instr(lower(json_extract(r.metadata, '$.description')), lower(?)) > 0
      OR instr(lower(u.name), lower(?)) > 0 OR instr(a.slug, lower(?)) > 0)
    ORDER BY r.id DESC LIMIT 51 OFFSET ?`)
    .bind(kind, query, query, query, query, (pageNumber - 1) * 50).all<ReleaseRow>();
  return { items: results.slice(0, 50).map(row => release<M>(row, spec)), next_page: results.length > 50 ? pageNumber + 1 : null };
}

export async function versions<M = MacroMetadata>(env: Env, slug: string, spec: Kind = MACROS) {
  const { results } = await env.DB.prepare(`${visible} AND a.slug = ? ORDER BY r.id DESC LIMIT 50`)
    .bind(spec.kind, slug).all<ReleaseRow>();
  return results.map(row => release<M>(row, spec));
}

export async function exact(env: Env, slug: string, version: string, spec: Kind = MACROS) {
  return env.DB.prepare(`${visible} AND a.slug = ? AND r.version = ?`)
    .bind(spec.kind, slug, version).first<ReleaseRow>();
}

export function objectKey(hash: string, spec: Kind = MACROS): string {
  return `catalog/${spec.kind}/${hash}.${spec.extension}`;
}

export async function digest(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
}

async function download(env: Env, row: ReleaseRow, spec: Kind): Promise<Response> {
  const failed = `The ${spec.noun} file failed verification: try again later or pick another version.`;
  if (row.byte_length <= 0 || row.byte_length > spec.maxBytes || !/^[a-f0-9]{64}$/.test(row.sha256)) {
    return json({ error: failed }, 502);
  }
  const object = await env.PACKS.get(objectKey(row.sha256, spec));
  if (!object || object.size !== row.byte_length) return json({ error: `The ${spec.noun} file is unavailable: try again later or pick another version.` }, 502);
  const bytes = await object.arrayBuffer();
  if (bytes.byteLength !== row.byte_length || await digest(new Uint8Array(bytes)) !== row.sha256) {
    return json({ error: failed }, 502);
  }
  return new Response(bytes, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/octet-stream",
      "Content-Length": String(bytes.byteLength),
      "Content-Disposition": `attachment; filename="${row.slug}-${row.version}.${spec.extension}"`,
    },
  });
}

export function filters(url: URL) {
  const number = Number(url.searchParams.get("page"));
  return {
    query: url.searchParams.get("q")?.trim().slice(0, 100) ?? "",
    pageNumber: Number.isInteger(number) && number > 0 && number <= 10_000 ? number : 1,
  };
}

export async function catalogApi(req: Request, env: Env, url: URL): Promise<Response | null> {
  const path = url.pathname;
  const spec = [MACROS, MODELS].find(k => path === k.api || path.startsWith(k.api + "/"));
  if (!spec) return null;
  const api = spec.api;
  const Noun = spec.noun[0].toUpperCase() + spec.noun.slice(1);
  if (req.method !== "GET") return json({ error: "Method not allowed: use GET." }, 405);
  if (path === api) {
    const { query, pageNumber } = filters(url);
    return json(await latest(env, query, pageNumber, spec));
  }
  const [, slug, selection, version, file, extra] = path.slice(api.length).split("/");
  if (!slug || slug.length > 64 || !SLUG.test(slug) || extra !== undefined) {
    return json({ error: `${Noun} not found: check the listing name or search the catalog.` }, 404);
  }
  if (selection === undefined) {
    const releases = await versions(env, slug, spec);
    return releases.length ? json({ latest: releases[0], versions: releases.map(r => r.version) })
      : json({ error: `${Noun} not found: check the listing name or search the catalog.` }, 404);
  }
  if (selection === "versions" && VERSION.test(version ?? "") && (file === undefined || file === "download")) {
    const row = await exact(env, slug, version, spec);
    if (row) return file ? download(env, row, spec) : json(release(row, spec));
  }
  return json({ error: `${Noun} version not found: pick a version from the listing.` }, 404);
}

export async function macroBrowse(env: Env, user: User | null, admin: boolean, url: URL): Promise<Response> {
  const { query, pageNumber } = filters(url);
  const { items, next_page } = await latest(env, query, pageNumber);
  const pageLink = (n: number) => "/macros?" + new URLSearchParams({ q: query, page: String(n) }).toString().replaceAll("&", "&amp;");
  return page(tp("Community macros"), user, admin,
    `<section class="hero"><h1>${t("Community macros")}</h1><p>${t("Browse workflows for Blockwork.")}</p></section>
    <form method="get" action="/macros">
      <label for="macro-query" class="sr">${t("Search macros")}</label>
      <input type="text" id="macro-query" name="q" value="${esc(query)}" maxlength="100" placeholder="${t("Search macros")}">
      <button class="primary">${t("Search")}</button>
    </form>
    <div class="pack-list">${items.map(item => `<article class="block-item">
      <h2><a href="/macros/${item.slug}">${esc(item.metadata.name)}</a> <span class="version">${item.version}</span></h2>
      <p class="muted">${esc(item.publisher.name)}</p><p>${esc(item.metadata.description)}</p>
    </article>`).join("") || `<p class="muted">${t("No macros found.")}</p>`}</div>
    ${pageNumber > 1 ? `<a class="button" href="${pageLink(pageNumber - 1)}">${t("Previous")}</a>` : ""}
    ${next_page ? `<a class="button" href="${pageLink(next_page)}">${t("Next")}</a>` : ""}
    ${admin && env.MACRO_PUBLISH_ENABLED === "true" ? `<p><a href="/admin/macros/publish">${t("Publish a macro")}</a></p>` : ""}`);
}

function blockLabel(block: MacroMetadata["preview"][number][number]): string {
  switch (block.kind) {
    case "when_ran": return t("WHEN RUN");
    case "wait": return t("Wait {duration} ms", { duration: block.milliseconds });
    case "log": return t("Log {message}", { message: block.message });
  }
}

export async function macroPage(env: Env, user: User | null, admin: boolean, slug: string, version: string | null): Promise<Response> {
  if (!SLUG.test(slug) || slug.length > 64 || (version !== null && !VERSION.test(version))) {
    return message(user, admin, tp("Not found"), tp("That macro version doesn't exist."), 404);
  }
  const history = await versions(env, slug);
  const exactRow = version && history.every(row => row.version !== version) ? await exact(env, slug, version) : null;
  const selected = version ? history.find(row => row.version === version) ?? (exactRow && release(exactRow)) : history[0];
  if (!selected) return message(user, admin, tp("Not found"), tp("That macro version doesn't exist."), 404);
  const { metadata, publisher } = selected;
  return page(metadata.name, user, admin, `<p class="crumbs"><a href="/macros">${t("All macros")}</a></p>
    <h1>${esc(metadata.name)} <span class="version">${selected.version}</span></h1>
    <p class="muted">${authorLink(publisher.name, publisher.id, false)}</p>
    <p>${esc(metadata.description)}</p>
    <p><a class="button primary" href="${api}/${slug}/versions/${selected.version}/download">${t("Download {version}", { version: selected.version })}</a></p>
    <p class="muted mono">SHA-256 ${selected.sha256}</p>
    <h2>${t("Trigger")}</h2><p>${t("Runs when you choose Run in Blockwork.")}</p>
    <h2>${t("Block preview")}</h2>
    ${metadata.preview.map(stack => `<ol>${stack.map(block => `<li>${blockLabel(block)}</li>`).join("")}</ol>`).join("")}
    <h2>${t("Permissions")}</h2>${capabilityList(metadata.permissions)}
    <h2>${t("Setup")}</h2><p>${t("No external apps, devices or settings required.")}</p>
    <h2>${t("Versions")}</h2>
    <ul>${history.map(row => `<li><a href="/macros/${slug}?version=${row.version}"${row.version === selected.version ? ' aria-current="page"' : ""}>${row.version}</a></li>`).join("")}</ul>`);
}

export async function publishMacro(req: Request, env: Env, user: User): Promise<Response> {
  if (env.MACRO_PUBLISH_ENABLED !== "true") return new Response("Not found", { status: 404 });
  if (req.method === "GET") {
    return page(tp("Publish a macro"), user, true, `<h1>${t("Publish a macro")}</h1>
      <p>${t("Upload a single exported macro with a manual trigger, waits or log messages. Review the export for credentials and local settings before uploading.")}</p>
      <form method="post" enctype="multipart/form-data">
        <p><label>${t("Listing name in URL")} <input required type="text" name="slug" maxlength="64" pattern="[a-z0-9]+(?:-[a-z0-9]+)*"></label></p>
        <p><label>${t("Version")} <input required type="text" name="version" maxlength="20" placeholder="1.0.0"></label></p>
        <p><label>${t("Macro file")} <input required type="file" name="macro" accept=".macro"></label></p>
        <button class="primary">${t("Publish")}</button>
      </form>`);
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (req.headers.get("Origin") !== new URL(env.SITE_URL).origin) return new Response("Cross-site request refused", { status: 403 });
  const reader = req.body?.getReader();
  const fail = (text: string, status = 400) => message(user, true, tp("Couldn't publish macro"), text, status);
  if (!reader) return fail(tp("Choose a macro file and try again."));
  const buffer = new Uint8Array(MAX_MACRO_BYTES + 8192);
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.byteLength > buffer.length) {
      await reader.cancel();
      return fail(tp("Choose a macro file no larger than 256 KiB."), 413);
    }
    buffer.set(value, length);
    length += value.byteLength;
  }
  let form: FormData;
  try {
    form = await new Response(buffer.subarray(0, length), { headers: { "Content-Type": req.headers.get("Content-Type") ?? "" } }).formData();
  } catch {
    return fail(tp("Choose a macro file and try again."));
  }
  const slug = form.get("slug"), version = form.get("version"), file = form.get("macro");
  if (typeof slug !== "string" || slug.length > 64 || !SLUG.test(slug) || typeof version !== "string" || !VERSION.test(version)) {
    return fail(tp("Enter a lowercase listing name with hyphens and a version such as 1.0.0."));
  }
  if (!(file instanceof File) || !file.size || file.size > MAX_MACRO_BYTES) return fail(tp("Choose a macro file no larger than 256 KiB."));
  const bytes = new Uint8Array(await file.arrayBuffer());
  const metadata = inspectMacro(bytes);
  if (!metadata) return fail(tp("Export a manual macro with literal Wait and Log blocks, default settings, and no external dependencies, credentials or local paths."));
  const existing = await env.DB.prepare(`SELECT publisher_id,
    EXISTS (SELECT 1 FROM catalog_releases WHERE kind = ? AND slug = ? AND version = ?) AS taken
    FROM catalog_artifacts WHERE kind = ? AND slug = ?`).bind(kind, slug, version, kind, slug)
    .first<{ publisher_id: string; taken: number }>();
  if (existing && (existing.publisher_id !== user.id || existing.taken)) {
    return fail(tp("Choose an unused version of a listing you own."), 409);
  }
  const sha = await digest(bytes);
  await env.PACKS.put(objectKey(sha), bytes);
  const now = Date.now();
  const [, inserted] = await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO catalog_artifacts (kind, slug, publisher_id) VALUES (?, ?, ?)").bind(kind, slug, user.id),
    env.DB.prepare(`INSERT OR IGNORE INTO catalog_releases (kind, slug, version, sha256, byte_length, metadata, published_at)
      SELECT kind, slug, ?, ?, ?, ?, ? FROM catalog_artifacts WHERE kind = ? AND slug = ? AND publisher_id = ?`)
      .bind(version, sha, bytes.byteLength, JSON.stringify(metadata), now, kind, slug, user.id),
  ]);
  if (!inserted.meta.changes) return fail(tp("Choose an unused version of a listing you own."), 409);
  await note(env, user.id, "publish-macro", { kind: "macro", id: slug }, version);
  return new Response(null, { status: 303, headers: { Location: `/macros/${slug}?version=${version}` } });
}
