import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { unstable_splitSqlQuery } from "wrangler";
import { hash, safeNext } from "../src/auth.ts";

const community = "https://community.canary.blockworked.com";
const loom = "https://loom.canary.blockworked.com";
const target = loom + "/projects?view=mine#draft";

test("Loom login requires an explicitly configured, exact origin", () => {
  assert.equal(safeNext(target), "/");
  assert.equal(safeNext(target, { LOOM_URL: loom }), target);
  for (const invalid of [
    "https://loom.blockworked.com", loom + ".evil.example", loom + ":8787",
    loom + "@example.com", "https://user@loom.canary.blockworked.com", "http://loom.canary.blockworked.com",
    "/..//example.com", "//loom.canary.blockworked.com",
  ]) assert.equal(safeNext(invalid, { LOOM_URL: loom }), "/", invalid);
  assert.equal(safeNext("http://loom.example/", { LOOM_URL: "http://loom.example" }), "/");
  const local = "http://127.0.0.1:8796";
  assert.equal(safeNext(local + "/projects", { LOOM_URL: local }), local + "/projects");
  assert.equal(safeNext(local + "/projects", { LOOM_URL: "http://127.0.0.1:8797" }), "/");
});

test("Loom service binding checks web sessions against Community on every call", async t => {
  const build = mkdtempSync(join(tmpdir(), "community-loom-"));
  t.after(() => rmSync(build, { recursive: true, force: true }));
  const compile = spawnSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "deploy", "--dry-run", "--outdir", build],
    { encoding: "utf8", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
  assert.equal(compile.status, 0, compile.stdout + compile.stderr);
  const mf = new Miniflare(convertV4MiniflareOptions({
    workers: [{
      name: "community", modulesRoot: build, modules: [{ type: "ESModule", path: join(build, "index.js") }],
      compatibilityDate: "2026-10-01", compatibilityFlags: ["nodejs_als"], d1Databases: ["DB"],
      bindings: { SITE_URL: community, LOOM_URL: loom, ADMINS: "local:staff", LIBRARY_NAME: "Fixture", COOKIE_DOMAIN: "canary.blockworked.com" },
      outboundService: () => new Response("Unexpected outgoing request", { status: 502 }),
    }, {
      name: "caller", compatibilityDate: "2026-10-01", modules: true,
      serviceBindings: { ACCOUNT: { name: "community", entrypoint: "LoomIdentity" } },
      script: "export default { async fetch(req, env) { return Response.json(await env.ACCOUNT.identify(await req.text())); } }",
    }],
  }));
  t.after(async () => mf.dispose());
  const db = await mf.getD1Database("DB", "community");
  for (const file of readdirSync("migrations").filter(file => file.endsWith(".sql")).sort()) {
    const statements = unstable_splitSqlQuery(readFileSync(join("migrations", file), "utf8"));
    for (const statement of statements) await db.prepare(statement).run();
  }
  const caller = await mf.getWorker("caller");
  const identify = async (body: string) => {
    const result = await caller.fetch(loom, { method: "POST", body });
    assert.equal(result.status, 200);
    return result.json();
  };
  for (const id of ["staff", "author"]) {
    await db.prepare("INSERT INTO users (id, name, public_id, created_at) VALUES (?, ?, ?, 1)").bind("local:" + id, id, id).run();
  }
  for (const token of ["staff", "author", "app", "expired"]) {
    await db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, kind, auth_strength,created_at) VALUES (?, ?, ?, ?, 'strong',unixepoch()*1000)")
      .bind(await hash(token), token === "staff" ? "local:staff" : "local:author",
        token === "expired" ? 1 : Date.now() + 60_000, token === "app" ? "app" : "web").run();
  }
  const staff = { id: "local:staff", name: "staff", admin: true, version:0 };
  for (const id of ["staff","author","app","expired"]) {
    await db.prepare("INSERT INTO service_sessions VALUES (?,?,?,?)").bind(await hash('service-'+id),loom,await hash(id),Date.now()+60000).run();
  }
  assert.equal(await identify("session=staff"),null);
  assert.equal(await identify("__Host-session=staff"),null);
  assert.deepEqual(await identify("__Host-service=service-staff"), staff);
  assert.equal(await identify("__Host-service=service-parent; __Host-service=service-staff"), null);
  assert.deepEqual(await identify("other=staff; __Host-service=service-author"), { id: "local:author", name: "author", admin: false, version:0 });
  for (const invalid of ["", "__Host-service=service-app", "__Host-service=service-expired", "__Host-service=service-missing", "other=staff", "__Host-service=service-staff\r\n",
    "__Host-service=service-author; __Host-service=service-staff", "__Host-service=service-1; __Host-service=service-2; __Host-service=service-staff"]) {
    assert.equal(await identify(invalid), null, invalid);
  }
  for (const column of ["deactivated_at", "deleted_at"]) {
    await db.prepare(`UPDATE users SET ${column}=1 WHERE id='local:author'`).run();
    assert.equal(await identify("__Host-service=service-author"), null);
    await db.prepare(`UPDATE users SET ${column}=0 WHERE id='local:author'`).run();
  }

  const next = "?next=" + encodeURIComponent(target);
  const login = (token: string) => mf.dispatchFetch(community + "/login" + next,
    { headers: { Cookie: "__Host-session=" + token }, redirect: "manual" });
  const anonymous = await login("parent");
  assert.equal(anonymous.status, 200);
  assert.equal(anonymous.headers.get("set-cookie"), null);
  assert.ok((await anonymous.text()).includes("/auth/github/login" + next));
  assert.equal((await login("author")).headers.get("Location"), loom + "/auth/service/start" + next);
  assert.equal((await mf.dispatchFetch(community + "/identify")).status, 404);
  const post = (path: string, origin: string) => mf.dispatchFetch(community + path, { method: "POST", redirect: "manual",
    headers: { Origin: origin, Cookie: "__Host-session=staff" } });
  assert.equal((await post("/auth/logout" + next, loom + ".example")).status, 403);
  assert.equal((await post("/submit", loom)).status, 403);
  assert.deepEqual(await identify("__Host-service=service-staff"), staff);
  const logout = await post("/auth/logout" + next, loom);
  assert.equal(logout.status, 303);
  assert.equal(logout.headers.get("Location"), target);
  assert.equal(await identify("__Host-service=service-staff"), null);
});
