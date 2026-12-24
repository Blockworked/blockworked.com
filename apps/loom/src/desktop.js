import { digest } from "./media-store.js";
import { form } from "./agents.js";

const hosts = ["https://loom.blockworked.com", "https://loom.canary.blockworked.com"];
const client = "loom-desktop";
const scope = "loom:drafts loom:submissions";
const secret = /^[A-Za-z0-9_-]{43}$/;
const random = () =>
  crypto.getRandomValues(new Uint8Array(32)).toBase64({ alphabet: "base64url", omitPadding: true });
const escape = (s) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const clock = "CAST(unixepoch('subsec') * 1000 AS INTEGER)";

function eligible(env, url) {
  return (
    url.origin === env.SITE_URL &&
    (hosts.includes(url.origin) ||
      url.hostname === "127.0.0.1" ||
      url.hostname === "localhost")
  );
}

export function enabled(env, url) {
  return env.LOOM_DESKTOP_PUBLISH === "1" && eligible(env, url);
}

// While the feature is off on a host that offers it, keep stored grants usable later:
// a temporary error tells Blockloom to keep its refresh token instead of forgetting it.
function paused(env, url) {
  return env.LOOM_DESKTOP_PUBLISH !== "1" && eligible(env, url);
}

const unavailable = (headers) =>
  Response.json(
    {
      error: "temporarily_unavailable",
      error_description: "Publishing from Blockloom is paused. Try again later.",
    },
    { status: 503, headers: { ...headers, "Retry-After": "3600" } },
  );

export async function pausedRoute(req, env, url, helpers) {
  const path = url.pathname;
  if (!paused(env, url) || req.method !== "POST" || url.search) return;
  if (path === "/revoke") return unavailable(helpers.headers);
  const type = req.headers.get("content-type")?.split(";")[0];
  if (path !== "/token" || type !== "application/x-www-form-urlencoded") return;
  const params = await form(req, helpers.fail);
  if (params.get("client_id") === client) return unavailable(helpers.headers);
  helpers.tokenForm = params;
}

function fields(params, keys, fail) {
  if (params.size !== keys.length || !keys.every((k) => params.get(k))) fail(400, "invalid_request");
  return Object.fromEntries(params);
}

function page(headers, title, content, callback = "") {
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<link rel="stylesheet" href="/site.css">
<main class="wrap"><div class="head"><div><h1>${title}</h1>${content}</div></div></main></html>`,
    {
      headers: {
        ...headers,
        "Content-Type": "text/html; charset=utf-8",
        "Referrer-Policy": "same-origin",
        "Content-Security-Policy": `default-src 'none'; style-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' ${callback}`,
      },
    },
  );
}

function redirect(headers, location) {
  return new Response(null, {
    status: 303,
    headers: {
      ...headers,
      Location: location,
      "Referrer-Policy": "no-referrer",
    },
  });
}

async function consent(req, env, url, { identity, fail, headers, missing }) {
  const post = req.method === "POST";
  if (!post && req.method !== "GET") missing();
  if (post && req.headers.get("origin") !== url.origin) fail(403, "Reload Loom and try again.");
  const connections = url.pathname === "/connections";
  let p;
  if (!connections) {
    p = fields(
      url.searchParams,
      [
        "client_id",
        "resource",
        "scope",
        "response_type",
        "redirect_uri",
        "code_challenge_method",
        "code_challenge",
        "state",
        "label",
      ],
      fail,
    );
    const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/callback$/.exec(p.redirect_uri)?.[1];
    if (
      p.client_id !== client ||
      p.resource !== url.origin + "/api" ||
      p.scope !== scope ||
      p.response_type !== "code" ||
      p.code_challenge_method !== "S256" ||
      !secret.test(p.code_challenge) ||
      !/^[A-Za-z0-9_-]{16,128}$/.test(p.state) ||
      !/^[\w .()-]{1,64}$/.test(p.label) ||
      !port ||
      Number(port) > 65535
    )
      fail(400, "invalid_request");
  }
  const { user, csrf } = await identity(req, env);
  if (!user) {
    if (post) fail(401, "Sign in again to continue.");
    const login = new URL("/login", env.COMMUNITY_URL);
    login.searchParams.set("next", url.href);
    return redirect(headers, login.href);
  }
  const account = await env.ACCOUNT.desktopAccount(user.id);
  if (!account) fail(401, "Sign in again to continue.");
  const proof = await digest(JSON.stringify([csrf, url.href, account.version]));
  const hidden = `<input type="hidden" name="proof" value="${proof}">`;
  if (!post && connections) {
    const { results } = await env.DB.prepare(
      `SELECT id,label,created_at,last_used,expires_at,scope FROM desktop_grants
      WHERE owner_id=? AND auth_version=? AND resource=? AND refresh_hash IS NOT NULL AND expires_at>?`,
    )
      .bind(user.id, account.version, url.origin + "/api", Date.now())
      .all();
    const date = (ms) => new Date(ms).toISOString();
    return page(
      headers,
      "Loom connections",
      `<p>Signed in as ${escape(user.name)}</p>` +
        (results
          .map(
            (row) => `<form method="post">${hidden}<h2>${escape(row.label)}</h2><p>${escape(row.scope)}</p>
      <p>Connected ${date(row.created_at)}. Last used ${date(row.last_used)}. Expires ${date(row.expires_at)}.</p>
      <button name="id" value="${row.id}">Sign out this computer</button></form>`,
          )
          .join("") || "<p>No connected computers.</p>"),
    );
  }
  if (!post)
    return page(
      headers,
      "Connect Blockloom to Loom?",
      `
    <p>Signed in as ${escape(user.name)}. Device name supplied by the app: ${escape(p.label)}.</p>
    <p>Only allow this if you started sign-in on this computer. Blockloom can read, create and update your drafts and upload media.
    It can publish games immediately with public source and submit apps for review.</p>
    <p>Permissions: ${scope}. Access lasts up to 30 days. <a class="button" href="/connections">Manage connections</a>.</p>
    <form class="buttons" method="post">${hidden}<button class="primary" name="decision" value="allow">Allow</button>
    <button name="decision" value="deny">Cancel</button></form>`,
      p.redirect_uri,
    );
  const f = fields(await form(req, fail), ["proof", connections ? "id" : "decision"], fail);
  if (f.proof !== proof) fail(403, "Reload Loom and try again.");
  if (connections) {
    await env.DB.prepare("DELETE FROM desktop_grants WHERE id=? AND owner_id=? AND resource=?")
      .bind(f.id, user.id, url.origin + "/api")
      .run();
    return redirect(headers, url.origin + "/connections");
  }
  const dest = new URL(p.redirect_uri);
  dest.searchParams.set("state", p.state);
  if (f.decision === "deny") dest.searchParams.set("error", "access_denied");
  else {
    if (f.decision !== "allow") fail(400, "invalid_request");
    const code = random(),
      now = Date.now();
    await env.DB.prepare(
      `INSERT INTO desktop_grants(id,owner_id,auth_version,client_id,resource,scope,label,redirect_uri,challenge,code_hash,created_at,last_used,expires_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
      .bind(
        crypto.randomUUID(),
        user.id,
        account.version,
        client,
        p.resource,
        scope,
        p.label,
        p.redirect_uri,
        p.code_challenge,
        await digest(code),
        now,
        now,
        now + 60000,
      )
      .run();
    dest.searchParams.set("code", code);
  }
  return redirect(headers, dest.href);
}

async function live(env, row) {
  if (!row) return null;
  const account = await env.ACCOUNT.desktopAccount(row.owner_id);
  return account?.version === row.auth_version
    ? { id: row.owner_id, name: account.name, admin: false }
    : null;
}

async function exchange(env, params, { fail, json }) {
  const initial = params.get("grant_type") === "authorization_code";
  const p = fields(
    params,
    [
      "client_id",
      "resource",
      "grant_type",
      ...(initial ? ["code", "redirect_uri", "code_verifier"] : ["refresh_token"]),
    ],
    fail,
  );
  if (
    p.client_id !== client ||
    p.resource !== env.SITE_URL + "/api" ||
    (initial ? !/^[\w.~-]{43,128}$/.test(p.code_verifier) : p.grant_type !== "refresh_token") ||
    !secret.test(initial ? p.code : p.refresh_token)
  )
    fail(400, "invalid_grant");
  const db = env.DB,
    hash = await digest(initial ? p.code : p.refresh_token);
  const column = initial ? "code_hash" : "refresh_hash";
  const row = await db
    .prepare(
      `SELECT * FROM desktop_grants WHERE ${column}=? AND client_id=? AND resource=? AND scope=? AND expires_at>${clock}`,
    )
    .bind(hash, client, p.resource, scope)
    .first();
  async function rejected() {
    if (!initial)
      await db
        .prepare(
          `DELETE FROM desktop_grants WHERE resource=? AND client_id=? AND id IN
      (SELECT grant_id FROM desktop_used_refresh WHERE token_hash=?)`,
        )
        .bind(p.resource, client, hash)
        .run();
    fail(400, "invalid_grant");
  }
  if (
    !row ||
    (initial &&
      (row.redirect_uri !== p.redirect_uri ||
        row.challenge !==
          Uint8Array.fromHex(await digest(p.code_verifier)).toBase64({
            alphabet: "base64url",
            omitPadding: true,
          })))
  )
    return rejected();
  const user = await live(env, row);
  if (!user) return rejected();
  const access_token = random(),
    refresh_token = random();
  const until = initial ? `${clock}+2592000000` : "expires_at";
  // Archive and replace atomically. A concurrent loser also triggers family revocation.
  const batch = [];
  if (!initial)
    batch.push(
      db
        .prepare(
          `INSERT INTO desktop_used_refresh(token_hash,grant_id)
    SELECT refresh_hash,id FROM desktop_grants WHERE id=? AND refresh_hash=?`,
        )
        .bind(row.id, hash),
    );
  batch.push(
    db
      .prepare(
        `UPDATE desktop_grants SET code_hash=NULL,refresh_hash=?,access_hash=?,last_used=${clock},
    access_until=min(${until},${clock}+900000),expires_at=${until}
    WHERE id=? AND ${column}=? AND expires_at>${clock} RETURNING access_until-${clock} AS lifetime`,
      )
      .bind(await digest(refresh_token), await digest(access_token), row.id, hash),
  );
  const grant = (await db.batch(batch)).at(-1).results[0];
  if (!grant) return rejected();
  return json({
    access_token,
    refresh_token,
    token_type: "Bearer",
    scope,
    expires_in: Math.ceil(grant.lifetime / 1000),
    name: user.name,
    owner_id: await digest(JSON.stringify(["loom-owner", env.SITE_URL, user.id])),
  });
}

export async function desktopRoute(req, env, url, helpers) {
  const { fail, json } = helpers;
  const path = url.pathname;
  if (path === "/connections" || (path === "/authorize" && url.searchParams.get("client_id") === client))
    return consent(req, env, url, helpers);
  if ((path !== "/token" && path !== "/revoke") || req.method !== "POST" || url.search) return;
  const params = await form(req, fail);
  if (path === "/token" && params.get("client_id") !== client) {
    helpers.tokenForm = params;
    return;
  }
  if (req.headers.has("cookie") || req.headers.has("origin")) fail(400, "invalid_request");
  if (path === "/token") return exchange(env, params, helpers);
  const p = fields(params, ["client_id", "token"], fail);
  if (p.client_id !== client || !secret.test(p.token)) fail(400, "invalid_request");
  const hash = await digest(p.token);
  await env.DB.prepare(
    `DELETE FROM desktop_grants WHERE client_id=? AND resource=? AND
    (refresh_hash=? OR access_hash=? OR id IN (SELECT grant_id FROM desktop_used_refresh WHERE token_hash=?))`,
  )
    .bind(client, env.SITE_URL + "/api", hash, hash, hash)
    .run();
  return json({ revoked: true });
}

export async function desktopUser(req, env, url, fail) {
  const token = /^Bearer ([\w-]{43})$/i.exec(req.headers.get("authorization"))?.[1];
  if (!token || req.headers.has("cookie")) fail(401, "Sign in to Loom again.");
  // Paused: only a desktop grant's own bearer learns it should wait; others stay 401.
  if (paused(env, url)) {
    const grant = await env.DB.prepare(
      "SELECT 1 FROM desktop_grants WHERE access_hash=? AND client_id=? AND resource=?",
    )
      .bind(await digest(token), client, url.origin + "/api")
      .first();
    if (grant) fail(503, "Publishing from Blockloom is paused. Try again later.");
  }
  if (!enabled(env, url)) fail(401, "Sign in to Loom again.");
  const row = await env.DB.prepare(
    `UPDATE desktop_grants SET last_used=${clock} WHERE access_hash=? AND client_id=?
    AND resource=? AND scope=? AND access_until>${clock} AND expires_at>${clock} RETURNING owner_id,auth_version`,
  )
    .bind(await digest(token), client, url.origin + "/api", scope)
    .first();
  const user = await live(env, row);
  if (!user) fail(401, "Sign in to Loom again.");
  return user;
}

export function allowed(req, url) {
  const path = url.pathname,
    method = req.method;
  if (path === "/api/projects") return method === "GET" || method === "POST";
  if (/^\/api\/projects\/[a-f0-9-]{36}$/.test(path)) return method === "GET" || method === "PUT";
  if (/^\/api\/projects\/[a-f0-9-]{36}\/(publish|submit)$/.test(path)) return method === "POST";
  if (path === "/api/builds" || path === "/api/builds/check") return method === "POST";
  if (/^\/api\/builds\/[a-f0-9-]{36}\/(opening|scene)-[a-f0-9]{64}\.pack$/.test(path))
    return method === "PUT";
  if (path === "/api/uploads") return method === "POST";
  if (/^\/api\/uploads\/[a-f0-9-]{36}$/.test(path)) return method === "GET" || method === "DELETE";
  return method === "PUT" && /^\/api\/uploads\/[a-f0-9-]{36}\/\d{1,2}$/.test(path);
}

export async function cleanDesktop(db) {
  await db
    .prepare(
      `DELETE FROM desktop_grants WHERE id IN (SELECT id FROM desktop_grants WHERE expires_at<=${clock} LIMIT 500)`,
    )
    .run();
}
