// Exercise both Wrangler bundles together, with isolated D1, R2 and no external requests.
import { createRequire } from "node:module";
import { randomBytes, createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const community = resolve(root, "../community");
const require = createRequire(join(community, "package.json"));
const { Miniflare, convertV4MiniflareOptions } = require("miniflare");
const { unstable_splitSqlQuery } = require("wrangler");

export async function local(
  port = 0,
  { connectedAgents = false, desktopPublish = false, browserAI = false } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "loom-workers-"));
  function bundle(cwd, config, name) {
    const out = join(dir, name);
    execFileSync(
      process.execPath,
      [
        join(community, "node_modules/wrangler/bin/wrangler.js"),
        "deploy",
        "--dry-run",
        "--env",
        "",
        "-c",
        config,
        "--outdir",
        out,
      ],
      { cwd, env: { ...process.env, WRANGLER_SEND_METRICS: "false" } },
    );
    return {
      name,
      modulesRoot: out,
      modules: [{ type: "ESModule", path: join(out, name === "bridge" ? "cloudflare-identity.js" : "index.js") }],
      compatibilityDate: "2026-10-01",
      outboundService: () => new Response("No external requests in development", { status: 502 }),
    };
  }
  const loom = bundle(root, "wrangler.community.toml", "loom");
  const account = bundle(community, "wrangler.toml", "account");
  const bridge = desktopPublish && bundle(root, "wrangler.identity-canary.toml", "bridge");
  const config = (port) => {
    const origin = "http://127.0.0.1:" + port;
    const communityUrl = "http://127.0.0.1:8794";
    return convertV4MiniflareOptions({
      host: "127.0.0.1",
      port,
      workers: [
        {
          ...loom,
          d1Databases: { DB: "loom-db" },
          r2Buckets: ["PROJECTS"],
          durableObjects: {
            ROOMS: { className: "PenaltyRoom", useSQLite: true },
            EDITS: { className: "EditRoom", useSQLite: true },
          },
          ratelimits: { ROOM_LIMIT: { namespace_id: "31415927", simple: { limit: 12, period: 60 } } },
          bindings: {
            SITE_URL: origin,
            COMMUNITY_URL: communityUrl,
            ...(browserAI === true ? { LOOM_BROWSER_AI: "local" } : {}),
            ...(desktopPublish ? { LOOM_DESKTOP_PUBLISH: "1" } : {}),
            ...(connectedAgents ? { LOOM_CONNECTED_AGENTS: "1" } : {}),
          },
          serviceBindings: {
            ACCOUNT: {
              name: desktopPublish ? "bridge" : "account",
              entrypoint: "LoomIdentity",
            },
          },
          assets: {
            directory: join(root, "public"),
            binding: "ASSETS",
            run_worker_first: true,
            routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true },
          },
        },
        {
          ...account,
          compatibilityFlags: ["nodejs_als"],
          d1Databases: { DB: "account-db" },
          bindings: {
            SITE_URL: communityUrl,
            LOOM_URL: origin,
            LIBRARY_NAME: "Local accounts",
            ADMINS: "local:reviewer",
            LOCAL_AUTH_ENABLED: "true",
          },
        },
        ...(bridge
          ? [
              {
                ...bridge,
                compatibilityFlags: ["nodejs_als"],
                d1Databases: { DB: "account-db" },
                bindings: {
                  SITE_URL: communityUrl,
                  LOOM_URL: origin,
                  ADMINS: "local:reviewer",
                },
              },
            ]
          : []),
      ],
    });
  };
  const mf = new Miniflare(config(port));
  async function close() {
    await mf.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
  try {
    const url = await mf.ready;
    if (!port) await mf.setOptions(config(Number(url.port)));
    const db = await mf.getD1Database("DB", "loom");
    const users = await mf.getD1Database("DB", "account");
    for (const [base, target] of [
      [root, db],
      [community, users],
    ]) {
      const path = join(base, "migrations");
      for (const file of readdirSync(path)
        .filter((f) => f.endsWith(".sql"))
        .sort()) {
        const statements = unstable_splitSqlQuery(readFileSync(join(path, file), "utf8"));
        for (const sql of statements) await target.prepare(sql).run();
      }
    }
    const sessions = {}, parents = {};
    for (const name of ["creator", "reviewer", "other", "four", "five", "six", "seven", "eight", "nine"]) {
      const token = randomBytes(32).toString("base64url");
      const id = "local:" + name;
      parents[name] = randomBytes(32).toString("base64url");
      const parent = createHash("sha256").update(parents[name]).digest("hex");
      await users
        .prepare("INSERT INTO users(id,name,public_id,created_at) VALUES(?,?,?,?)")
        .bind(id, name, name, Date.now())
        .run();
      await users
        .prepare("INSERT INTO sessions(token_hash,user_id,expires_at,created_at,auth_strength) VALUES(?,?,?,unixepoch()*1000,'strong')")
        .bind(parent, id, Date.now() + 3600000)
        .run();
      const digest = createHash("sha256").update(token).digest("hex");
      await users.prepare("INSERT INTO service_sessions VALUES (?,?,?,?)")
        .bind(digest,url.origin,parent,Date.now()+3600000).run();
      sessions[name] = token;
    }
    return { origin: url.origin, mf, users, db, sessions, parents, close };
  } catch (e) {
    await close();
    throw e;
  }
}
