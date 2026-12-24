import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { json } from "./api.ts";
import { catalogHeader } from "./browse.ts";
import { factRows, fileRows, listingCard, listingHeader, listingResults, versionList } from "./catalog-ui.ts";
import type { User } from "./auth.ts";
import type { Env } from "./index.ts";
import { t, tn, tp } from "./i18n.ts";
import { MAX_MACRO_BYTES, type MacroMetadata } from "./macro-release.ts";
import { OFFICIAL_OWNER } from "./packs.ts";
import { capabilityList, esc, message, page } from "./pages.ts";

export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// Blockloom's reverse-domain plugin id: lowercase segments starting with a letter.
export const PLUGIN_ID = /^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)+$/;
export const VERSION = /^(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})$/;
// What each catalog section stores: its kind column, API and page paths, file and size cap.
export interface Kind {
  kind: "macro" | "model" | "plugin";
  api: string;
  /** Where its pages live. */
  path: string;
  extension: string;
  maxBytes: number;
  noun: string;
}
export const MACROS: Kind = { kind: "macro", api: "/api/catalog/v1/macros", path: "/macros", extension: "macro", maxBytes: MAX_MACRO_BYTES, noun: "macro" };
export const MODELS: Kind = { kind: "model", api: "/api/catalog/v1/models", path: "/models", extension: "onnx", maxBytes: 64 * 1024 * 1024, noun: "model" };
export const PLUGINS: Kind = { kind: "plugin", api: "/api/catalog/v1/plugins", path: "/plugins", extension: "zip", maxBytes: 256 * 1024 * 1024, noun: "plugin" };

/** Plugin ids are reverse-domain; other catalog listings use hyphenated slugs. */
export function validSlug(slug: string, spec: Kind): boolean {
  return spec.kind === "plugin" ? slug.length <= 128 && PLUGIN_ID.test(slug) : slug.length <= 64 && SLUG.test(slug);
}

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

/** A release, plus whether the Blockworked team published it, for the site's own pages. */
export function listing<M = MacroMetadata>(row: ReleaseRow, spec: Kind = MACROS) {
  return { ...release<M>(row, spec), official: row.publisher_id === OFFICIAL_OWNER };
}

async function latestRows(env: Env, query: string, pageNumber: number, spec: Kind) {
  const { results } = await env.DB.prepare(`${visible}
    AND r.id = (SELECT max(id) FROM catalog_releases WHERE kind = a.kind AND slug = a.slug)
    AND (instr(lower(json_extract(r.metadata, '$.name')), lower(?)) > 0
      OR instr(lower(json_extract(r.metadata, '$.description')), lower(?)) > 0
      OR instr(lower(u.name), lower(?)) > 0 OR instr(a.slug, lower(?)) > 0)
    ORDER BY r.id DESC LIMIT 51 OFFSET ?`)
    .bind(spec.kind, query, query, query, query, (pageNumber - 1) * 50).all<ReleaseRow>();
  return { rows: results.slice(0, 50), next_page: results.length > 50 ? pageNumber + 1 : null };
}

export async function latest(env: Env, query: string, pageNumber: number, spec: Kind) {
  const { rows, next_page } = await latestRows(env, query, pageNumber, spec);
  return { items: rows.map(row => release(row, spec)), next_page };
}

export async function latestListings<M = MacroMetadata>(env: Env, query: string, pageNumber: number, spec: Kind = MACROS) {
  const { rows, next_page } = await latestRows(env, query, pageNumber, spec);
  return { items: rows.map(row => listing<M>(row, spec)), next_page };
}

async function versionRows(env: Env, slug: string, spec: Kind) {
  const { results } = await env.DB.prepare(`${visible} AND a.slug = ? ORDER BY r.id DESC LIMIT 50`)
    .bind(spec.kind, slug).all<ReleaseRow>();
  return results;
}

/** The newest versions, with the one asked for (or the newest); null when it isn't listed. */
export async function listedVersions<M = MacroMetadata>(env: Env, slug: string, version: string | null, spec: Kind = MACROS) {
  const history = (await versionRows(env, slug, spec)).map(row => listing<M>(row, spec));
  let selected = version ? history.find(row => row.version === version) : history[0];
  if (!selected && version) {
    const row = await exact(env, slug, version, spec);
    if (row) selected = listing<M>(row, spec);
  }
  return selected ? { history, selected } : null;
}

export async function exact(env: Env, slug: string, version: string, spec: Kind = MACROS) {
  return env.DB.prepare(`${visible} AND a.slug = ? AND r.version = ?`)
    .bind(spec.kind, slug, version).first<ReleaseRow>();
}

export function objectKey(hash: string, spec: Kind = MACROS): string {
  return `catalog/${spec.kind}/${hash}.${spec.extension}`;
}

type FileRow = Pick<ReleaseRow, "slug" | "version" | "sha256" | "byte_length">;

export async function verifiedCatalogObject(env: Env, row: FileRow, spec: Kind): Promise<R2Object | null> {
  if (row.byte_length <= 0 || row.byte_length > spec.maxBytes || !/^[a-f0-9]{64}$/.test(row.sha256)) return null;
  const object = await env.PACKS.get(objectKey(row.sha256, spec));
  if (!object || object.size !== row.byte_length) return null;
  const hash = sha256.create();
  let bytesRead = 0;
  for await (const chunk of object.body) {
    hash.update(chunk);
    bytesRead += chunk.byteLength;
  }
  const actual = bytesToHex(hash.digest());
  return bytesRead === row.byte_length && actual === row.sha256 ? object : null;
}

export async function catalogDownload(env: Env, row: FileRow, spec: Kind): Promise<Response> {
  const verified = await verifiedCatalogObject(env, row, spec);
  // Stream only the object whose size and hash we just checked.
  const object = verified && await env.PACKS.get(verified.key, { onlyIf: { etagMatches: verified.etag } });
  if (!object || !("body" in object)) {
    return json({ error: `The ${spec.noun} file failed verification: try again later or pick another version.` }, 502);
  }
  return new Response(object.body, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/octet-stream",
      "Content-Length": String(row.byte_length),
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

/** Blockloom's HTTP registry index for visible plugin releases, with every version. */
export async function pluginIndex(env: Env) {
  const { results } = await env.DB.prepare(`${visible} ORDER BY a.slug, r.id`).bind("plugin").all<ReleaseRow>();
  const packages: Record<string, Record<string, Record<string, unknown>>> = {};
  for (const row of results) {
    let metadata: { manifest?: unknown; content_hash?: unknown };
    try {
      metadata = JSON.parse(row.metadata) as { manifest?: unknown; content_hash?: unknown };
    } catch {
      continue;
    }
    if (!metadata || typeof metadata !== "object" || !metadata.manifest || typeof metadata.content_hash !== "string") continue;
    if (!PLUGIN_ID.test(row.slug) || !VERSION.test(row.version)) continue;
    (packages[row.slug] ??= {})[row.version] = {
      manifest: metadata.manifest,
      archive: `${row.slug}/versions/${row.version}/download`,
      archive_sha256: row.sha256,
      content_hash: metadata.content_hash,
    };
  }
  return { packages };
}

export async function catalogApi(req: Request, env: Env, url: URL): Promise<Response | null> {
  const path = url.pathname;
  const spec = [MACROS, MODELS, PLUGINS].find(k => path === k.api || path.startsWith(k.api + "/"));
  if (!spec) return null;
  const api = spec.api;
  const Noun = spec.noun[0].toUpperCase() + spec.noun.slice(1);
  if (req.method !== "GET") return json({ error: "Method not allowed: use GET." }, 405);
  if (path === api) {
    const { query, pageNumber } = filters(url);
    return json(await latest(env, query, pageNumber, spec));
  }
  if (spec.kind === "plugin" && path === api + "/index.json") return json(await pluginIndex(env));
  const [, slug, selection, version, file, extra] = path.slice(api.length).split("/");
  if (!slug || !validSlug(slug, spec) || extra !== undefined) {
    return json({ error: `${Noun} not found: check the listing name or search the catalog.` }, 404);
  }
  if (selection === undefined) {
    const releases = (await versionRows(env, slug, spec)).map(row => release(row, spec));
    return releases.length ? json({ latest: releases[0], versions: releases.map(r => r.version) })
      : json({ error: `${Noun} not found: check the listing name or search the catalog.` }, 404);
  }
  if (selection === "versions" && VERSION.test(version ?? "") && (file === undefined || file === "download")) {
    const row = await exact(env, slug, version, spec);
    if (row) return file ? catalogDownload(env, row, spec) : json(release(row, spec));
  }
  return json({ error: `${Noun} version not found: pick a version from the listing.` }, 404);
}

export async function macroBrowse(env: Env, user: User | null, admin: boolean, url: URL): Promise<Response> {
  const { query, pageNumber } = filters(url);
  const { items, next_page } = await latestListings(env, query, pageNumber);
  return page(tp("Community"), user, admin,
    `${catalogHeader("/macros", query)}
    ${listingResults(MACROS, {
      cards: items.map(item => listingCard(MACROS, item, [], capabilityList(item.metadata.permissions))),
      count: tn("{n} macro", "{n} macros", items.length), none: t("No macros yet."), noMatch: t("No macros match that."),
      seeAll: t("See every macro"), query, pageNumber, nextPage: next_page,
    })}
    ${admin && env.MACRO_PUBLISH_ENABLED === "true" ? `<p><a href="/admin/macros/publish">${t("Publish a macro")}</a></p>` : ""}`);
}

function blockLabel(block: MacroMetadata["preview"][number][number]): string {
  switch (block.kind) {
    case "when_ran": return t("WHEN RUN");
    case "wait": return t("Wait {duration} ms", { duration: block.milliseconds });
    case "log": return t("Log {message}", { message: block.message });
  }
}

export function macroPreview(metadata: MacroMetadata): string {
  return `<h2>${t("Block preview")}</h2>
    ${metadata.preview.map(stack => `<ol>${stack.map(block => `<li>${blockLabel(block)}</li>`).join("")}</ol>`).join("")}
    <h2>${t("What it can do")}</h2>${capabilityList(metadata.permissions)}`;
}

export async function macroPage(env: Env, user: User | null, admin: boolean, slug: string, version: string | null): Promise<Response> {
  if (!SLUG.test(slug) || slug.length > 64 || (version !== null && !VERSION.test(version))) {
    return message(user, admin, tp("Not found"), tp("That macro version doesn't exist."), 404);
  }
  const found = await listedVersions(env, slug, version);
  if (!found) return message(user, admin, tp("Not found"), tp("That macro version doesn't exist."), 404);
  const { history, selected } = found;
  return page(selected.metadata.name, user, admin, `${listingHeader(MACROS, t("All macros"), selected, history[0] ?? selected, [])}
    <p class="hint">${t("Runs when you choose Run in Blockwork. No external apps, devices or settings required.")}</p>
    ${macroPreview(selected.metadata)}
    <h2>${t("Details")}</h2>${factRows(fileRows(selected))}
    ${versionList(MACROS, history, selected)}`);
}
