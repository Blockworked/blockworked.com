import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { deflateRawSync } from "node:zlib";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[i] = c >>> 0;
}
function crc32(bytes: Buffer): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(entries: { name: string; data: Buffer }[], method: 0 | 8 = 0): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const compressed = method === 8 ? deflateRawSync(entry.data) : entry.data;
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.byteLength, 18);
    local.writeUInt32LE(entry.data.byteLength, 22);
    local.writeUInt16LE(name.byteLength, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, compressed);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x0800, 8);
    header.writeUInt16LE(method, 10);
    header.writeUInt16LE(0, 12);
    header.writeUInt16LE(0, 14);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(compressed.byteLength, 20);
    header.writeUInt32LE(entry.data.byteLength, 24);
    header.writeUInt16LE(name.byteLength, 28);
    header.writeUInt16LE(0, 30);
    header.writeUInt16LE(0, 32);
    header.writeUInt16LE(0, 34);
    header.writeUInt16LE(0, 36);
    header.writeUInt32LE(0, 38);
    header.writeUInt32LE(offset, 42);
    central.push(header, name);
    offset += 30 + name.byteLength + compressed.byteLength;
  }
  const centralBytes = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBytes.byteLength, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBytes, eocd]);
}

function contentHash(manifestBytes: Buffer, files: Record<string, string>): string {
  const hash = createHash("sha256");
  hash.update("plugin.json\0");
  hash.update(sha256(manifestBytes));
  for (const path of Object.keys(files).sort()) {
    hash.update(`\n${path}\0${files[path]}`);
  }
  return hash.digest("hex");
}

function fixturePackage(options: {
  id?: string;
  version?: string;
  name?: string;
  description?: string;
  license?: string;
  tier?: string | null;
  capabilities?: unknown;
  manifest?: Record<string, unknown>;
  schema?: string;
  method?: 0 | 8;
  extraEntries?: { name: string; data: Buffer }[];
} = {}) {
  const schema = Buffer.from(options.schema ?? '{"components":[]}');
  const files = { "schemas/main.json": sha256(schema) };
  const manifest: Record<string, unknown> = {
    format: 1,
    id: options.id ?? "com.example.voxel",
    name: options.name ?? "Voxel tools <beta>",
    version: options.version ?? "1.0.0",
    description: options.description ?? "Places voxels <fast>",
    license: options.license ?? "MIT",
    tier: options.tier === null ? undefined : options.tier ?? "declarative",
    capabilities: options.capabilities ?? ["project-storage", "network"],
    engine: ">=0.0.1",
    contributions: ["schemas/main.json"],
    files,
    ...options.manifest,
  };
  if (manifest.tier === undefined) delete manifest.tier;
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2));
  const bytes = zip([
    { name: "plugin.json", data: manifestBytes },
    { name: "schemas/main.json", data: schema },
    ...(options.extraEntries ?? []),
  ], options.method ?? 0);
  return { manifest, manifestBytes, schema, files, bytes };
}

test("plugin catalog publish, browse, index and review through the registry API", { timeout: 120_000 }, async t => {
  const build = mkdtempSync(join(tmpdir(), "community-plugin-catalog-"));
  let mf: Miniflare | undefined;
  try {
    const compile = spawnSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "deploy", "--dry-run", "--outdir", build],
      { encoding: "utf8", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
    assert.equal(compile.status, 0, compile.stdout + compile.stderr);
    const opts = {
      rootPath: build, modulesRoot: build, modules: [{ type: "ESModule", path: join(build, "index.js") }],
      compatibilityDate: "2026-10-01", compatibilityFlags: ["nodejs_als"],
      d1Databases: ["DB"], r2Buckets: ["PACKS"],
      bindings: {
        SITE_URL: "http://localhost", ADMINS: "local:staff,local:staff2", LIBRARY_NAME: "Fixture library",
        MACRO_PUBLISH_ENABLED: "true", MODEL_PUBLISH_ENABLED: "true", PLUGIN_PUBLISH_ENABLED: "true",
        PLUGIN_DEPLOY_TOKEN: "fixture-deploy-token-123456",
      },
      outboundService: () => new Response("Unexpected outbound request", { status: 502 }),
    };
    mf = new Miniflare(convertV4MiniflareOptions(opts));
    const ready = await mf.ready;
    const origin = `http://127.0.0.1:${ready.port}`;
    await mf.setOptions(convertV4MiniflareOptions({ ...opts, port: Number(ready.port), bindings: { ...opts.bindings, SITE_URL: origin } }));
    const db = await mf.getD1Database("DB");
    for (const file of readdirSync("migrations").filter(file => file.endsWith(".sql")).sort()) {
      let statement = "", trigger = false;
      for (const line of readFileSync(join("migrations", file), "utf8").replace(/--[^\n]*/g, "").split("\n")) {
        if (/^\s*CREATE TRIGGER\b/i.test(line)) trigger = true;
        statement += line + "\n";
        if (line.trim().endsWith(";") && (!trigger || /^\s*END;\s*$/i.test(line))) {
          await db.prepare(statement.trim()).run();
          statement = "";
          trigger = false;
        }
      }
      assert.equal(statement.trim(), "");
    }
    const now = Date.now();
    for (const [id, name, publicId] of [["staff", "Fixture staff", "staff"], ["staff2", "Other staff", "other_staff"], ["member", "Fixture member", "fixture_member"], ["other", "Other member", "other_member"]]) {
      await db.prepare("INSERT INTO users (id, name, public_id, created_at) VALUES (?, ?, ?, ?)").bind(`local:${id}`, name, publicId, now - 7 * 86400_000).run();
      await db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
        .bind(sha256(`fixture-${id}`), `local:${id}`, now + 60_000).run();
    }
    await db.prepare("INSERT INTO users (id, name, public_id, created_at) VALUES ('blockwork:team', 'Blockworked', 'blockworked', ?)")
      .bind(now - 30 * 86400_000).run();
    const get = (path: string) => mf!.dispatchFetch(origin + path);
    const session = (id: string) => ({ Cookie: `session=fixture-${id}` });
    const send = async (path: string, form: FormData, headers: Record<string, string>) => {
      const encoded = new Request(origin, { method: "POST", body: form });
      return mf!.dispatchFetch(origin + path, {
        method: "POST", body: await encoded.arrayBuffer(), redirect: "manual",
        headers: { ...headers, "Content-Type": encoded.headers.get("Content-Type")! },
      });
    };
    const main = async (path: string, id = "staff") => {
      const response = await mf!.dispatchFetch(origin + path, { headers: session(id) });
      return (await response.text()).split("<main>")[1].split("</main>")[0];
    };
    const postPlugin = (bytes: Buffer, fields: Record<string, string> = {}, options: { cookie?: string; route?: string; origin?: string } = {}) => {
      const form = new FormData();
      const values = {
        slug: "com.example.voxel", version: "1.0.0", name: "Voxel tools <beta>",
        description: "Places voxels <fast>", license: "MIT", categories: "world, voxel tools",
        homepage: "https://example.com/voxel", repository: "https://github.com/example/voxel",
        ...fields,
      };
      for (const [key, value] of Object.entries(values)) if (value !== undefined) form.append(key, value);
      form.append("plugin", new Blob([bytes]), "plugin.zip");
      const path = options.route ?? "/admin/plugins/publish";
      return send(path, form, { ...session(options.cookie ?? "staff"), Origin: options.origin ?? origin });
    };

    // Every catalog section shows the shared tab strip.
    for (const path of ["/", "/macros", "/models", "/plugins"]) {
      const html = await (await get(path + "?q=fixture")).text();
      const tabs = html.match(/<nav class="catalog-tabs"[^>]*>(.*?)<\/nav>\s*<form[^>]*role="search">/)?.[1];
      assert.ok(tabs, `Catalog tabs must sit immediately above search for ${path}`);
      assert.ok(tabs.includes(`href="${path}" aria-current="page"`));
      assert.ok(tabs.includes('href="/plugins"'));
    }

    const first = fixturePackage();
    const firstHash = contentHash(first.manifestBytes, first.files);
    assert.equal((await postPlugin(first.bytes, {}, { cookie: "member" })).status, 404);
    assert.equal((await postPlugin(first.bytes, {}, { origin: "https://elsewhere.invalid" })).status, 403);
    assert.equal((await postPlugin(Buffer.from("not a zip"))).status, 400);
    assert.equal((await postPlugin(zip([{ name: "../evil.txt", data: Buffer.from("x") }, { name: "plugin.json", data: first.manifestBytes }]))).status, 400);
    assert.equal((await postPlugin(fixturePackage({ manifest: { format: 2 } }).bytes)).status, 400);
    assert.equal((await postPlugin(fixturePackage({ id: "com.example.other" }).bytes)).status, 400);
    assert.equal((await postPlugin(fixturePackage({ version: "1.0.1" }).bytes)).status, 400);
    assert.equal((await postPlugin(fixturePackage({ tier: "engine" }).bytes)).status, 400);
    assert.equal((await postPlugin(fixturePackage({ capabilities: ["network", "root"] }).bytes)).status, 400);
    assert.equal((await postPlugin(fixturePackage({ manifest: { files: { "schemas/main.json": "abc" } } }).bytes)).status, 400);
    assert.equal((await postPlugin(fixturePackage({ manifest: { id: "voxel" } }).bytes, { slug: "voxel" })).status, 400);

    const published = await postPlugin(first.bytes);
    assert.equal(published.status, 303, (await published.text()).match(/<main>.*<\/main>/)?.[0]);
    assert.equal(published.headers.get("Location"), "/plugins/com.example.voxel?version=1.0.0");
    assert.equal((await postPlugin(first.bytes)).status, 409);

    const pluginsApi = "/api/catalog/v1/plugins";
    const release = await (await get(pluginsApi + "/com.example.voxel/versions/1.0.0")).json();
    assert.equal(release.kind, "plugin");
    assert.equal(release.slug, "com.example.voxel");
    assert.equal(release.version, "1.0.0");
    assert.equal(release.sha256, sha256(first.bytes));
    assert.equal(release.byte_length, first.bytes.byteLength);
    assert.deepEqual(release.publisher, { name: "Fixture staff", id: "staff" });
    assert.deepEqual(release.metadata, {
      name: "Voxel tools <beta>",
      description: "Places voxels <fast>",
      license: "MIT",
      tier: "declarative",
      capabilities: ["project-storage", "network"],
      categories: ["world", "voxel tools"],
      homepage: "https://example.com/voxel",
      repository: "https://github.com/example/voxel",
      manifest: first.manifest,
      content_hash: firstHash,
      archive_sha256: sha256(first.bytes),
      file_count: 1,
      contribution_count: 1,
    });
    const detail = await (await get(pluginsApi + "/com.example.voxel")).json();
    assert.deepEqual(detail, { latest: release, versions: ["1.0.0"] });
    assert.deepEqual((await (await get(pluginsApi + "?q=voxel")).json()).items, [release]);
    assert.deepEqual((await (await get(pluginsApi + "?q=absent")).json()).items, []);
    assert.equal((await get(pluginsApi + "/voxel")).status, 404);

    const download = await get(pluginsApi + "/com.example.voxel/versions/1.0.0/download");
    assert.equal(download.status, 200);
    assert.match(download.headers.get("Content-Disposition") ?? "", /com\.example\.voxel-1\.0\.0\.zip/);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), first.bytes);

    const registry = await (await get(pluginsApi + "/index.json")).json();
    assert.deepEqual(registry, {
      packages: {
        "com.example.voxel": {
          "1.0.0": {
            manifest: first.manifest,
            archive: "com.example.voxel/versions/1.0.0/download",
            archive_sha256: sha256(first.bytes),
            content_hash: firstHash,
          },
        },
      },
    });
    assert.deepEqual(Buffer.from(await (await get(pluginsApi + "/" + registry.packages["com.example.voxel"]["1.0.0"].archive)).arrayBuffer()), first.bytes);

    const listHtml = await (await get("/plugins")).text();
    assert.match(listHtml, /href="\/plugins\/com\.example\.voxel"/);
    assert.match(listHtml, /Voxel tools &#60;beta&#62;/);
    // Listed like block packs: a card with a byline, plain permissions and a count.
    assert.match(listHtml, /<article class="card pack">/);
    assert.match(listHtml, /by <a class="author" href="\/authors\/staff">Fixture staff<\/a>/);
    assert.match(listHtml, /<li class="risky">Goes online<\/li>/);
    assert.match(listHtml, /<span>1 plugin<\/span>/);
    const pageHtml = await main("/plugins/com.example.voxel");
    assert.match(pageHtml, /Voxel tools &#60;beta&#62;/);
    assert.match(pageHtml, /Places voxels &#60;fast&#62;/);
    assert.match(pageHtml, /Fixture staff/);
    assert.match(pageHtml, /No-code plugin/);
    assert.match(pageHtml, /Saves data and reads files in the project/);
    assert.doesNotMatch(pageHtml, /project-storage/);
    assert.match(pageHtml, /MIT/);
    assert.match(pageHtml, /Plugins panel/);
    assert.match(pageHtml, /versions\/1\.0\.0\/download/);
    assert.ok(!pageHtml.includes("<beta>"));

    // A deflated second version extracts plugin.json and stays in the registry index.
    const second = fixturePackage({ version: "1.1.0", schema: '{"components":["voxel"]}', method: 8 });
    const secondHash = contentHash(second.manifestBytes, second.files);
    assert.equal((await postPlugin(second.bytes, { version: "1.1.0" })).status, 303);
    const detailTwo = await (await get(pluginsApi + "/com.example.voxel")).json();
    assert.deepEqual(detailTwo.versions, ["1.1.0", "1.0.0"]);
    assert.equal(detailTwo.latest.metadata.content_hash, secondHash);
    assert.deepEqual(Buffer.from(await (await get(pluginsApi + "/com.example.voxel/versions/1.1.0/download")).arrayBuffer()), second.bytes);
    const registryTwo = await (await get(pluginsApi + "/index.json")).json();
    assert.deepEqual(Object.keys(registryTwo.packages["com.example.voxel"]).sort(), ["1.0.0", "1.1.0"]);
    assert.equal(registryTwo.packages["com.example.voxel"]["1.1.0"].archive, "com.example.voxel/versions/1.1.0/download");
    assert.equal(registryTwo.packages["com.example.voxel"]["1.1.0"].archive_sha256, sha256(second.bytes));
    assert.equal(registryTwo.packages["com.example.voxel"]["1.1.0"].content_hash, secondHash);
    assert.equal((await (await get(pluginsApi + "?q=voxel")).json()).items[0].version, "1.1.0");

    await t.test("members submit plugins for review, with visibility and withdrawal checks", async () => {
      const notes = fixturePackage({
        id: "com.example.notes", version: "1.0.0", name: "Notes <panel>", description: "Adds a notes panel",
        license: "Apache-2.0", tier: "portable", capabilities: ["project-storage"], schema: '{"components":["note"]}',
        manifest: { abi: 1, sdk: "^0.1", runtime: { portable: { module: "portable/notes.wasm" } } },
      });
      const notesHash = contentHash(notes.manifestBytes, notes.files);
      assert.match(await main("/submit", "member"), /href="\/submit\/plugin"/);
      assert.match(await main("/submit/plugin", "member"), /Submit for review/);
      assert.equal((await postPlugin(notes.bytes, {
        slug: "com.example.notes", version: "1.0.0", name: "Notes <panel>", description: "Adds a notes panel",
        license: "Apache-2.0", categories: "", homepage: "", repository: "",
      }, { cookie: "member", route: "/submit/plugin", origin: "https://elsewhere.invalid" })).status, 403);
      const accepted = await postPlugin(notes.bytes, {
        slug: "com.example.notes", version: "1.0.0", name: "Notes <panel>", description: "Adds a notes panel",
        license: "Apache-2.0", categories: "", homepage: "", repository: "",
      }, { cookie: "member", route: "/submit/plugin" });
      assert.equal(accepted.status, 303, accepted.status === 303 ? "" : await accepted.text());
      assert.equal(accepted.headers.get("Location"), "/me");
      assert.equal((await postPlugin(notes.bytes, {
        slug: "com.example.notes", version: "1.0.0", name: "Notes <panel>", description: "Adds a notes panel",
        license: "Apache-2.0", categories: "", homepage: "", repository: "",
      }, { cookie: "member", route: "/submit/plugin" })).status, 409);

      assert.equal((await get(pluginsApi + "/com.example.notes")).status, 404);
      assert.equal((await get(pluginsApi + "/com.example.notes/versions/1.0.0/download")).status, 404);
      assert.equal((await get("/plugins/com.example.notes")).status, 404);
      const hiddenIndex = await (await get(pluginsApi + "/index.json")).json();
      assert.equal(hiddenIndex.packages["com.example.notes"], undefined);

      const row = await db.prepare("SELECT id FROM catalog_submissions WHERE kind = 'plugin' AND slug = 'com.example.notes' AND submitted_by = 'local:member' ORDER BY id DESC LIMIT 1")
        .first<{ id: number }>();
      assert.ok(row);
      const review = `/admin/catalog/submissions/${row.id}`;
      assert.match(await main("/admin"), new RegExp(review));
      assert.match(await main("/me", "member"), /Waiting for review/);
      assert.match(await main("/me", "member"), /Plugin/);
      assert.doesNotMatch(await main("/me", "other"), /Notes &#60;panel&#62;|Waiting for review/);
      const reviewHtml = await main(review);
      assert.match(reviewHtml, /Notes &#60;panel&#62;/);
      assert.match(reviewHtml, /Sandboxed plugin/);
      assert.match(reviewHtml, /Saves data and reads files in the project/);
      assert.match(reviewHtml, /Apache-2\.0/);
      const reviewedFile = await mf!.dispatchFetch(origin + review + "/file", { headers: session("staff") });
      assert.equal(reviewedFile.status, 200);
      assert.deepEqual(Buffer.from(await reviewedFile.arrayBuffer()), notes.bytes);
      assert.equal((await mf!.dispatchFetch(origin + review + "/file", { headers: session("member") })).status, 404);
      const decide = (action: string, reason = "") => {
        const form = new URLSearchParams({ action, reason });
        return mf!.dispatchFetch(origin + review, { method: "POST", body: form, headers: { ...session("staff"), Origin: origin }, redirect: "manual" });
      };
      assert.equal((await decide("approve")).status, 303);

      const approved = await (await get(pluginsApi + "/com.example.notes/versions/1.0.0")).json();
      assert.equal(approved.metadata.tier, "portable");
      assert.deepEqual(approved.metadata.capabilities, ["project-storage"]);
      assert.deepEqual(approved.metadata.categories, []);
      assert.equal(approved.metadata.content_hash, notesHash);
      assert.equal(approved.metadata.manifest.tier, "portable");
      const indexWithNotes = await (await get(pluginsApi + "/index.json")).json();
      assert.equal(indexWithNotes.packages["com.example.notes"]["1.0.0"].content_hash, notesHash);
      assert.equal(indexWithNotes.packages["com.example.notes"]["1.0.0"].archive, "com.example.notes/versions/1.0.0/download");
      assert.equal((await (await get("/plugins/com.example.notes")).text()).includes("Notes &#60;panel&#62;"), true);
      assert.match(await main("/me", "member"), /Approved/);
      assert.match(await main("/me", "member"), /href="\/plugins\/com\.example\.notes\?version=1\.0\.0"/);

      await db.prepare("UPDATE users SET shadowbanned = 1 WHERE id = 'local:member'").run();
      assert.equal((await get(pluginsApi + "/com.example.notes")).status, 404);
      assert.equal((await get("/plugins/com.example.notes")).status, 404);
      assert.equal((await (await get(pluginsApi + "/index.json")).json()).packages["com.example.notes"], undefined);
      await db.prepare("UPDATE users SET shadowbanned = 0, deactivated_at = ? WHERE id = 'local:member'").bind(now).run();
      assert.equal((await get(pluginsApi + "/com.example.notes")).status, 404);
      assert.equal((await (await get(pluginsApi + "/index.json")).json()).packages["com.example.notes"], undefined);
      await db.prepare("UPDATE users SET deactivated_at = 0 WHERE id = 'local:member'").run();
      assert.equal((await get(pluginsApi + "/com.example.notes")).status, 200);

      await db.prepare("UPDATE catalog_artifacts SET listed = 0 WHERE kind = 'plugin' AND slug = 'com.example.voxel'").run();
      assert.equal((await get(pluginsApi + "/com.example.voxel")).status, 404);
      assert.equal((await get(pluginsApi + "/com.example.voxel/versions/1.0.0/download")).status, 404);
      assert.equal((await (await get(pluginsApi + "/index.json")).json()).packages["com.example.voxel"], undefined);
      assert.equal((await get("/plugins/com.example.voxel")).status, 404);
      await db.prepare("UPDATE catalog_artifacts SET listed = 1 WHERE kind = 'plugin' AND slug = 'com.example.voxel'").run();
      assert.equal((await get(pluginsApi + "/com.example.voxel")).status, 200);
    });

    await t.test("CI deploys official plugins with the deploy token and bumps versions for new content", async () => {
      const deploy = async (bytes: Buffer, fields: Record<string, string> = {}, token: string | null = "fixture-deploy-token-123456") => {
        const form = new FormData();
        for (const [key, value] of Object.entries({ slug: "com.blockworked.voxel", version: "0.1.0", ...fields })) form.append(key, value);
        form.append("plugin", new Blob([bytes]), "plugin.zip");
        const encoded = new Request(origin, { method: "POST", body: form });
        const headers: Record<string, string> = { "Content-Type": encoded.headers.get("Content-Type")! };
        if (token !== null) headers.Authorization = `Bearer ${token}`;
        return mf!.dispatchFetch(origin + "/api/v1/catalog/plugins", {
          method: "POST", body: await encoded.arrayBuffer(), headers,
        });
      };
      const official = fixturePackage({
        id: "com.blockworked.voxel", version: "0.1.0", name: "Voxel", description: "Official voxel plugin",
        license: "MIT", tier: "adapter", capabilities: ["project-storage", "gpu-compute"],
        schema: '{"components":["blockloom-voxel"]}',
      });
      assert.equal((await deploy(official.bytes, {}, null)).status, 401);
      assert.equal((await deploy(official.bytes, {}, "wrong-token-1234567890")).status, 401);
      assert.equal((await deploy(Buffer.from("not a zip"))).status, 400);

      const published = await deploy(official.bytes);
      const publishedText = await published.text();
      assert.equal(published.status, 201, publishedText);
      const body = JSON.parse(publishedText) as { id: string; version: string; sha256: string; content_hash: string; status: string; url: string };
      assert.deepEqual(body, {
        id: "com.blockworked.voxel", version: "0.1.0", sha256: sha256(official.bytes),
        content_hash: contentHash(official.manifestBytes, official.files), status: "published",
        url: "/plugins/com.blockworked.voxel?version=0.1.0",
      });
      const release = await (await get(`${pluginsApi}/com.blockworked.voxel/versions/0.1.0`)).json();
      assert.deepEqual(release.publisher, { name: "Blockworked", id: "blockworked" });
      assert.equal(release.metadata.content_hash, contentHash(official.manifestBytes, official.files));

      const again = await deploy(official.bytes);
      assert.equal(again.status, 200);
      assert.equal((await again.json() as { status: string }).status, "unchanged");

      const changed = fixturePackage({
        id: "com.blockworked.voxel", version: "0.1.0", name: "Voxel", description: "Changed without a bump",
        license: "MIT", tier: "adapter", capabilities: ["project-storage", "gpu-compute"],
        schema: '{"components":["changed"]}',
      });
      const conflict = await deploy(changed.bytes);
      assert.equal(conflict.status, 409);
      assert.match((await conflict.json() as { error: string }).error, /bump the version in plugin\.json/);
      assert.equal((await (await get(`${pluginsApi}/com.blockworked.voxel/versions/0.1.0`)).json()).sha256, sha256(official.bytes));

      const next = fixturePackage({
        id: "com.blockworked.voxel", version: "0.2.0", name: "Voxel", description: "Official voxel plugin",
        license: "MIT", tier: "adapter", capabilities: ["project-storage", "gpu-compute"],
        schema: '{"components":["changed"]}',
      });
      assert.equal((await deploy(next.bytes, { version: "0.2.0" })).status, 201);
      const detail = await (await get(`${pluginsApi}/com.blockworked.voxel`)).json();
      assert.deepEqual(detail.versions, ["0.2.0", "0.1.0"]);

      const third = fixturePackage({
        id: "com.blockworked.voxel", version: "0.3.0", name: "Voxel", description: "Official voxel plugin",
        license: "MIT", tier: "adapter", capabilities: ["project-storage", "gpu-compute"],
        schema: '{"components":["third"]}',
      });
      await db.prepare("UPDATE catalog_artifacts SET listed = 0 WHERE kind = 'plugin' AND slug = 'com.blockworked.voxel'").run();
      assert.equal((await deploy(third.bytes, { version: "0.3.0" })).status, 409);
      await db.prepare("UPDATE catalog_artifacts SET listed = 1 WHERE kind = 'plugin' AND slug = 'com.blockworked.voxel'").run();
    });
  } finally {
    await mf?.dispose();
    rmSync(build, { recursive: true, force: true });
  }
});
