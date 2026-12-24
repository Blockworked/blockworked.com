// Blockloom plugin listings: package validation, metadata and browse pages.

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { User } from "./auth.ts";
import { catalogHeader } from "./browse.ts";
import { factRows, fileRows, listingCard, listingHeader, listingResults, versionList } from "./catalog-ui.ts";
import { filters, latestListings, listedVersions, PLUGIN_ID, PLUGINS, validSlug, VERSION } from "./catalog.ts";
import type { Env } from "./index.ts";
import { t, tn, tp } from "./i18n.ts";
import { esc, message, page } from "./pages.ts";

export type PluginTier = "declarative" | "portable" | "native" | "adapter";

export interface PluginMetadata {
  name: string;
  description: string;
  license: string;
  tier: PluginTier;
  capabilities: string[];
  categories: string[];
  homepage?: string;
  repository?: string;
  manifest: Record<string, unknown>;
  content_hash: string;
  archive_sha256: string;
  file_count: number;
  contribution_count: number;
}

const MAX_MANIFEST_BYTES = 512 * 1024;
const MAX_MANIFEST_COMPRESSED = 2 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 512 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 20_000;
const MAX_FILES = 20_000;
const MAX_CATEGORIES = 8;
const TIERS: readonly PluginTier[] = ["declarative", "portable", "native", "adapter"];
const CAPABILITIES = [
  "project-storage", "network", "external-files", "subprocess",
  "native-execution", "trusted-editor", "gpu-compute",
] as const;
const HASH = /^[a-f0-9]{64}$/;

type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : null;
}

function safePackagePath(path: string): boolean {
  if (!path || path.length > 512 || path.startsWith("/") || path.includes("\\") || path.includes(":")) return false;
  if (/[\x00-\x1f\x7f]/.test(path)) return false;
  return path.split("/").every(part => part !== "" && part !== "." && part !== "..");
}

function textField(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) return null;
  return value.trim();
}

function descriptionField(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) return null;
  return value.trim();
}

function categoriesField(value: unknown): string[] | null {
  if (value === null || value === undefined) return [];
  if (typeof value !== "string") return null;
  const parts = value.split(",").map(part => part.trim()).filter(Boolean);
  if (parts.length > MAX_CATEGORIES) return null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    if (part.length > 40 || !/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u.test(part)) return null;
    const folded = part.normalize("NFKD").toLowerCase();
    if (seen.has(folded)) return null;
    seen.add(folded);
    out.push(part);
  }
  return out;
}

function urlField(value: unknown): string | undefined | null {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > 300 || /[\x00-\x1f\x7f]/.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return null;
    return trimmed;
  } catch {
    return null;
  }
}

function formValue(form: FormData, key: string): string | undefined | null {
  const value = form.get(key);
  if (value === null) return undefined;
  return typeof value === "string" ? value : null;
}

function byteCompare(a: string, b: string, encoder: TextEncoder): number {
  const left = encoder.encode(a), right = encoder.encode(b);
  const shared = Math.min(left.length, right.length);
  for (let i = 0; i < shared; i++) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return left.length - right.length;
}

/** The package content hash Blockloom records: manifest bytes and every declared file hash. */
export function contentHash(manifestBytes: Uint8Array, files: Record<string, string>): string {
  const encoder = new TextEncoder();
  const hasher = sha256.create();
  const manifestHasher = sha256.create();
  manifestHasher.update(manifestBytes);
  hasher.update(encoder.encode("plugin.json\0"));
  hasher.update(encoder.encode(bytesToHex(manifestHasher.digest())));
  for (const path of Object.keys(files).sort((a, b) => byteCompare(a, b, encoder))) {
    hasher.update(encoder.encode("\n"));
    hasher.update(encoder.encode(path));
    hasher.update(encoder.encode("\0"));
    hasher.update(encoder.encode(files[path]));
  }
  return bytesToHex(hasher.digest());
}

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
}

function u16(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function u32(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

/** Reads the central directory and checks every entry's local header and path. */
function parseZip(bytes: Uint8Array): { entries: ZipEntry[]; cdOffset: number } | null {
  if (bytes.length < 22) return null;
  let eocd = -1;
  const stop = Math.max(0, bytes.length - 22 - 0xffff);
  for (let i = bytes.length - 22; i >= stop; i--) {
    if (u32(bytes, i) !== 0x06054b50) continue;
    const commentLength = u16(bytes, i + 20);
    if (i + 22 + commentLength === bytes.length) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const disk = u16(bytes, eocd + 4), cdDisk = u16(bytes, eocd + 6);
  const entriesDisk = u16(bytes, eocd + 8), entriesTotal = u16(bytes, eocd + 10);
  const cdSize = u32(bytes, eocd + 12), cdOffset = u32(bytes, eocd + 16);
  if (disk !== 0 || cdDisk !== 0 || entriesDisk !== entriesTotal) return null;
  if (entriesTotal === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) return null;
  if (entriesTotal > MAX_ZIP_ENTRIES) return null;
  if (cdOffset + cdSize > eocd) return null;

  const entries: ZipEntry[] = [];
  const names = new Set<string>();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let totalUncompressed = 0;
  let cursor = cdOffset;
  const end = cdOffset + cdSize;
  for (let i = 0; i < entriesTotal; i++) {
    if (cursor + 46 > end || u32(bytes, cursor) !== 0x02014b50) return null;
    const flags = u16(bytes, cursor + 8);
    const method = u16(bytes, cursor + 10);
    const compressedSize = u32(bytes, cursor + 20);
    const uncompressedSize = u32(bytes, cursor + 24);
    const nameLength = u16(bytes, cursor + 28);
    const extraLength = u16(bytes, cursor + 30);
    const commentLength = u16(bytes, cursor + 32);
    const localOffset = u32(bytes, cursor + 42);
    const next = cursor + 46 + nameLength + extraLength + commentLength;
    if (next > end) return null;
    if (flags & 1) return null;
    if (method !== 0 && method !== 8) return null;
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) return null;
    let name: string;
    try {
      name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    } catch {
      return null;
    }
    const isDirectory = name.endsWith("/");
    const cleanName = isDirectory ? name.slice(0, -1) : name;
    if (!safePackagePath(cleanName)) return null;
    if (names.has(name)) return null;
    names.add(name);
    const unpacked = isDirectory ? 0 : uncompressedSize;
    if (unpacked > MAX_UNPACKED_BYTES || compressedSize > bytes.length) return null;
    totalUncompressed += unpacked;
    if (totalUncompressed > MAX_UNPACKED_BYTES) return null;
    entries.push({ name, method, compressedSize, uncompressedSize, localOffset });
    cursor = next;
  }
  if (cursor !== end) return null;

  for (const entry of entries) {
    if (entry.localOffset + 30 > cdOffset || u32(bytes, entry.localOffset) !== 0x04034b50) return null;
    const localFlags = u16(bytes, entry.localOffset + 6);
    const localMethod = u16(bytes, entry.localOffset + 8);
    if (localFlags & 1 || localMethod !== entry.method) return null;
    const nameLength = u16(bytes, entry.localOffset + 26);
    const extraLength = u16(bytes, entry.localOffset + 28);
    const dataStart = entry.localOffset + 30 + nameLength + extraLength;
    if (dataStart > cdOffset || dataStart + entry.compressedSize > cdOffset) return null;
    let localName: string;
    try {
      localName = decoder.decode(bytes.subarray(entry.localOffset + 30, entry.localOffset + 30 + nameLength));
    } catch {
      return null;
    }
    if (localName !== entry.name) return null;
  }
  return { entries, cdOffset };
}

async function inflateRaw(input: Uint8Array, limit: number): Promise<Uint8Array | null> {
  try {
    const body = new Response(input).body;
    if (!body) return null;
    const reader = body.pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  } catch {
    return null;
  }
}

/** Extracts the root plugin.json bytes from a plugin zip, or null when the archive is unusable. */
async function extractManifest(bytes: Uint8Array): Promise<Uint8Array | null> {
  const zip = parseZip(bytes);
  if (!zip) return null;
  const entry = zip.entries.find(candidate => candidate.name === "plugin.json");
  if (!entry || entry.name.endsWith("/")) return null;
  if (entry.uncompressedSize > MAX_MANIFEST_BYTES || entry.compressedSize > MAX_MANIFEST_COMPRESSED) return null;
  const header = entry.localOffset;
  const dataStart = header + 30 + u16(bytes, header + 26) + u16(bytes, header + 28);
  const compressed = bytes.subarray(dataStart, dataStart + entry.compressedSize);
  let raw: Uint8Array | null;
  if (entry.method === 0) {
    if (entry.compressedSize !== entry.uncompressedSize) return null;
    raw = compressed.slice();
  } else {
    raw = await inflateRaw(compressed, MAX_MANIFEST_BYTES);
    if (!raw || raw.byteLength !== entry.uncompressedSize) return null;
  }
  return raw && raw.byteLength <= MAX_MANIFEST_BYTES ? raw : null;
}

/** Validates a plugin upload's archive, manifest and form fields; null if anything is unusable. */
export async function inspectPlugin(bytes: Uint8Array, slug: string, version: string, form: FormData): Promise<PluginMetadata | null> {
  const raw = await extractManifest(bytes);
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw));
  } catch {
    return null;
  }
  const manifest = object(value);
  if (!manifest || manifest.format !== 1) return null;
  if (typeof manifest.id !== "string" || manifest.id !== slug || !PLUGIN_ID.test(manifest.id)) return null;
  if (typeof manifest.version !== "string" || manifest.version !== version || !VERSION.test(manifest.version)) return null;

  const name = textField(manifest.name, 80);
  if (!name) return null;
  const manifestDescription = manifest.description === undefined ? "" : descriptionField(manifest.description, 1000);
  if (manifestDescription === null) return null;
  const license = textField(manifest.license, 120);
  if (!license) return null;

  let tier: PluginTier = "declarative";
  if (manifest.tier !== undefined) {
    if (typeof manifest.tier !== "string" || !TIERS.includes(manifest.tier as PluginTier)) return null;
    tier = manifest.tier as PluginTier;
  }

  let capabilities: string[] = [];
  if (manifest.capabilities !== undefined) {
    if (!Array.isArray(manifest.capabilities) || manifest.capabilities.length > 32) return null;
    const seen = new Set<string>();
    for (const capability of manifest.capabilities) {
      if (typeof capability !== "string" || !(CAPABILITIES as readonly string[]).includes(capability)) return null;
      seen.add(capability);
    }
    capabilities = [...seen];
  }

  let files: Record<string, string> = {};
  if (manifest.files !== undefined) {
    const table = object(manifest.files);
    if (!table) return null;
    const entries = Object.entries(table);
    if (entries.length > MAX_FILES) return null;
    const checked: Record<string, string> = {};
    for (const [path, hash] of entries) {
      if (!safePackagePath(path) || path === "plugin.json" || typeof hash !== "string" || !HASH.test(hash)) return null;
      checked[path] = hash;
    }
    files = checked;
  }

  const formName = formValue(form, "name");
  if (formName === null || (formName !== undefined && formName.length > 80)) return null;
  const formDescription = formValue(form, "description");
  if (formDescription === null || (formDescription !== undefined && formDescription.length > 1000)) return null;
  const formLicense = formValue(form, "license");
  if (formLicense === null || (formLicense !== undefined && formLicense.length > 120)) return null;
  const categories = categoriesField(formValue(form, "categories"));
  if (!categories) return null;
  const homepage = urlField(formValue(form, "homepage"));
  if (homepage === null) return null;
  const repository = urlField(formValue(form, "repository"));
  if (repository === null) return null;

  const description = manifestDescription || (typeof formDescription === "string" ? formDescription.trim() : "");
  const metadata: PluginMetadata = {
    name,
    description,
    license,
    tier,
    capabilities,
    categories,
    manifest,
    content_hash: contentHash(raw, files),
    archive_sha256: "",
    file_count: Object.keys(files).length,
    contribution_count: Array.isArray(manifest.contributions) ? manifest.contributions.length : 0,
  };
  if (homepage) metadata.homepage = homepage;
  if (repository) metadata.repository = repository;
  return metadata;
}

/** What each kind of plugin is called, and what that means for whoever installs it. */
function tierLabel(tier: PluginTier): [name: string, meaning: string] {
  switch (tier) {
    case "declarative": return [t("No-code plugin"), t("only data and settings, no code of its own")];
    case "portable": return [t("Sandboxed plugin"), t("its code runs apart from the engine, with limits")];
    case "native": return [t("Native plugin"), t("runs with full access to your computer")];
    case "adapter": return [t("Engine plugin"), t("built into the project's runtime, with full access to your computer")];
  }
}

// In plain words, riskiest first, like Blockwork's own table for packs.
const CAPABILITY_LABELS: Record<(typeof CAPABILITIES)[number], [label: string, risky: boolean]> = {
  "native-execution": [tp("Runs native code outside the sandbox"), true],
  "trusted-editor": [tp("Runs its own code in the editor"), true],
  subprocess: [tp("Runs other programs"), true],
  "external-files": [tp("Uses files outside the project"), true],
  network: [tp("Goes online"), true],
  "project-storage": [tp("Saves data and reads files in the project"), false],
  "gpu-compute": [tp("Runs calculations on the GPU"), false],
};

function pluginCapabilities(declared: string[]): string {
  if (!declared.length) return `<p class="muted">${t("Doesn't need any permissions.")}</p>`;
  const items = Object.entries(CAPABILITY_LABELS).filter(([kind]) => declared.includes(kind))
    .map(([, [label, risky]]) => `<li${risky ? ' class="risky"' : ""}>${esc(tp(label))}</li>`);
  return `<ul class="caps">${items.join("")}</ul>`;
}

export function pluginDetails(metadata: PluginMetadata, file: { byte_length: number; sha256: string } | null = null): string {
  const [tier, meaning] = tierLabel(metadata.tier);
  const link = (url: string | undefined) => url ? `<a href="${esc(url)}" rel="noopener" target="_blank">${esc(url.replace(/^https?:\/\/|\/$/g, ""))}</a>` : "";
  return `<h2>${t("What it can do")}</h2>${pluginCapabilities(metadata.capabilities)}
    <h2>${t("Details")}</h2>${factRows([
      [t("Type"), `${tier}, ${meaning}`],
      [t("Categories"), (metadata.categories ?? []).map(esc).join(", ")],
      [t("License"), esc(metadata.license)],
      [t("Homepage"), link(metadata.homepage)],
      [t("Repository"), link(metadata.repository)],
      [t("Contents"), tn("{n} file", "{n} files", metadata.file_count)],
      ...(file ? fileRows(file) : []),
    ])}`;
}

export async function pluginBrowse(env: Env, user: User | null, admin: boolean, url: URL): Promise<Response> {
  const { query, pageNumber } = filters(url);
  const { items, next_page } = await latestListings<PluginMetadata>(env, query, pageNumber, PLUGINS);
  return page(tp("Community"), user, admin,
    `${catalogHeader("/plugins", query)}
    ${listingResults(PLUGINS, {
      cards: items.map(item => listingCard(PLUGINS, item,
        [tierLabel(item.metadata.tier)[0], (item.metadata.categories ?? []).map(esc).join(", ")],
        pluginCapabilities(item.metadata.capabilities))),
      count: tn("{n} plugin", "{n} plugins", items.length), none: t("No plugins yet."), noMatch: t("No plugins match that."),
      seeAll: t("See every plugin"), query, pageNumber, nextPage: next_page,
    })}
    ${admin && env.PLUGIN_PUBLISH_ENABLED === "true" ? `<p><a href="/admin/plugins/publish">${t("Publish a plugin")}</a></p>` : ""}`);
}

export async function pluginPage(env: Env, user: User | null, admin: boolean, slug: string, version: string | null): Promise<Response> {
  if (!validSlug(slug, PLUGINS) || (version !== null && !VERSION.test(version))) {
    return message(user, admin, tp("Not found"), tp("That plugin version doesn't exist."), 404);
  }
  const found = await listedVersions<PluginMetadata>(env, slug, version, PLUGINS);
  if (!found) return message(user, admin, tp("Not found"), tp("That plugin version doesn't exist."), 404);
  const { history, selected } = found;
  return page(selected.metadata.name, user, admin, `${listingHeader(PLUGINS, t("All plugins"), selected, history[0] ?? selected, [tierLabel(selected.metadata.tier)[0]])}
    <p class="hint">${t("To add it, open your project in Blockloom and find it in the Plugins panel.")}</p>
    ${pluginDetails(selected.metadata, selected)}
    ${versionList(PLUGINS, history, selected)}`);
}
