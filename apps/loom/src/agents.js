import { digest } from "./media-store.js";
import { checkScene, matches, tools } from "./agent-tools.js";

const client = "loom-local";
const studio = "loom-studio";
const clientName = "Loom local agent";
const callback = "http://127.0.0.1:43210/callback";
const scope = "project:read project:stage project:preview";
const metadata = "/.well-known/oauth-protected-resource/mcp";
const discovery = "/.well-known/oauth-authorization-server";
const creator = /^\/api\/projects\/([a-f0-9-]{36})\/agents(?:\/([a-f0-9-]{36})(\/revoke)?)?$/;
const now = "CAST(unixepoch('subsec') * 1000 AS INTEGER)";
const iso = (ms) => new Date(ms).toISOString();
const random = () =>
  crypto.getRandomValues(new Uint8Array(32)).toBase64({ alphabet: "base64url", omitPadding: true });
const challenge = async (verifier) =>
  Uint8Array.fromHex(await digest(verifier)).toBase64({
    alphabet: "base64url",
    omitPadding: true,
  });
const escapeHtml = (s) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

export function agentRoute(path) {
  return [metadata, discovery, "/authorize", "/token", "/mcp"].includes(path) || creator.test(path);
}

export async function cleanAgents(db) {
  for (const table of ["agent_candidates", "agent_grants"])
    await db
      .prepare(
        `DELETE FROM ${table} WHERE id IN (SELECT id FROM ${table} WHERE expires_at <= ${now} LIMIT 500)`,
      )
      .run();
}

export async function form(req, fail) {
  if (req.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded" || !req.body)
    fail(415, "Send form data.");
  let text = "";
  const decoder = new TextDecoder();
  for await (const chunk of req.body) {
    if (chunk.length + text.length > 4096) fail(413, "Shorten the request.");
    text += decoder.decode(chunk, { stream: true });
  }
  return new URLSearchParams(text + decoder.decode());
}

function fields(params, keys, fail) {
  if (params.size !== keys.length || !keys.every((k) => params.get(k))) fail(400, "invalid_request");
  return Object.fromEntries(params);
}

async function authorize(req, env, url, { identity, fail, missing, headers, json }) {
  const post = req.method === "POST";
  if (!post && req.method !== "GET") missing();
  if (post && req.headers.get("origin") !== url.origin) fail(403, "Open consent from Loom.");
  const p = fields(
    url.searchParams,
    [
      "client_id",
      "redirect_uri",
      "resource",
      "response_type",
      "scope",
      "code_challenge_method",
      "code_challenge",
      "state",
      "project_id",
    ],
    fail,
  );
  const embedded = p.client_id === studio;
  if (
    (p.client_id !== client && !embedded) ||
    p.redirect_uri !== (embedded ? url.origin + "/studio" : callback) ||
    p.resource !== url.origin + "/mcp" ||
    p.response_type !== "code" ||
    p.scope !== scope ||
    p.code_challenge_method !== "S256" ||
    !/^[A-Za-z0-9_-]{43}$/.test(p.code_challenge) ||
    !/^[A-Za-z0-9_-]{16,128}$/.test(p.state) ||
    !/^[a-f0-9-]{36}$/.test(p.project_id)
  )
    fail(400, "invalid_request");
  const { user, csrf } = await identity(req, env);
  if (!user) fail(401, "Sign in to Loom and reopen the connection request.");
  const draft = await env.DB.prepare("SELECT title,revision FROM drafts WHERE id=? AND owner_id=?")
    .bind(p.project_id, user.id)
    .first();
  if (!draft) missing();
  const proof = await digest(JSON.stringify([csrf, url.href, draft.revision]));
  // Studio presents consent inline. Never redirect a browser code into a URL.
  if (embedded) {
    if (req.headers.get("x-loom-csrf") !== csrf) fail(403, "Reload Studio and connect again.");
    if (!post) return json({ title: draft.title, revision: draft.revision, proof });
  }
  const secure = {
    ...headers,
    "Referrer-Policy": "same-origin",
    "Content-Security-Policy": `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' ${callback}`,
  };
  if (!post)
    return new Response(
      `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connect to Loom</title><main><h1>Connect ${clientName}?</h1>
<p>Signed in as ${escapeHtml(user.name)}. Project <strong>${escapeHtml(draft.title)}</strong> (revision ${draft.revision}, ID ${p.project_id}).</p>
<p>For 15 minutes this local program and its agent provider can read saved actor and global names, the first actor ID, revision and digest, propose collectibles and get private review links. It can see new saves during this time. Only you can apply, save, delete or publish.</p>
<p>Continue only if you started this program on this computer. The callback is ${callback}. Revoke access in Studio.</p>
<form method="post"><input type="hidden" name="proof" value="${proof}"><button name="decision" value="deny">Decline</button> <button name="decision" value="allow">Allow</button></form></main></html>`,
      { headers: { ...secure, "Content-Type": "text/html; charset=utf-8" } },
    );
  const data = fields(await form(req, fail), ["proof", "decision"], fail);
  if (data.proof !== proof || !["allow", "deny"].includes(data.decision))
    fail(403, "Reload the connection request.");
  const dest = new URL(callback);
  dest.searchParams.set("state", p.state);
  if (data.decision === "allow") {
    const code = random();
    const grant = await env.DB.prepare(
      `INSERT INTO agent_grants(id,draft_id,owner_id,resource,challenge,code_hash,client_id,auth_version,expires_at)
      SELECT ?,id,owner_id,?,?,?,?,?,${now}+60000 FROM drafts WHERE id=? AND owner_id=? AND revision=?
      AND (SELECT count(*) FROM agent_grants WHERE draft_id=? AND expires_at>${now})<8 RETURNING id`,
    )
      .bind(
        crypto.randomUUID(),
        p.resource,
        p.code_challenge,
        await digest(code),
        p.client_id,
        user.version,
        p.project_id,
        user.id,
        draft.revision,
        p.project_id,
      )
      .first();
    if (!grant) fail(409, "Reload the project or revoke an existing connection.");
    if (embedded) return json({ code, state: p.state, grantId: grant.id });
    dest.searchParams.set("code", code);
  } else if (embedded) return json({ error: "access_denied", state: p.state });
  else dest.searchParams.set("error", "access_denied");
  return new Response(null, {
    status: 303,
    headers: { ...secure, Location: dest.href },
  });
}

async function token(req, env, resource, { fail, json, tokenForm }) {
  const params = tokenForm ?? await form(req, fail);
  const initial = params.get("grant_type") === "authorization_code";
  const p = fields(
    params,
    [
      "grant_type",
      "resource",
      "client_id",
      ...(initial ? ["code", "code_verifier", "redirect_uri"] : ["refresh_token"]),
    ],
    fail,
  );
  if (
    (p.client_id !== client && p.client_id !== studio) ||
    p.resource !== resource ||
    (initial
      ? p.redirect_uri !== (p.client_id === studio ? env.SITE_URL + "/studio" : callback) ||
        !/^[\w.~-]{43,128}$/.test(p.code_verifier)
      : p.grant_type !== "refresh_token")
  )
    fail(400, "invalid_request");
  const access_token = random(),
    refresh_token = random();
  const until = initial ? `${now}+900000` : "expires_at";
  const condition = initial ? "code_hash=? AND challenge=?" : "refresh_hash=?";
  const proof = initial
    ? [await digest(p.code), await challenge(p.code_verifier)]
    : [await digest(p.refresh_token)];
  const grant = await env.DB.prepare(
    `UPDATE agent_grants SET code_hash=NULL,access_hash=?,refresh_hash=?,
    expires_at=${until},access_until=min(${until},${now}+300000)
    WHERE resource=? AND client_id=? AND ${condition} AND expires_at>${now}
    AND EXISTS(SELECT 1 FROM drafts d WHERE d.id=agent_grants.draft_id AND d.owner_id=agent_grants.owner_id)
    RETURNING owner_id,auth_version,access_until-${now} AS lifetime`,
  )
    .bind(await digest(access_token), await digest(refresh_token), resource, p.client_id, ...proof)
    .first();
  if (!(await activeGrant(env, grant))) fail(400, "invalid_grant");
  return json({
    access_token,
    refresh_token,
    token_type: "Bearer",
    scope,
    expires_in: Math.floor(grant.lifetime / 1000),
  });
}

async function activeGrant(env, grant) {
  if (!grant) return false;
  return env.ACCOUNT.activeVersion(grant.owner_id, grant.auth_version);
}

const joined = "agent_grants g JOIN drafts d ON d.id=g.draft_id AND d.owner_id=g.owner_id";
const active = `g.resource=? AND g.expires_at>${now}`;
const authorized = `${active} AND g.access_hash=? AND g.access_until>${now}`;
const current = `c.revision=d.revision AND c.object_key=d.object_key AND c.expires_at>${now}`;
const candidates = joined + " JOIN agent_candidates c ON c.grant_id=g.id";

async function creatorApi(req, env, url, match, { identity, fail, json, missing, conflict }) {
  const [, project, id, revoke] = match;
  const { user, csrf } = await identity(req, env);
  if (!user) fail(401, "Sign in to your Blockworked account.");
  const db = env.DB;
  const resource = url.origin + "/mcp";
  if (revoke && req.method === "POST") {
    if (req.headers.get("origin") !== url.origin || req.headers.get("x-loom-csrf") !== csrf)
      fail(403, "Reload Studio before revoking access.");
    const row = await db
      .prepare(
        `DELETE FROM agent_grants WHERE id=? AND resource=? AND draft_id=? AND owner_id=?
      AND EXISTS(SELECT 1 FROM drafts WHERE id=? AND owner_id=?) RETURNING id`,
      )
      .bind(id, resource, project, user.id, project, user.id)
      .first();
    if (!row) missing();
    return json({ ok: true });
  }
  if (revoke || req.method !== "GET") missing();
  const where = `${active} AND d.id=? AND d.owner_id=?`;
  const keys = [resource, project, user.id];
  if (id) {
    const row = await db
      .prepare(
        `SELECT c.grant_id,c.proposal,c.expires_at,(${current}) AS valid
      FROM ${candidates} WHERE ${where} AND c.id=? AND c.expires_at>${now}`,
      )
      .bind(...keys, id)
      .first();
    if (!row) missing();
    if (!row.valid) conflict();
    return json({
      id,
      grantId: row.grant_id,
      proposal: JSON.parse(row.proposal),
      expiresAt: iso(row.expires_at),
    });
  }
  const [owner, grants, staged] = await db.batch([
    db.prepare("SELECT id FROM drafts WHERE id=? AND owner_id=?").bind(project, user.id),
    db
      .prepare(
        `SELECT g.id,g.client_id,g.expires_at FROM ${joined} WHERE ${where} ORDER BY g.expires_at DESC`,
      )
      .bind(...keys),
    db
      .prepare(
        `SELECT c.id,c.grant_id,c.revision,c.expires_at FROM ${candidates} WHERE ${where} AND ${current} ORDER BY c.expires_at DESC`,
      )
      .bind(...keys),
  ]);
  if (!owner.results.length) missing();
  return json({
    grants: grants.results.map((g) => ({
      id: g.id,
      clientName: g.client_id === studio ? "Studio chat" : clientName,
      expiresAt: iso(g.expires_at),
    })),
    candidates: staged.results.map((c) => ({
      id: c.id,
      grantId: c.grant_id,
      baseRevision: c.revision,
      expiresAt: iso(c.expires_at),
    })),
  });
}

async function mcp(req, env, resource, helpers) {
  const { body, read, fail, missing, conflict, json, headers } = helpers;
  const db = env.DB;
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(req.headers.get("authorization") || "");
  const keys = token && [resource, await digest(token[1])];
  const grant =
    keys &&
    (await db
      .prepare(`SELECT g.id,g.owner_id,g.auth_version,d.id AS project,d.revision,d.object_key FROM ${joined} WHERE ${authorized}`)
      .bind(...keys)
      .first());
  if (!(await activeGrant(env, grant)))
    return new Response(null, {
      status: 401,
      headers: {
        ...headers,
        "WWW-Authenticate": `Bearer resource_metadata="${env.SITE_URL + metadata}", scope="${scope}"`,
      },
    });
  if (req.method !== "POST")
    return new Response(null, {
      status: 405,
      headers: { ...headers, Allow: "POST" },
    });
  const { jsonrpc, id, method, params } = await body(req, 8192);
  const error = (code, message) => json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
  const reply = (result) => json({ jsonrpc, id, result });
  if (jsonrpc !== "2.0" || typeof method !== "string") return error(-32600, "Invalid request");
  if (method === "notifications/initialized" && id === undefined)
    return new Response(null, { status: 202, headers });
  if (typeof id !== "string" && !Number.isSafeInteger(id)) return error(-32600, "Invalid request");
  if (method === "initialize")
    return reply({
      protocolVersion: "2025-11-25",
      capabilities: { tools: {} },
      serverInfo: { name: "loom", version: "1" },
    });
  if (method === "ping") return reply({});
  if (method === "tools/list") return reply({ tools });
  if (method !== "tools/call") return error(-32601, "Method not found");
  const tool = tools.find((t) => t.name === params?.name);
  const args = params?.arguments;
  if (!tool || !matches(tool.inputSchema, args)) return error(-32602, "Check the tool name and arguments.");
  const result = (data) =>
    reply({
      content: [{ type: "text", text: JSON.stringify(data) }],
      structuredContent: data,
    });
  const projectId = grant.project;
  if (args.projectId !== projectId) fail(403, "Use the authorized project.");
  if (tool.name === "preview_candidate") {
    const row = await db
      .prepare(`SELECT c.id,c.expires_at FROM ${candidates} WHERE ${authorized} AND ${current} AND c.id=?`)
      .bind(...keys, args.candidateId)
      .first();
    if (!row) missing();
    return result({
      url: `${env.SITE_URL}/studio?id=${projectId}&candidate=${row.id}`,
      expiresAt: iso(row.expires_at),
    });
  }
  if (tool.name === "stage_candidate" && args.baseRevision !== grant.revision) conflict();
  const project = await read(env, grant.object_key);
  // Recheck the token and immutable draft after R2, inside the stage write.
  const snapshot = `${authorized} AND d.revision=? AND d.object_key=?`;
  const bindings = [...keys, grant.revision, grant.object_key];
  if (tool.name === "get_project") {
    const hash = await digest(JSON.stringify(project));
    if (
      !(await db
        .prepare(`SELECT g.id FROM ${joined} WHERE ${snapshot}`)
        .bind(...bindings)
        .first())
    )
      conflict();
    return result({
      projectId,
      revision: grant.revision,
      digest: hash,
      selected: project.actors[0]?.id ?? null,
      actors: project.actors.map((a) => a.name),
      globals: project.globals.map((g) => g.name),
    });
  }
  checkScene(project, args.args, helpers);
  const row = await db
    .prepare(
      `INSERT INTO agent_candidates(id,grant_id,revision,object_key,proposal,expires_at)
    SELECT ?,g.id,d.revision,d.object_key,?,min(g.expires_at,${now}+180000) FROM ${joined} WHERE ${snapshot}
    AND (SELECT count(*) FROM agent_candidates WHERE grant_id=g.id AND expires_at>${now})<10
    RETURNING id,expires_at`,
    )
    .bind(crypto.randomUUID(), JSON.stringify(args), ...bindings)
    .first();
  if (!row) fail(409, "Check access and revision or wait for pending proposals to expire.");
  return result({ candidateId: row.id, expiresAt: iso(row.expires_at) });
}

export async function agents(req, env, url, helpers) {
  const { json, fail, missing } = helpers;
  const issuer = url.origin,
    resource = issuer + "/mcp",
    path = url.pathname;
  const origin = req.headers.get("origin");
  if (origin !== null && origin !== issuer) fail(403, "Use the Loom origin.");
  const match = creator.exec(path);
  if (match) return creatorApi(req, env, url, match, helpers);
  if (path === "/authorize") return authorize(req, env, url, helpers);
  if (url.search) missing();
  if (path === "/mcp") return mcp(req, env, resource, helpers);
  if (path === "/token" && req.method === "POST") return token(req, env, resource, helpers);
  if (req.method === "GET" && path === metadata)
    return json({
      resource,
      authorization_servers: [issuer],
      scopes_supported: scope.split(" "),
    });
  if (req.method === "GET" && path === discovery)
    return json({
      issuer,
      authorization_endpoint: issuer + "/authorize",
      token_endpoint: issuer + "/token",
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      scopes_supported: scope.split(" "),
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    });
  missing();
}
