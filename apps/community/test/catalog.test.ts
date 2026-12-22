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

test("catalog publishing and exact downloads coexist with installed pack clients", { timeout: 120_000 }, async t => {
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
      bindings: { IP_HASH_KEY: "fixture", SITE_URL: "http://localhost", ADMINS: "local:staff,local:staff2", LIBRARY_NAME: "Fixture library", MACRO_PUBLISH_ENABLED: "true", MODEL_PUBLISH_ENABLED: "true" },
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
    for (const [id, name, publicId] of [["staff", "Fixture staff", "staff"], ["staff2", "Other staff", "other_staff"], ["member", "Fixture member", "fixture_member"], ["other", "Other member", "other_member"]]) {
      await db.prepare("INSERT INTO users (id, name, public_id, created_at) VALUES (?, ?, ?, ?)").bind(`local:${id}`, name, publicId, now - 7 * 86400_000).run();
      await db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, auth_strength, created_at) VALUES (?, ?, ?, 'strong', unixepoch()*1000)")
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
      return send("/admin/macros/publish", form, { Cookie: `__Host-session=${cookie}`, Origin: source });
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
      return send("/admin/models/publish", form, { Cookie: `__Host-session=${cookie}`, Origin: origin });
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

    await t.test("members submit macros and models for private review", async () => {
      const session = (id: string) => ({ Cookie: `__Host-session=fixture-${id}` });
      const read = (path: string, id: string) => mf!.dispatchFetch(origin + path, { headers: session(id), redirect: "manual" });
      const submit = (kind: "macro" | "model", slug: string, id = "member", version = "1.0.0", headers = {}) => {
        const form = new FormData();
        form.set("slug", slug);
        form.set("version", version);
        form.set(kind, new Blob([kind === "macro" ? fixture : onnx]), kind === "macro" ? "fixture.macro" : "fixture.onnx");
        if (kind === "model") {
          form.set("name", "Community doors");
          form.set("description", "Finds doors");
          form.set("labels", "door");
          form.set("input_size", "320");
        }
        return send(`/submit/${kind}`, form, { ...session(id), Origin: origin, ...headers });
      };
      const reviewPath = async (slug: string, id = "member") => {
        const row = await db.prepare("SELECT id FROM catalog_submissions WHERE slug = ? AND submitted_by = ? ORDER BY id DESC LIMIT 1")
          .bind(slug, `local:${id}`).first<{ id: number }>();
        assert.ok(row, slug);
        return `/admin/catalog/submissions/${row.id}`;
      };
      const decide = (path: string, action: string, reason = "", id = "staff", source = origin) => {
        const form = new URLSearchParams({ action, reason });
        return mf!.dispatchFetch(origin + path, {
          method: "POST", body: form, headers: { ...session(id), Origin: source }, redirect: "manual",
        });
      };
      const main = async (path: string, id: string) => (await (await read(path, id)).text()).split("<main>")[1].split("</main>")[0];

      const login = await read("/submit/macro", "missing");
      assert.equal(login.status, 302);
      assert.equal(login.headers.get("Location"), "/login?next=%2Fsubmit%2Fmacro");
      for (const kind of ["pack", "macro", "model"]) {
        assert.match(await main("/submit", "member"), new RegExp(`href="/submit/${kind}"`));
        assert.match(await main(`/submit/${kind}`, "member"), /Submit for review/);
      }
      assert.equal((await submit("macro", "cross-site", "member", "1.0.0", { Origin: "https://elsewhere.invalid" })).status, 403);
      assert.equal((await submit("macro", "first-run")).status, 409);
      assert.equal((await submit("model", "member-model", "member", "01.0.0")).status, 400);

      const duplicate = await Promise.all([submit("macro", "member-macro"), submit("macro", "member-macro")]);
      assert.deepEqual(duplicate.map(response => response.status).sort(), [303, 409]);
      const accepted = duplicate.find(response => response.status === 303)!;
      assert.equal(accepted.headers.get("Location"), "/me");
      const modelAccepted = await submit("model", "member-model");
      assert.equal(modelAccepted.status, 303, await modelAccepted.text());
      const reviewMacro = await reviewPath("member-macro");
      const reviewModel = await reviewPath("member-model");
      assert.match(await main("/admin", "staff"), new RegExp(reviewMacro));
      assert.match(await main("/admin", "staff"), new RegExp(reviewModel));
      assert.match(await main("/me", "member"), /Waiting for review/);
      assert.doesNotMatch(await main("/me", "other"), /Community doors|Waiting for review/);
      assert.match(await main(reviewMacro, "staff"), /Log Started/);

      for (const [kind, review, bytes] of [["macro", reviewMacro, fixture], ["model", reviewModel, onnx]] as const) {
        const download = `/api/catalog/v1/${kind}s/member-${kind}/versions/1.0.0/download`;
        assert.equal((await get(download)).status, 404);
        assert.equal((await get(`/${kind}s/member-${kind}`)).status, 404);
        assert.equal((await read(`${review}/file`, "member")).status, 404);
        assert.equal((await decide(review, "approve", "", "member")).status, 404);
        const artifact = await read(`${review}/file`, "staff");
        assert.equal(artifact.status, 200);
        assert.equal(artifact.headers.get("Cache-Control"), "no-store");
        assert.deepEqual(Buffer.from(await artifact.arrayBuffer()), bytes);
      }
      assert.equal((await decide(reviewMacro, "approve", "", "staff", "https://elsewhere.invalid")).status, 403);
      assert.equal((await decide(reviewModel, "reject")).status, 400);
      assert.equal((await decide(reviewModel, "reject", "Wrong labels <check>")).status, 303);
      assert.match(await main("/me", "member"), /Wrong labels &#60;check&#62;/);
      assert.equal((await get(models + "/member-model/versions/1.0.0/download")).status, 404);
      assert.equal((await submit("model", "member-model")).status, 303);
      const corrected = await reviewPath("member-model");
      assert.notEqual(corrected, reviewModel);
      assert.equal((await decide(corrected, "approve")).status, 303);
      assert.deepEqual(Buffer.from(await (await get(models + "/member-model/versions/1.0.0/download")).arrayBuffer()), onnx);

      const approvals = await Promise.all([decide(reviewMacro, "approve"), decide(reviewMacro, "approve", "", "staff2")]);
      assert.deepEqual(approvals.map(response => response.status), [303, 303]);
      const detail = await (await get(catalog + "/member-macro")).json();
      assert.deepEqual(detail.versions, ["1.0.0"]);
      assert.deepEqual(detail.latest.publisher, { name: "Fixture member", id: "fixture_member" });
      assert.equal((await submit("macro", "member-macro", "other", "1.0.1")).status, 409);
      assert.equal((await submit("macro", "member-macro", "member", "1.0.1")).status, 303);
      assert.equal((await get(catalog + "/member-macro/versions/1.0.1/download")).status, 404);
      assert.deepEqual((await (await get(catalog + "/member-macro")).json()).versions, ["1.0.0"]);
      assert.match(await main("/me", "member"), /Approved/);

      assert.equal((await submit("macro", "ownership-race")).status, 303);
      assert.equal((await submit("macro", "ownership-race", "other", "2.0.0")).status, 303);
      const firstReview = await reviewPath("ownership-race");
      const secondReview = await reviewPath("ownership-race", "other");
      const owners = await Promise.all([decide(firstReview, "approve"), decide(secondReview, "approve")]);
      assert.deepEqual(owners.map(response => response.status).sort(), [303, 409]);
      const winning = await (await get(catalog + "/ownership-race")).json();
      assert.equal(winning.versions.length, 1);
      assert.equal((await decide(owners[0].status === 409 ? firstReview : secondReview, "reject", "Listing name taken")).status, 303);

      const inactiveReview = await reviewPath("member-macro");
      await db.prepare("UPDATE users SET deactivated_at = ? WHERE id = 'local:member'").bind(now).run();
      assert.equal((await decide(inactiveReview, "approve")).status, 409);
      assert.equal((await get(catalog + "/member-macro/versions/1.0.0/download")).status, 404);
      assert.equal((await read("/me", "member")).status, 302);
      await db.prepare("UPDATE users SET deactivated_at = 0, shadowbanned = 1 WHERE id = 'local:member'").run();
      assert.equal((await decide(inactiveReview, "approve")).status, 409);
      assert.match(await main("/admin", "staff"), /From shadowbanned accounts/);
      assert.equal((await get(models + "/member-model")).status, 404);
      await db.prepare("UPDATE users SET shadowbanned = 0 WHERE id = 'local:member'").run();

      const network = "192.0.2.50";
      await db.prepare("INSERT INTO blocklist(kind, value, created_at) VALUES ('ip', ?, ?)")
        .bind(hash(`ip:fixture:${network}`).slice(0, 32), now).run();
      assert.equal((await submit("model", "blocked-model", "member", "1.0.0", { "CF-Connecting-IP": network })).status, 403);
    });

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
