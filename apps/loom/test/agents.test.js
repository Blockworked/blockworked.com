import assert from "node:assert/strict";
import test from "node:test";
import { local } from "../scripts/local.js";
import { begin } from "../scripts/agent-client.mjs";
import { agents as handleAgents } from "../src/agents.js";
import { checkScene } from "../src/agent-tools.js";
import { buildExample } from "../src/examples.js";
import starter from "../src/starter.json" with { type: "json" };

async function setup(t, connectedAgents = true) {
  const { mf, origin, db, users, sessions, close } = await local(0, { connectedAgents });
  t.after(close);
  async function request(path, status = 200, body, headers = {}, method = body ? "POST" : "GET") {
    const res = await mf.dispatchFetch(origin + path, {
      method,
      redirect: "manual",
      body: body instanceof URLSearchParams ? body : JSON.stringify(body),
      headers: {
        ...(body instanceof URLSearchParams ? {} : { "content-type": "application/json" }),
        ...headers,
      },
    });
    const text = await res.text();
    assert.equal(res.status, status, path.split("?")[0] + " " + text.slice(0, 150));
    assert.match(res.headers.get("cache-control"), /no-store/);
    return {
      data: text && res.headers.get("content-type")?.includes("application/json") ? JSON.parse(text) : text,
      headers: res.headers,
    };
  }
  const owner = { Cookie: "session=" + sessions.creator, Origin: origin };
  const other = { Cookie: "session=" + sessions.other, Origin: origin };
  const { data: session } = await request("/api/session", 200, undefined, owner);
  assert.equal(session.connectedAgents, connectedAgents ? true : undefined);
  assert.equal((await request("/api/session")).data.connectedAgents, undefined);
  owner["X-Loom-CSRF"] = session.csrf;
  return { request, origin, db, users, mf, owner, other };
}

test("connected routes are absent by default", async (t) => {
  const { request } = await setup(t, false);
  for (const path of [
    "/authorize",
    "/token",
    "/mcp",
    "/.well-known/oauth-authorization-server",
    "/api/projects/" + "a".repeat(36) + "/agents",
  ])
    await request(path, 404);
});

test("Community consent, PKCE, scoped MCP and creator review use disposable D1 and R2", async (t) => {
  const { request, origin, db, users, mf, owner, other } = await setup(t);
  const project = (await request("/api/examples/platformer")).data;
  const draft = { project, title: "Private <test>", kind: "game" };
  const create = async () => (await request("/api/projects", 201, draft, owner)).data.id;
  const projectId = await create(),
    second = await create();
  const path = "/api/projects/" + projectId,
    agents = path + "/agents";
  const before = await db.prepare("SELECT * FROM drafts WHERE id=?").bind(projectId).first();
  const flow = begin(origin, projectId);
  const auth = flow.url.slice(origin.length);
  const embedded = new URL(flow.url);
  embedded.searchParams.set("client_id", "loom-studio");
  await request(embedded.href.slice(origin.length), 400, undefined, owner);
  embedded.searchParams.set("redirect_uri", origin + "/studio");
  await request(embedded.href.slice(origin.length), 403, undefined, { Cookie: owner.Cookie });
  const { headers } = await request("/mcp", 401, {});
  assert.match(headers.get("www-authenticate"), /oauth-protected-resource\/mcp/);
  assert.equal((await request("/.well-known/oauth-protected-resource/mcp")).data.resource, origin + "/mcp");
  assert.equal((await request("/.well-known/oauth-authorization-server")).data.issuer, origin);
  await request(auth, 401);
  await request(auth, 404, undefined, other);
  await request(auth.replace("43210", "43211"), 400, undefined, owner);
  await request(auth + "&scope=save", 400, undefined, owner);
  const { data: page, headers: consentHeaders } = await request(auth, 200, undefined, owner);
  assert.equal(consentHeaders.get("referrer-policy"), "same-origin");
  await request(auth, 403, new URLSearchParams({ proof: "wrong", decision: "allow" }), {
    ...owner,
    Origin: "null",
  });
  assert.match(page, /Private &lt;test&gt;/);
  const proof = page.match(/name="proof" value="([^"]+)"/)[1];
  const consent = async (decision, status = 303, h = owner) =>
    (await request(auth, status, new URLSearchParams({ proof, decision }), h)).headers.get("location");
  await consent("allow", 403, { ...owner, Origin: "https://invalid.example" });
  await request(auth, 403, new URLSearchParams({ proof: "wrong", decision: "allow" }), owner);
  const declined = await consent("deny");
  assert.throws(() => flow.exchange(declined), /declined/);
  const callback = await consent("allow");
  assert.throws(() => flow.exchange(callback.replace("state=", "state=wrong")), /Invalid callback/);
  const code = flow.exchange(callback);
  const token = async (p, status = 200) => (await request("/token", status, new URLSearchParams(p))).data;
  await token({ ...code, resource: origin + "/api" }, 400);
  await token({ ...code, code_verifier: "b".repeat(43) }, 400);
  await token({ ...code, client_id: "loom-studio", redirect_uri: origin + "/studio" }, 400);
  const first = await token(code);
  await token(code, 400);
  const refresh = {
    grant_type: "refresh_token",
    resource: code.resource,
    client_id: code.client_id,
    refresh_token: first.refresh_token,
  };
  await token({ ...refresh, client_id: "loom-studio" }, 400);
  const access = await token(refresh);
  await token(refresh, 400);
  const bearer = (key) => ({ Authorization: "Bearer " + key });
  const authz = bearer(access.access_token);
  await request("/mcp", 401, {}, bearer(first.access_token));
  await request("/api/projects", 401, undefined, authz);
  const rpc = async (method, params, status = 200, h = authz) =>
    (
      await request(
        "/mcp",
        status,
        { jsonrpc: "2.0", id: method.startsWith("notifications") ? undefined : 1, method, params },
        h,
      )
    ).data;
  const call = (name, args, status, h) => rpc("tools/call", { name, arguments: args }, status, h);
  assert.ok((await rpc("initialize", {})).result.capabilities.tools);
  await rpc("notifications/initialized", {}, 202);
  assert.deepEqual(
    (await rpc("tools/list")).result.tools.map((t) => t.name),
    ["get_project", "stage_candidate", "preview_candidate"],
  );
  const summary = (await call("get_project", { projectId })).result.structuredContent;
  assert.ok(summary.actors.includes("Player"));
  assert.equal(summary.project, undefined);
  await call("get_project", { projectId: second }, 403);
  const proposal = {
    version: 1,
    projectId,
    baseRevision: 1,
    recipe: "add-collectible",
    args: { player: "Player", name: "Test Coin", counter: "Test Score", points: 1, x: -355, y: -82 },
  };
  for (const name of ["save", "publish", "delete", "apply"])
    assert.ok((await call(name, { projectId })).error);
  assert.ok((await call("stage_candidate", { ...proposal, save: true })).error);
  assert.ok((await call("stage_candidate", { ...proposal, args: { ...proposal.args, x: 451 } })).error);
  await call("stage_candidate", { ...proposal, args: { ...proposal.args, name: "pLaYer" } }, 409);
  const stage = async () => (await call("stage_candidate", proposal)).result.structuredContent.candidateId;
  const candidateId = await stage(),
    item = agents + "/" + candidateId;
  const preview = { projectId, candidateId };
  const link = (await call("preview_candidate", preview)).result.structuredContent;
  assert.equal(link.url, origin + "/studio?id=" + projectId + "&candidate=" + candidateId);
  await request(item, 401, undefined, authz);
  await request(item, 404, undefined, other);
  await request(item, 403, undefined, { ...owner, Origin: "https://invalid.example" });
  const get = async (p) => (await request(p, 200, undefined, owner)).data;
  const { grantId } = await get(item);
  assert.deepEqual((await get(item)).proposal, proposal);
  assert.equal((await get(agents)).candidates[0].baseRevision, 1);
  assert.equal((await get(agents)).grants[0].id, grantId);
  assert.deepEqual(await db.prepare("SELECT * FROM drafts WHERE id=?").bind(projectId).first(), before);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM objects").first()).n, 2);
  const another = await token(flow.exchange(await consent("allow")));
  await call("preview_candidate", preview, 404, bearer(another.access_token));
  await db.prepare("UPDATE drafts SET owner_id='local:other' WHERE id=?").bind(projectId).run();
  await call("get_project", { projectId }, 401);
  await request(item, 404, undefined, other);
  await request(item, 404, undefined, owner);
  await db.prepare("UPDATE drafts SET owner_id='local:creator' WHERE id=?").bind(projectId).run();
  await db.prepare("UPDATE agent_candidates SET expires_at=0").run();
  await request(item, 404, undefined, owner);
  await call("preview_candidate", preview, 404);
  const stale = await stage();
  // Interleave a real Worker save between the grant lookup and conditional D1 insert.
  const endpoint = new URL(origin + "/mcp");
  const stageRequest = new Request(endpoint, { method: "POST", headers: authz });
  const count = async () => (await db.prepare("SELECT count(*) AS n FROM agent_candidates").first()).n;
  const initialCount = await count();
  await assert.rejects(
    handleAgents(stageRequest, { DB: db, SITE_URL: origin, ACCOUNT: { activeVersion: async (id, version) => !!await users.prepare("SELECT 1 FROM users WHERE id=? AND auth_version=?").bind(id, version).first() } }, endpoint, {
      body: async () => ({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "stage_candidate", arguments: proposal },
      }),
      read: async (_, key) => {
        assert.equal(key, before.object_key);
        await request(path, 200, { ...draft, revision: 1 }, owner, "PUT");
        return project;
      },
      fail(status) {
        throw Error("Stage failed " + status);
      },
      json: Response.json,
    }),
    /Stage failed 409/,
  );
  assert.equal(await count(), initialCount);
  await request(agents + "/" + stale, 409, undefined, owner);
  await call("stage_candidate", proposal, 409);
  assert.deepEqual((await get(agents)).candidates, []);
  proposal.baseRevision = 2;
  const fresh = await stage();
  const revoke = agents + "/" + grantId + "/revoke";
  await request(revoke, 403, {}, { ...owner, "X-Loom-CSRF": "invalid" });
  await request(revoke, 200, {}, owner);
  await request(agents + "/" + fresh, 404, undefined, owner);
  await rpc("tools/list", {}, 401);
  await token({ ...refresh, refresh_token: access.refresh_token }, 400);
  await db.prepare("UPDATE agent_grants SET access_until=0").run();
  await rpc("tools/list", {}, 401, bearer(another.access_token));
  const replacement = await token({ ...refresh, refresh_token: another.refresh_token });
  await users.prepare("UPDATE users SET auth_version=auth_version+1").run();
  await rpc("tools/list", {}, 401, bearer(replacement.access_token));
  await token({ ...refresh, refresh_token: replacement.refresh_token }, 400);
  await db.prepare("UPDATE agent_grants SET expires_at=0").run();
  await token({ ...refresh, refresh_token: replacement.refresh_token }, 400);
  await rpc("tools/list", {}, 401, bearer(replacement.access_token));
  await rpc("tools/list", {}, 401, bearer(another.access_token));
  await (await mf.getWorker("loom")).scheduled();
  for (const table of ["agent_candidates", "agent_grants"])
    assert.equal((await db.prepare("SELECT count(*) AS n FROM " + table).first()).n, 0);
});

test("scene checks reject ambiguous targets, scene selections and occupied actor IDs", () => {
  const base = buildExample("platformer", structuredClone(starter));
  const args = { player: "Player", name: "Test Coin", counter: "Test Score" };
  for (const change of [
    (p, a) => (a.name = "pLAyer"),
    (p, a) => (a.id = "Player"),
    (p, a) => (a.id = "Test SCORE display"),
    (p, a) => (a.id = p.actors.find((x) => x.name === "Player").id),
    (p) => (p.default_scene = "other"),
    (p) => (p.active_scene = "other"),
    (p) => p.actors.find((x) => x.name === "Player").components.push({ component: "Place" }),
    (p) => (p.actors.find((x) => x.name === "Player").components = []),
  ]) {
    const p = structuredClone(base);
    change(
      p,
      p.actors.find((x) => x.name !== "Player"),
    );
    assert.throws(
      () =>
        checkScene(p, args, {
          fail(status) {
            throw Error(String(status));
          },
        }),
      /409|422/,
    );
  }
});

test("the sample client permits only the exact remote canary and local loopback", () => {
  const id = crypto.randomUUID();
  const origin = "https://loom.canary.blockworked.com";
  const url = new URL(begin(origin, id).url);
  assert.equal(url.origin, origin);
  assert.equal(url.searchParams.get("resource"), origin + "/mcp");
  assert.equal(url.searchParams.get("redirect_uri"), "http://127.0.0.1:43210/callback");
  for (const other of ["http://loom.canary.blockworked.com", origin + ".example", origin + "@example.com", "https://loom.blockworked.com"])
    assert.throws(() => begin(other, id), /origin/);
});
