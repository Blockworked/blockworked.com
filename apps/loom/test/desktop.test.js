import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomBytes } from "node:crypto";
import { local } from "../scripts/local.js";
import { enabled } from "../src/desktop.js";

test("desktop consent, owner permissions, rotation and account revocation", async (t) => {
  const { origin, mf, sessions, users, db, close } = await local(0, {
    desktopPublish: true,
    connectedAgents: true,
  });
  t.after(close);
  async function request(path, status = 200, headers = {}, body, method = body ? "POST" : "GET") {
    const form = body instanceof URLSearchParams;
    const res = await mf.dispatchFetch(origin + path, {
      method,
      headers: { ...(form ? {} : { "content-type": "application/json" }), ...headers },
      redirect: "manual",
      body: form ? body : JSON.stringify(body),
    });
    const text = await res.text();
    if (status) assert.equal(res.status, status, path.split("?")[0] + " " + res.status);
    assert.match(res.headers.get("cache-control"), /no-store/);
    return {
      status: res.status,
      headers: res.headers,
      data: res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text,
    };
  }
  const browser = { Cookie: "session=" + sessions.creator, Origin: origin };
  const verifier = randomBytes(32).toString("base64url");
  const config = {
    client_id: "loom-desktop",
    resource: origin + "/api",
    redirect_uri: "http://127.0.0.1:42345/callback",
  };
  const params = {
    ...config,
    response_type: "code",
    scope: "loom:drafts loom:submissions",
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    state: randomBytes(32).toString("base64url"),
    label: "Test desktop",
  };
  const path = "/authorize?" + new URLSearchParams(params);
  const login = new URL((await request(path, 303)).headers.get("location"));
  assert.equal(login.searchParams.get("next"), origin + path);
  assert.equal(login.pathname, "/login");
  for (const bad of ["localhost", "127.0.0.2", "127.0.0.1.example.org"])
    await request(path.replace("127.0.0.1%3A42345", bad + "%3A42345"), 400, browser);
  await request(path.replace("callback", "other"), 400, browser);
  await request(path + "&state=bad", 400, browser);
  await request(path.replace("submissions", "review"), 400, browser);
  const page = await request(path, 200, browser);
  assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.match(page.data, /publish games immediately/);
  const proofOf = (html) => html.match(/name="proof" value="([^"]+)"/)[1];
  const proof = proofOf(page.data);
  const consent = async (decision) =>
    new URL(
      (await request(path, 303, browser, new URLSearchParams({ decision, proof }))).headers.get("location"),
    );
  await request(path, 403, browser, new URLSearchParams({ decision: "allow", proof: "bad" }));
  await request(path, 403, { ...browser, Origin: "null" }, new URLSearchParams({ decision: "allow", proof }));
  assert.equal((await consent("deny")).searchParams.get("error"), "access_denied");
  async function authorize() {
    const dest = await consent("allow");
    assert.equal(dest.origin + dest.pathname, config.redirect_uri);
    assert.equal(dest.searchParams.get("state"), params.state);
    return {
      ...config,
      grant_type: "authorization_code",
      code_verifier: verifier,
      code: dest.searchParams.get("code"),
    };
  }
  const token = (body, status = 200) => request("/token", status, {}, new URLSearchParams(body));
  const code = await authorize();
  await token({ ...code, code_verifier: "z".repeat(43) }, 400);
  await token({ ...code, redirect_uri: config.redirect_uri.replace("42345", "12345") }, 400);
  await token({ ...code, resource: origin + "/mcp" }, 400);
  const outcomes = await Promise.all([token(code, 0), token(code, 0)]);
  assert.deepEqual(outcomes.map((r) => r.status).sort(), [200, 400]);
  const first = outcomes.find((r) => r.status === 200).data;
  assert.equal(first.name, "creator");
  assert.match(first.owner_id, /^[a-f0-9]{64}$/);
  assert.equal(first.expires_in, 900);
  const bearer = (grant) => ({ Authorization: "Bearer " + grant.access_token });
  const auth = bearer(first);
  const api = "/api/projects";
  await request(api, 401, { ...auth, ...browser });
  await request(api, 401, { ...browser, Authorization: "Bearer invalid" });
  await request(api, 403, browser, {});
  const draft = { title: "Test game", kind: "game", project: (await request("/api/starter")).data };
  const id = (await request(api, 201, auth, draft)).data.id;
  const item = api + "/" + id;
  await request(item, 200, auth);
  const other = { Cookie: "session=" + sessions.other, Origin: origin };
  other["X-Loom-CSRF"] = (await request("/api/session", 200, other)).data.csrf;
  const foreign = api + "/" + (await request(api, 201, other, draft)).data.id;
  await request(foreign, 404, auth);
  await request(foreign, 404, auth, { ...draft, revision: 1 }, "PUT");
  await request(foreign + "/publish", 404, auth, { revision: 1, shareSource: true });
  assert.deepEqual(
    (await request(api, 200, auth)).data.map((row) => row.id),
    [id],
  );
  await request(item, 404, { Cookie: "session=" + sessions.other });
  await request(item, 200, auth, { ...draft, revision: 1 }, "PUT");
  await request(item, 409, auth, { ...draft, revision: 1 }, "PUT");
  await request(item + "/publish", 422, auth, { revision: 2 });
  await request(item + "/publish", 409, auth, { revision: 1, shareSource: true });
  await request(item + "/publish", 201, auth, { revision: 2, shareSource: true });
  const app = (await request(api, 201, auth, { ...draft, kind: "app", description: "Example" })).data.id;
  assert.equal(
    (await request(api + "/" + app + "/submit", 201, auth, { revision: 1, shareSource: true })).data.state,
    "pending",
  );
  const upload = "/api/uploads/" + (await request("/api/uploads", 201, auth, {})).data.upload;
  await request(upload + "/0", 200, auth, { chunks: ["AAAA"] }, "PUT");
  await request(upload, 200, auth);
  await request(upload, 200, auth, undefined, "DELETE");
  for (const [target, method] of [
    [item, "DELETE"],
    [item + "/withdraw", "POST"],
    ["/api/session", "GET"],
    ["/api/rooms", "POST"],
    ["/api/review", "GET"],
    [item + "/agents", "GET"],
    ["/mcp", "POST"],
  ])
    await request(target, 401, auth, undefined, method);
  const refresh = (grant) => ({
    client_id: config.client_id,
    resource: config.resource,
    grant_type: "refresh_token",
    refresh_token: grant.refresh_token,
  });
  const second = (await token(refresh(first))).data;
  assert.equal(second.owner_id, first.owner_id);
  await request(api, 401, auth);
  await request(api, 200, bearer(second));
  await token(refresh(first), 400);
  await request(api, 401, bearer(second));
  await token(refresh(second), 400);
  const issue = async () => (await token(await authorize())).data;
  const third = await issue();
  const connections = (await request("/connections", 200, browser)).data;
  await request(
    "/connections",
    303,
    browser,
    new URLSearchParams({
      proof: proofOf(connections),
      id: connections.match(/name="id" value="([^"]+)"/)[1],
    }),
  );
  await request(api, 401, bearer(third));
  const fourth = await issue();
  await request(
    "/revoke",
    200,
    {},
    new URLSearchParams({ client_id: config.client_id, token: fourth.refresh_token }),
  );
  await request(api, 401, bearer(fourth));
  const expired = await authorize();
  await db.prepare("UPDATE desktop_grants SET expires_at=0").run();
  await token(expired, 400);
  const fifth = await issue();
  await db.prepare("UPDATE desktop_grants SET access_until=0").run();
  await request(api, 401, bearer(fifth));
  const last = (await token(refresh(fifth))).data;
  for (const field of ["banned", "deactivated_at", "deleted_at"]) {
    await users.prepare(`UPDATE users SET ${field}=1 WHERE id='local:creator'`).run();
    await request(api, 401, bearer(last));
    await token(refresh(last), 400);
    await users.prepare(`UPDATE users SET ${field}=0 WHERE id='local:creator'`).run();
  }
  await users.prepare("UPDATE users SET auth_version=auth_version+1 WHERE id='local:creator'").run();
  await request(api, 401, bearer(last));
  await token(refresh(last), 400);
});

test("desktop publishing needs its flag and an exact Loom host", () => {
  const on = (site, origin = site, flag = "1") =>
    enabled({ SITE_URL: site, LOOM_DESKTOP_PUBLISH: flag }, new URL(origin + "/token"));
  const production = "https://loom.blockworked.com";
  const canary = "https://loom.canary.blockworked.com";
  assert.ok(on(production) && on(canary));
  for (const args of [
    [production, production, null],
    [production, canary],
    [canary, production],
    ["http://loom.blockworked.com"],
    [production + ":8443"],
    ["https://loom.blockworked.com.example"],
  ])
    assert.ok(!on(...args), args.join(" "));
});

test("desktop endpoints are disabled by default", async (t) => {
  const { origin, mf, db, close } = await local();
  t.after(close);
  for (const path of ["/connections", "/revoke", "/authorize?client_id=loom-desktop", "/token"]) {
    const response = await mf.dispatchFetch(origin + path);
    assert.equal(response.status, 404);
  }
  // A paused host keeps grants: Blockloom must keep its stored sign-in, not forget it.
  const access = "a".repeat(43);
  await db
    .prepare(
      `INSERT INTO desktop_grants(id,owner_id,auth_version,client_id,resource,scope,label,redirect_uri,challenge,access_hash,created_at,last_used,expires_at)
      VALUES('paused','local:creator',1,'loom-desktop',?,'loom:drafts loom:submissions','Paused','http://127.0.0.1:1/callback','x',?,0,0,0)`,
    )
    .bind(origin + "/api", createHash("sha256").update(access).digest("hex"))
    .run();
  const post = (path, fields, headers = {}) =>
    mf.dispatchFetch(origin + path, { method: "POST", headers, body: new URLSearchParams(fields) });
  const paused = [
    await post("/token", {
      client_id: "loom-desktop",
      resource: origin + "/api",
      grant_type: "refresh_token",
      refresh_token: "r".repeat(43),
    }),
    await post("/revoke", { client_id: "loom-desktop", token: "r".repeat(43) }),
    await mf.dispatchFetch(origin + "/api/projects", { headers: { Authorization: "Bearer " + access } }),
  ];
  for (const response of paused) {
    assert.equal(response.status, 503);
    assert.match(response.headers.get("cache-control"), /no-store/);
  }
  assert.equal(paused[0].headers.get("retry-after"), "3600");
  assert.equal((await paused[0].json()).error, "temporarily_unavailable");
  // Any other bearer, such as a connected agent's, is still refused as signed out.
  const stranger = await mf.dispatchFetch(origin + "/api/projects", {
    headers: { Authorization: "Bearer " + "b".repeat(43) },
  });
  assert.equal(stranger.status, 401);
  const agent = await post("/token", { client_id: "loom-local", grant_type: "refresh_token" });
  assert.equal(agent.status, 404);
});

test("Loom exchanges a Community authorization through the private identity bridge", async (t) => {
  const { origin, mf, parents, close } = await local(0, { desktopPublish: true });
  t.after(close);
  const community = await mf.getWorker("account");
  const parent = "__Host-session=" + parents.creator;
  const next = origin + "/studio";
  const start = await mf.dispatchFetch(origin + "/auth/service/start?next=" + encodeURIComponent(next), {redirect:"manual"});
  assert.equal(start.status, 303);
  const intent = start.headers.get("set-cookie").split(";")[0];
  const approval = await community.fetch(start.headers.get("location"), {headers:{Cookie:parent},redirect:"manual"});
  assert.equal(approval.status, 303);
  const accept = () => mf.dispatchFetch(approval.headers.get("location"), {headers:{Cookie:intent},redirect:"manual"});
  const result = await accept();
  assert.equal(result.headers.get("location"), next);
  assert.equal((await accept()).status, 403);
  const service = result.headers.get("set-cookie").match(/__Host-service=([\w-]+)/)[1];
  assert.notEqual(service, parents.creator);
  const identify = async (value) => (await (await mf.dispatchFetch(origin + "/api/session", {
    headers: {Cookie: "session=" + value},
  })).json()).user;
  assert.equal(await identify(parents.creator), null);
  assert.ok(await identify(service));
  const site = new URL(start.headers.get("location")).origin;
  const logout = await community.fetch(site + "/auth/logout", {
    method:"POST", headers:{Cookie:parent,Origin:origin}, redirect:"manual",
  });
  assert.equal(logout.status, 303);
  assert.equal(await identify(service), null);
});
