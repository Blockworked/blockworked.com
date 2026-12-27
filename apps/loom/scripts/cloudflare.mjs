// Preflight for both hosts. The create modes are for a first deployment only, from a terminal.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve4 } from "node:dns/promises";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const require = createRequire(new URL("../../community/package.json", import.meta.url));
const { experimental_readRawConfig } = require("wrangler");
const [stage, mode = "check", ...extra] = process.argv.slice(2);
const target = {
  canary: {
    hostname: "loom.canary.blockworked.com",
    community: "community.canary.blockworked.com",
    projects: "blockloom-projects-canary",
    accounts: "blockwork-library-canary",
    site: "blockloom-community-canary",
    bridge: "blockloom-identity-canary",
    config: "wrangler.canary.toml",
    limiter: "31415927",
    rooms: [
      { tag: "v1-penalty-rooms", new_sqlite_classes: ["PenaltyRoom"] },
      { tag: "v2-edit-rooms", new_sqlite_classes: ["EditRoom"] },
      { tag: "v3-game-rooms", renamed_classes: [{ from: "PenaltyRoom", to: "GameRoom" }] },
    ],
  },
  // Production Community exports the identity RPC itself, so there is no bridge.
  production: {
    hostname: "loom.blockworked.com",
    community: "community.blockworked.com",
    projects: "blockloom-projects",
    accounts: "blockwork-library",
    site: "blockloom-community",
    config: "wrangler.production.toml",
    limiter: "31415930",
    rooms: [
      { tag: "v1-game-rooms", new_sqlite_classes: ["GameRoom"] },
      { tag: "v2-edit-rooms", new_sqlite_classes: ["EditRoom"] },
    ],
  },
}[stage];
const modes = ["check", "check-assets", "create-site", ...(target?.bridge ? ["create-identity"] : [])];
assert(target && !extra.length && modes.includes(mode),
  "Unknown arguments: use canary or production, then " + modes.join(", "));
const { hostname, community, projects, accounts, site, bridge } = target;
const siteConfig = target.config;
const identityConfig = "wrangler.identity-canary.toml";

function config(path, name, main, routes) {
  const { rawConfig, redirected } = experimental_readRawConfig({ config: path });
  assert(!redirected && !rawConfig.account_id && !rawConfig.route && !rawConfig.env);
  assert.equal(rawConfig.name, name);
  assert.equal(rawConfig.main, main);
  assert.equal(rawConfig.workers_dev, false);
  assert.equal(rawConfig.preview_urls, false);
  assert.deepEqual(JSON.parse(JSON.stringify(rawConfig.routes)), routes);
  assert.equal(rawConfig.d1_databases.length, 1);
  return rawConfig;
}
const web = config(siteConfig, site, "src/index.js", [{ pattern: hostname, custom_domain: true }]);
const rpc = bridge && config(identityConfig, bridge, "scripts/cloudflare-identity.ts", []);
assert.equal(web.vars.SITE_URL, "https://" + hostname);
assert.equal(web.vars.COMMUNITY_URL, "https://" + community);
assert.equal(web.assets.directory, "./public");
assert.equal(web.services.length, 1);
assert.equal(web.services[0].service, bridge ?? accounts);
assert.equal(web.services[0].entrypoint, "LoomIdentity");
assert.deepEqual(structuredClone(web.durable_objects.bindings), [
  { name: "ROOMS", class_name: "GameRoom" },
  { name: "EDITS", class_name: "EditRoom" },
]);
assert.deepEqual(structuredClone(web.migrations), target.rooms);
assert.deepEqual(structuredClone(web.triggers), { crons: ["23 3 * * *"] });
assert.deepEqual(structuredClone(web.ratelimits), [
  { name: "ROOM_LIMIT", namespace_id: target.limiter, simple: { limit: 12, period: 60 } },
]);
assert.equal(web.r2_buckets.length, 1);
assert.equal(web.r2_buckets[0].bucket_name, projects);
const library = experimental_readRawConfig({ config: "../community/wrangler.toml" }).rawConfig;
const existing = bridge ? library.env.canary : library;
assert.equal(existing.name, accounts);
assert.equal(existing.vars.SITE_URL, web.vars.COMMUNITY_URL);
assert.equal(existing.vars.LOOM_URL, web.vars.SITE_URL, "Community must name this Loom host in LOOM_URL.");
if (rpc) {
  assert.equal(rpc.vars.LOOM_URL, web.vars.SITE_URL);
  assert.equal(rpc.vars.SITE_URL, web.vars.COMMUNITY_URL);
  assert(!rpc.services && !rpc.r2_buckets && !rpc.assets && !rpc.triggers);
  assert.equal(rpc.vars.ADMINS, existing.vars.ADMINS);
  assert.equal(rpc.d1_databases[0].database_id, existing.d1_databases[0].database_id);
}

// Inspect ignored generated files, too. The compressed module embeds Rust source paths.
if (mode === "check-assets" || mode === "create-site") {
  const required = new Set(`
    studio-projects.js project-reader.js
    art-file.js studio-tray.js scene-transform.js scene-inspector.js art-source.js drawing.js drawing.css model-builder.js model-builder.css studio-commands.js studio-layout.js
    ai-handoff.js ai-openrouter.js ai-providers.js ai-puter.js openrouter-callback.html openrouter-callback.js ai-cloud.js ai-local.js
    _headers loom-mcp.mjs agents.js studio-chat.js studio-client.js chat-intent.js chat-filter.js asset-folders.js assets.css assets.js audio.js blend.js
    blockloom_collab.bin blockloom_collab.js blockloom_web.bin blockloom_web.js sharing.js plugin-data.js
    bodies.js body-data.js browser.js clips.js cloud-data.js cloud-image.js cloud.css clouds.js
    code.html community.html community.js components.css components.js controller.js devices.css
    devices.js director-data.js director-links.js director.css director.js draft-store.js environment.js example-build.js
    gamepad.js game-room.js game.css game.js hosted.js hosted-input.js hosted-room.js hosted-saves.js gpu.js graph-board.js graph-editor.js graph.css icons.js
    image-codec.js image-deflate.js image-png.js image-import.js image-worker.js import-review.js index.html
    interface-paint.js interface-pictures.js joints.js limits.js logo-16.png logo.png lucide-license.txt material-inspector.js
    materials.js media.js model-data.js models.js multiplayer.js normals.css normals.js online.css
    palette.js playback.js player-frame.html player-frame.js player-worker.js player.js prefab.css
    prefab.js renderer3d.js requirements.js rig.js scene-frame.js scene-tools.js scene.js scenes.js
    script-draft.css script-draft.js shader-graph.js shader-worker.js site.css speech.js sprites.js start.js
    states.css states.js studio.css studio.html studio.js surface-defaults.js surface-schema.js
    surface.js terrain.js theme.js tilemap.css tilemap.js touch.js ui.js voxel.js
  `.trim().split(/\s+/));
  for (const item of readdirSync("public", { recursive: true, withFileTypes: true })) {
    if (item.isDirectory()) continue;
    const path = join(item.parentPath, item.name);
    const isModule = path === "public/blockloom_web.bin" || path === "public/blockloom_collab.bin";
    assert(item.isFile() && !item.name.startsWith(".") &&
      (path === "public/_headers" || path === "public/loom-mcp.mjs" || isModule ||
        /\.(html|js|css|woff2|ttf|txt|png)$/.test(item.name)), "Review unexpected asset " + path);
    if (item.parentPath === "public") required.delete(item.name);
    const raw = readFileSync(path);
    assert(!isModule || raw.length <= 25 * 1024 * 1024, path + " exceeds the Workers asset limit");
    const bytes = isModule ? gunzipSync(raw) : raw;
    if (path === "public/blockloom_web.js") {
      // The sandbox substitutes its own module for every editor import.
      const frame = readFileSync("public/player-frame.js", "utf8");
      const bindings = new Set(Array.from(frame.matchAll(/(?:unavailable as|export const) (\w+)/g), (m) => m[1]));
      const imports = /^import\s*\{([^}]+)\}\s*from ['"]\.\/(?:browser\.js|snippets\/[^'"]+)['"]/gm;
      for (const [, names] of raw.toString().matchAll(imports)) {
        for (const item of names.split(",")) {
          const name = item.trim().split(/\s+/)[0];
          if (name) assert(bindings.has(name), "Add the missing player binding for " + name + " in player-frame.js.");
        }
      }
      const methods = [
        "stepRoom(", "environment(", "sceneIndex(", "setTracingAvailable(", "bake_voxel(", "import_palette(",
        "apply_tile_brush(", "tile_strip(", "class Skeleton ", "blend_weights(", "model_states(",
        "audio(", "setTouches(", "paint_cloud(", "director_presets(", "edit_prefab(",
        "shader_asset(", "check_shader(", "bakeNormalMap(", "previewNormalMap(",
        "wantsPointerLock(", "loadSaves(", "takeSaves(", "setGamepad(", "takePluginMeshes(", "takeLog(", "addFile(",
        "art_starter(", "art_starter_file(", "revealAsset",
      ];
      assert(methods.every((method) => raw.includes(method)), "Rebuild the scene editor.");
    }
    assert(!bytes.includes("/home/") && !bytes.includes("/Users/"), "Remap local paths in " + path);
  }
  assert(!required.size, "Missing assets: " + [...required].join(", "));
  console.log("Asset checks passed.");
  if (mode === "check-assets") process.exit(0);
}

process.env.WRANGLER_SEND_METRICS = "false";
function credentials(...args) {
  try {
    return JSON.parse(execFileSync("wrangler", [...args, "--json"], {
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    }));
  } catch {
    throw Error("Check the active Wrangler login.");
  }
}
const { accounts: logins } = credentials("whoami");
assert.equal(logins.length, 1, "Use a Wrangler login scoped to the Blockworked account.");
const { token } = credentials("auth", "token");
assert(token, "Missing Wrangler token.");
const account = logins[0].id;
const base = "/accounts/" + account;
async function get(path) {
  const response = await fetch("https://api.cloudflare.com/client/v4" + path, {
    headers: { authorization: "Bearer " + token },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  const { result, success, result_info: info } = await response.json();
  assert(response.ok && success, "Cloudflare preflight failed (" + response.status + ").");
  assert(!info?.cursor && !(info?.total_pages > 1) && !(info?.count < info?.total_count),
    "Incomplete Cloudflare inventory. Check all pages before deploying.");
  return result;
}

assert.match(web.d1_databases[0].database_id, /^[0-9a-f-]{36}$/,
  "No database yet: create " + projects + " and set its database_id in " + siteConfig + ".");
const zones = await get("/zones?name=blockworked.com");
assert(zones.length === 1 && zones[0].account.id === account && zones[0].status === "active",
  "Could not verify the active Blockworked zone and account.");
const bucket = base + "/r2/buckets/" + projects;
const [db, managed, custom, domains, routes, scripts, pages] = await Promise.all([
  get(base + "/d1/database"), get(bucket + "/domains/managed"), get(bucket + "/domains/custom"),
  get(base + "/workers/domains"), get("/zones/" + zones[0].id + "/workers/routes"),
  get(base + "/workers/scripts"), get(base + "/pages/projects"),
]);
for (const [cfg, name] of [[web, projects], [existing, accounts]]) {
  const binding = cfg.d1_databases[0];
  assert(binding.database_name === name && db.some(d => d.name === name && d.uuid === binding.database_id),
    "D1 mismatch for " + name);
}
assert(managed.enabled === false && !custom.domains.length, "Loom R2 must be private.");
assert(domains.some(d => d.hostname === community && d.service === accounts), "Community host mismatch.");
assert(!bridge || !domains.some(d => d.service === bridge), "The identity bridge must have no domain.");
assert(!domains.some(d => d.hostname === hostname && d.service !== site), "Domain already taken.");
assert(!pages.some(p => p.domains?.includes(hostname)), "Pages hostname conflict.");
// Require manual review if the zone starts using path or wildcard routes.
assert(!routes.length, "Review Workers routes before deployment.");
const exists = name => scripts.some(s => s.id === name);
assert(exists(accounts));
if (bridge && exists(bridge)) {
  const script = base + "/workers/scripts/" + bridge;
  const [subdomain, settings] = await Promise.all([get(script + "/subdomain"), get(script + "/settings")]);
  assert(subdomain.enabled === false && subdomain.previews_enabled === false, "Identity must be private.");
  const databases = settings.bindings.filter(b => b.type === "d1");
  assert(databases.length === 1 && databases[0].id === rpc.d1_databases[0].database_id,
    "Remote identity database mismatch.");
  assert(settings.bindings.every(b => b.type === "plain_text" || b.type === "d1"),
    "Unexpected remote identity bindings.");
}
console.log("Verified zone, Community host, D1 bindings, private R2 and route inventory.");
console.log("Identity present:", exists(bridge ?? accounts), "Site present:", exists(site),
  "Domain attached:", domains.some(d => d.hostname === hostname));

if (mode !== "check") {
  const identity = mode === "create-identity";
  assert(process.stdout.isTTY && process.stdin.isTTY && !process.env.CI,
    "Use an interactive terminal. Decline all DNS and origin overrides.");
  assert(!exists(identity ? bridge : site), "Worker exists. First deployment only.");
  if (!identity) {
    assert(exists(bridge ?? accounts), "Deploy the identity service first.");
    assert(!domains.some(d => d.hostname === hostname || d.service === site));
    await assert.rejects(resolve4(hostname), { code: "ENOTFOUND" }, "Expected an unused hostname.");
  }
  process.env.CLOUDFLARE_ACCOUNT_ID = account;
  console.log("Decline any prompt to replace an existing record or Worker.");
  execFileSync("wrangler", ["deploy", "-c", identity ? identityConfig : siteConfig], { stdio: "inherit" });
}
