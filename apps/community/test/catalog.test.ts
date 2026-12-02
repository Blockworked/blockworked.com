import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const fixture = readFileSync(new URL("./fixtures/community-starter.macro", import.meta.url));
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const catalog = "/api/catalog/v1/macros";
const packIndex = JSON.parse(readFileSync("index.json", "utf8"));

test("catalog publishing and exact downloads coexist with installed pack clients", { timeout: 120_000 }, async () => {
  const build = mkdtempSync(join(tmpdir(), "community-catalog-"));
  let mf: Miniflare | undefined;
  try {
    const compile = spawnSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "deploy", "--dry-run", "--outdir", build],
      { encoding: "utf8", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
    assert.equal(compile.status, 0, compile.stdout + compile.stderr);
    const opts = {
      rootPath: build, modulesRoot: build, modules: [{ type: "ESModule", path: join(build, "index.js") }],
      compatibilityDate: "2026-10-01", compatibilityFlags: ["nodejs_als"],
      d1Databases: ["DB"], r2Buckets: ["PACKS"],
      bindings: { SITE_URL: "http://localhost", ADMINS: "local:staff,local:staff2", LIBRARY_NAME: "Fixture library", MACRO_PUBLISH_ENABLED: "true", MODEL_PUBLISH_ENABLED: "true" },
      outboundService: () => new Response("Unexpected outbound request", { status: 502 }),
    };
    mf = new Miniflare(convertV4MiniflareOptions(opts));
    const ready = await mf.ready;
    const origin = `http://127.0.0.1:${ready.port}`;
    await mf.setOptions(convertV4MiniflareOptions({ ...opts, port: Number(ready.port), bindings: { ...opts.bindings, SITE_URL: origin } }));
    const db = await mf.getD1Database("DB");
    const r2 = await mf.getR2Bucket("PACKS");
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
    for (const [id, name, publicId] of [["staff", "Fixture staff", "staff"], ["staff2", "Other staff", "other_staff"], ["member", "Fixture member", "fixture_member"]]) {
      await db.prepare("INSERT INTO users (id, name, public_id, created_at) VALUES (?, ?, ?, ?)").bind(`local:${id}`, name, publicId, now).run();
      await db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
        .bind(hash(`fixture-${id}`), `local:${id}`, now + 60_000).run();
    }
    for (const pack of packIndex.packs) {
      const bytes = readFileSync(pack.url);
      const sha = hash(bytes);
      await r2.put(`packs/${sha}.json`, bytes);
      await db.prepare("INSERT INTO packs (id, owner_id, created_at) VALUES (?, 'local:staff', ?)").bind(pack.id, now).run();
      await db.prepare(`INSERT INTO versions (pack_id, sha256, name, description, version, blocks, capabilities, status, submitted_by, submitted_at)
        VALUES (?, ?, ?, ?, ?, ?, '[]', 'approved', 'local:staff', ?)`)
        .bind(pack.id, sha, pack.name, pack.description, pack.version, JSON.stringify(pack.blocks), now).run();
    }
    const get = (path: string) => mf!.dispatchFetch(origin + path);
    // Uploads go in-process: an early refusal mid-upload would otherwise reset a real socket.
    const send = async (path: string, form: FormData, headers: Record<string, string>) => {
      const encoded = new Request(origin, { method: "POST", body: form });
      return mf!.dispatchFetch(origin + path, {
        method: "POST", body: await encoded.arrayBuffer(), redirect: "manual",
        headers: { ...headers, "Content-Type": encoded.headers.get("Content-Type")! },
      });
    };
    for (const path of ["/", "/macros", "/models"]) {
      const html = await (await get(path + "?q=fixture")).text();
      const tabs = html.match(/<nav class="catalog-tabs"[^>]*>(.*?)<\/nav>\s*<form[^>]*role="search">/)?.[1];
      assert.ok(tabs, `Catalog tabs must sit immediately above search for ${path}`);
      assert.ok(tabs.includes(`href="${path}" aria-current="page"`));
      assert.equal(tabs.match(/aria-current="page"/g)?.length, 1);
      assert.match(html, /type="search" name="q" value="fixture"/);
    }
    const existingIndex = await (await get("/index.json")).text();
    assert.equal(JSON.parse(existingIndex).packs.length, packIndex.packs.length);
    const post = (bytes: Buffer, version = "1.0.0", cookie = "fixture-staff", source = origin, slug = "first-run") => {
      const form = new FormData();
      form.append("slug", slug);
      form.append("version", version);
      form.append("macro", new Blob([bytes]), "fixture.macro");
      return send("/admin/macros/publish", form, { Cookie: `session=${cookie}`, Origin: source });
    };
    assert.equal((await post(fixture, undefined, "fixture-member")).status, 404);
    assert.equal((await post(fixture, undefined, undefined, "https://elsewhere.invalid")).status, 403);
    const oversized = await post(Buffer.alloc(270_000));
    assert.equal(oversized.status, 413, (await oversized.text()).match(/<main>.*<\/main>/)?.[0]);
    assert.equal((await post(Buffer.from(fixture.toString().replace('"Started"', '"password=fixture-secret"')))).status, 400);
    assert.equal((await post(Buffer.from(fixture.toString().replace('"Started"', '"/home/fixture/private"')))).status, 400);
    assert.equal((await post(Buffer.from(fixture.toString().replace('"WhenRan"', '"WhenSystemStarts"')))).status, 400);
    assert.equal((await post(fixture, "01.0.0")).status, 400);
    const uploaded = await post(fixture);
    assert.equal(uploaded.status, 303, (await uploaded.text()).match(/<main>.*<\/main>/)?.[0]);
    assert.equal(uploaded.headers.get("Location"), "/macros/first-run?version=1.0.0");

    const first = await (await get(catalog + "/first-run/versions/1.0.0")).json();
    assert.equal(first.sha256, hash(fixture));
    assert.equal(first.byte_length, fixture.byteLength);
    assert.deepEqual(first.metadata.preview, [[
      { kind: "when_ran" }, { kind: "log", message: "Started" },
      { kind: "wait", milliseconds: 250 }, { kind: "log", message: "Finished" },
    ]]);
    assert.deepEqual(first.metadata.triggers, ["manual"]);
    assert.deepEqual(first.metadata.permissions, []);
    assert.deepEqual(first.metadata.dependencies, []);
    assert.deepEqual(first.publisher, { name: "Fixture staff", id: "staff" });
    assert.equal(JSON.stringify(first).includes("local:staff"), false);
    assert.equal((await post(fixture)).status, 409);
    assert.equal((await post(fixture, "1.1.0", "fixture-staff2")).status, 409);
    const second = Buffer.from(fixture.toString().replace("Finished", "Done <review>"));
    assert.equal((await post(second, "1.1.0")).status, 303);
    const detail = await (await get(catalog + "/first-run")).json();
    assert.deepEqual(detail.versions, ["1.1.0", "1.0.0"]);
    const index = await (await get(catalog + "?q=short%20pause")).json();
    assert.deepEqual(index.items, [detail.latest]);
    assert.deepEqual((await (await get(catalog + "?q=absent")).json()).items, []);
    assert.equal((await get(catalog + "/first-run/versions/1.2.0/download")).status, 404);

    const catalogHtml = await (await get("/macros")).text();
    assert.match(catalogHtml, /href="\/macros\/first-run"/);
    const macroHtml = (await (await get("/macros/first-run")).text()).split("<main>")[1].split("</main>")[0];
    assert.match(macroHtml, /Done &#60;review&#62;/);
    assert.match(macroHtml, /Wait 250 ms/);
    assert.match(macroHtml, /versions\/1\.1\.0\/download/);
    assert.match(await (await get("/macros/first-run?version=1.0.0")).text(), /Log Finished/);
    const dl = catalog + "/first-run/versions/1.0.0/download";
    assert.deepEqual(Buffer.from(await (await get(dl)).arrayBuffer()), fixture);

    // Detection models share the catalog tables under their own kind.
    const models = "/api/catalog/v1/models";
    const onnx = Buffer.concat([Buffer.from([0x08, 0x07]), Buffer.alloc(64, 1)]);
    const postModel = (bytes: Buffer, fields: Record<string, string> = {}, cookie = "fixture-staff") => {
      const form = new FormData();
      const values = { slug: "front-doors", version: "1.0.0", name: "Front doors", description: "Finds doors <fast>", labels: "door, exit sign", input_size: "320", ...fields };
      for (const [key, value] of Object.entries(values)) form.append(key, value);
      form.append("model", new Blob([bytes]), "fixture.onnx");
      return send("/admin/models/publish", form, { Cookie: `session=${cookie}`, Origin: origin });
    };
    assert.equal((await postModel(onnx, {}, "fixture-member")).status, 404);
    assert.equal((await postModel(Buffer.from("not a model at all, just text"))).status, 400);
    assert.equal((await postModel(onnx, { labels: "" })).status, 400);
    assert.equal((await postModel(onnx, { input_size: "300" })).status, 400);
    assert.equal((await postModel(onnx, { slug: "first-run" })).status, 303);
    const published = await postModel(onnx);
    assert.equal(published.status, 303, (await published.text()).match(/<main>.*<\/main>/)?.[0]);
    assert.equal((await postModel(onnx)).status, 409);
    const model = await (await get(models + "/front-doors/versions/1.0.0")).json();
    assert.equal(model.kind, "model");
    assert.equal(model.sha256, hash(onnx));
    assert.deepEqual(model.metadata, { name: "Front doors", description: "Finds doors <fast>", labels: ["door", "exit sign"], input_size: 320 });
    assert.deepEqual((await (await get(models + "?q=door")).json()).items.map((i: { slug: string }) => i.slug), ["front-doors", "first-run"]);
    assert.deepEqual(Buffer.from(await (await get(models + "/front-doors/versions/1.0.0/download")).arrayBuffer()), onnx);
    // A model listing never shows up as a macro, and the reverse.
    assert.equal((await get(catalog + "/front-doors")).status, 404);
    assert.equal((await (await get(models + "/first-run")).json()).latest.kind, "model");
    assert.equal((await (await get(catalog + "/first-run")).json()).latest.kind, "macro");
    const modelHtml = (await (await get("/models/front-doors")).text()).split("<main>")[1].split("</main>")[0];
    assert.match(modelHtml, /Finds doors &#60;fast&#62;/);
    assert.match(modelHtml, /exit sign/);
    assert.match(await (await get("/models")).text(), /href="\/models\/front-doors"/);

    // A prebuilt app test can consume the exact fixture from this same Worker.
    const appTest = process.env.COMMUNITY_MACRO_APP_TEST;
    if (appTest) {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(appTest, ["--ignored", "--exact", "community_macros::tests::worker_catalog_import_reopens_an_editable_copy"],
          { stdio: "inherit", env: { ...process.env, BLOCKWORK_COMMUNITY_URL: origin } });
        child.on("error", reject);
        child.on("exit", code => code === 0 ? resolve() : reject(new Error(`App fixture test exited with ${code}`)));
      });
    }

    await r2.put(`catalog/macro/${first.sha256}.macro`, Buffer.alloc(fixture.byteLength));
    assert.equal((await get(dl)).status, 502);
    await db.prepare("UPDATE catalog_artifacts SET listed = 0 WHERE kind = 'macro' AND slug = 'first-run'").run();
    assert.equal((await get(dl)).status, 404);
    assert.equal((await get(catalog + "/first-run")).status, 404);

    assert.equal(await (await get("/index.json")).text(), existingIndex);
    for (const pack of JSON.parse(existingIndex).packs) {
      assert.equal(hash(Buffer.from(await (await get("/" + pack.url)).arrayBuffer())), pack.sha256);
      assert.equal((await get("/api/v1/packs/" + encodeURIComponent(pack.id))).status, 200);
      assert.equal((await get("/packs/" + encodeURIComponent(pack.id))).status, 200);
    }
  } finally {
    await mf?.dispose();
    rmSync(build, { recursive: true, force: true });
  }
});
