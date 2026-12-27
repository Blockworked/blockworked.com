import { artwork, readArtwork, saveArtwork, defaultArtwork } from "./hosted-cover.js";
import { checkPlayer, completedBuild, startBuild, uploadBuildPart, validateBuild } from "./hosted-build.js";
import { engine, built, gamePart } from "./engines.js";
import {
  group,
  digest,
  beginUpload,
  cancelUpload,
  uploadStatus,
  sealUpload,
  pending,
  storePart,
  checkParts,
  packed,
  streamProject,
  discard,
} from "./media-store.js";
import { documentBytes, partBytes } from "../public/limits.js";
import { openingClip } from "../public/sprites.js";
import { spriteCover } from "./sprite-cover.js";
import { cover3D } from "./cover3d.js";
import { start3D } from "../public/scene.js";
import { playerLimit } from "../public/multiplayer.js";
import { examples, buildExample, findExample } from "./examples.js";
import starter from "./starter.json" with { type: "json" };
import { validateProject } from "./validate.js";
import { usesTracing } from "../public/requirements.js";
import { previewHtml, coverPng } from "./preview.js";
import { approved, insertDraft, replayCreate, withdraw } from "./projects.js";
import { GameRoom, publishedGame } from "./rooms.js";
import { EditRoom, SNAPSHOT_MAX, isLoro } from "./edit-rooms.js";
import { agentRoute, agents, cleanAgents } from "./agents.js";
import { enabled, allowed, desktopRoute, desktopUser, cleanDesktop, pausedRoute } from "./desktop.js";

export { GameRoom, EditRoom };

const utf8 = new TextEncoder();
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
};
const json = (data, status = 200) => Response.json(data, { status, headers });
function fail(status, message) {
  throw json({ error: message }, status);
}
function missing() {
  fail(404, "Project unavailable. Check the link or sign in to the right account.");
}
function conflict() {
  fail(409, "This revision has changed. Download your work before reloading.");
}
const uuid = () => crypto.randomUUID();
function urlCookieName(env) {
  return env.SITE_URL.startsWith("http://127.0.0.1:") ? "session" : "__Host-service";
}
async function identity(req, env) {
  const cookies = (req.headers.get("cookie") || "")
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.startsWith(urlCookieName(env) + "="))
    .join("; ");
  const user = cookies ? await env.ACCOUNT.identify(cookies.replace(/^session=/, "__Host-service=")) : null;
  // Bind the same-origin request token to this exact signed-in session.
  const csrf = user ? await digest(JSON.stringify(["loom-csrf-v1", user.id, cookies])) : null;
  return { user, csrf };
}

async function body(req, limit = documentBytes + 16384) {
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json" || !req.body) {
    fail(415, "Choose a JSON .blockloom project.");
  }
  if (Number(req.headers.get("content-length")) > limit)
    fail(413, "Request too large. Reload Studio to use multipart uploads.");
  let size = 0,
    text = "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for await (const chunk of req.body) {
      size += chunk.byteLength;
      if (size > limit) fail(413, "Request too large. Reload Studio to use multipart uploads.");
      text += decoder.decode(chunk, { stream: true });
    }
    const data = JSON.parse(text + decoder.decode());
    if (!data || Array.isArray(data) || typeof data !== "object") throw new Error();
    return data;
  } catch (error) {
    if (error instanceof Response) throw error;
    fail(400, "Invalid JSON. Choose a .blockloom export.");
  }
}

function validate(project, publish = false, description = "", detached = false) {
  try {
    validateProject(project, { publish, description, detached });
  } catch (e) {
    fail(422, e.message);
  }
}

function listing({ title, kind, description = "" }) {
  if (typeof title !== "string" || !title.trim() || title.length > 100 || /[\x00-\x1f]/.test(title))
    fail(422, "Enter a title up to 100 characters.");
  if (!["game", "app"].includes(kind)) fail(422, "Choose Game or App.");
  if (typeof description !== "string" || description.length > 800)
    fail(422, "Keep the description under 800 characters.");
  return [title.trim(), kind, description.trim()];
}

// Projects are limited to 128 actors. Keep every visible shape so a saved
// pixel grid or platformer has the same cover as its starter.
function cover(project, media) {
  const opening = project.scenes.find((s) => s.id === project.default_scene);
  if (opening) project = { ...project, actors: opening.actors, world: opening.world };
  if (project.world.mode === "ThreeD") return cover3D(project, media);
  const shapes = [];
  const sprite = spriteCover(project, undefined, media?.samples);
  for (const actor of project.actors) {
    const get = (key) => actor.components.find((c) => c.component === key);
    if (get("Render")?.visible === false) continue;
    const { position, scale, rotation, stretch = [1, 1] } = get("Place").placement;
    const { size, color, shape, radius } = get("Look").visual;
    if (shape === "Image" || shape === "Tilemap") {
      const spec = get("Animation")?.animation;
      sprite(
        shapes,
        get("Look").visual,
        get("Place").placement,
        spec && openingClip(spec).sheet,
        get("Render")?.layer ?? 0,
        spec?.rig,
      );
      continue;
    }
    const [w, h] = size ?? [radius * 2, radius * 2];
    shapes.push([
      position[0],
      position[1],
      w * Math.abs(scale * stretch[0]),
      h * Math.abs(scale * stretch[1]),
      rotation[2],
      shape,
      color,
      get("Render")?.layer ?? 0,
    ]);
  }
  return JSON.stringify({
    background: project.world.background,
    shapes: shapes.sort((a, b) => a[7] - b[7]),
  });
}

// The starter art is fixed. Only editing and playing need fresh project IDs.
const starterListings = new Map();
function starterListing(item) {
  if (!starterListings.has(item.id)) {
    const project = buildExample(item.id, starter);
    starterListings.set(item.id, { ...item, cover: cover(project), tracing: usesTracing(project) });
  }
  return starterListings.get(item.id);
}

// A fresh copy with its own IDs. Actor order is the same in every copy.
function starterProject(example) {
  const project = structuredClone(starter);
  const id = () => uuid().replaceAll("-", "");
  project.id = id();
  project.active_scene = project.default_scene = project.scenes[0].id = id();
  for (const actor of project.actors) actor.id = id();
  project.scenes[0].actors = project.actors;
  return example ? buildExample(example, project) : project;
}

const draftFields = "id,title,kind,description,revision,updated_at,cover";
const publicFields = "s.id,s.title,s.kind,s.description,s.author,s.reviewed_at,s.cover,s.revision";
const owned = (db, id, user) =>
  db
    .prepare("SELECT " + draftFields + ",object_key FROM drafts WHERE id=? AND owner_id=?")
    .bind(id, user.id)
    .first();

async function stored(env, key) {
  const meta = await env.DB.prepare("SELECT sha256 FROM objects WHERE object_key=?").bind(key).first();
  const object = await env.PROJECTS.get(key);
  if (!meta || !object) fail(503, "Project could not be loaded. Try again later.");
  const text = await object.text();
  if ((await digest(text)) !== meta.sha256) fail(503, "Project integrity check failed. Contact support.");
  return JSON.parse(text);
}
async function read(env, key, metadata) {
  const value = await stored(env, key);
  if (built(key)) {
    if (!metadata) fail(422, "Open this game in the desktop player.");
    // A reviewed player upgrade applies only to this pair of immutable packs.
    const upgrade = await env.PROJECTS.get(
      "engines/" + value.player.file + "." + value.opening.file + ".rays.json",
    );
    return json({ ...metadata, build: value, rayPlayer: upgrade ? await upgrade.json() : null });
  }
  if (!packed(key)) return metadata ? json({ ...metadata, project: value }) : value;
  return metadata ? streamProject(env, key, metadata, value, headers) : value.project;
}

async function store(env, user, data, id) {
  const db = env.DB;
  let current, hash;
  const request = id ? undefined : data.requestId;
  if (request !== undefined) {
    if (typeof request !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(request))
      fail(400, "Invalid request ID. Use a UUID.");
    hash = await digest(JSON.stringify(data));
    const receipt = await replayCreate(db, user.id, request, hash, fail);
    if (receipt) return json(receipt);
  }
  if (id) {
    current = await owned(db, id, user);
    if (!current) missing();
    if (current.revision !== data.revision) conflict();
  }
  const [title, kind, description] = listing(data);
  const hosted = data.build !== undefined;
  if (current && hosted !== built(current.object_key))
    fail(409, "Project format changed. Publish as a new game.");
  let key,
    text,
    preview,
    register = false;
  if (hosted) {
    if (kind !== "game" || data.project !== undefined || data.reuse !== undefined)
      fail(422, "Hosted builds require a game. Publish as a new game.");
    key = await completedBuild(env, user, data.upload, data.build, fail);
    text = JSON.stringify(data.build);
    preview = defaultArtwork(id ?? data.upload);
    if (current) {
      const image = await env.PROJECTS.get(artwork(current.object_key));
      if (image) await env.PROJECTS.put(artwork(key), image.body, { onlyIf: { etagDoesNotMatch: "*" } });
    }
  } else {
    const project = data.project;
    const reuse = data.reuse === true;
    if (reuse && (!current || !packed(current.object_key) || data.upload !== undefined)) conflict();
    const detached = reuse || data.upload !== undefined;
    validate(project, false, "", detached);
    project.name = title;
    if (utf8.encode(JSON.stringify(project)).length > documentBytes)
      fail(413, "Scene and script data exceeds 8 MiB without media.");
    const previous = reuse ? await stored(env, current.object_key) : null;
    key = reuse
      ? group(current.object_key) + "~" + uuid()
      : detached
        ? await pending(env, user, data.upload, fail)
        : "projects/" + uuid();
    let media;
    if (detached) {
      try {
        media = await checkParts(
          env,
          key,
          project,
          previous?.hashes.length ?? data.parts,
          fail,
          previous?.hashes,
        );
      } catch (e) {
        if (e instanceof Response) throw e;
        fail(422, "Invalid project media. Reimport the original assets.");
      }
    }
    text = JSON.stringify(detached ? { project, hashes: media.hashes } : project);
    preview = cover(project, media);
    register = !detached || reuse;
  }
  const now = Date.now();
  const meta = [title, kind, description, preview, key, now];
  const projectId = id || uuid();
  const checksum = await digest(text);
  if (register) await db.prepare("INSERT INTO objects VALUES (?,?,?)").bind(key, checksum, now).run();
  const result = await env.PROJECTS.put(key, text, { onlyIf: { etagDoesNotMatch: "*" } });
  if (!result) fail(409, "Upload already used. Save again.");
  if (!register) await sealUpload(env, key, checksum, now, fail);
  // A conditional write also protects against concurrent uploads from another tab.
  const saved = id
    ? await db
        .prepare(
          `UPDATE drafts SET title=?,kind=?,description=?,cover=?,object_key=?,updated_at=?,revision=revision+1
        WHERE id=? AND owner_id=? AND revision=?`,
        )
        .bind(...meta, id, user.id, data.revision)
        .run()
    : await insertDraft(db, meta, projectId, user.id, request, hash);
  if (!saved.meta.changes) {
    await discard(env, key);
    if (id) conflict();
    if (request) {
      const receipt = await replayCreate(db, user.id, request, hash, fail);
      if (receipt) return json(receipt);
    }
    fail(409, "Your account has 50 projects. Delete a draft to make room.");
  }
  return json({ id: projectId, revision: id ? data.revision + 1 : 1 }, id ? 200 : 201);
}

const roomId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// What a room needs to check frames, without keeping the project.
function roomGame(origin, project) {
  if (project.multiplayer?.enabled !== true)
    fail(422, "Multiplayer is off. Choose a game that supports online play.");
  return {
    ...origin,
    actors: project.actors.length,
    ...(project.scenes.length > 1
      ? {
          scenes: project.scenes.map((s) => s.actors.length),
          scene3d: project.scenes.map((s) => s.world.mode === "ThreeD"),
        }
      : {}),
    capacity: playerLimit(project),
    threeD: project.world.mode === "ThreeD",
  };
}

async function releaseRoom(env, share, key) {
  if (!built(key)) return roomGame({ share }, await read(env, key));
  const { online } = await stored(env, key);
  if (!online) fail(422, "This Web build has no online play. Choose Play instead.");
  return { share, relay: true, capacity: online.players };
}

async function roomRequest(req, env, url, user, csrf, id, action) {
  const create = req.method === "POST" && id === undefined;
  const connect = req.method === "GET" && action === "socket" && roomId.test(id);
  if (!create && !connect) missing();
  if (url.origin !== env.SITE_URL || req.headers.get("origin") !== env.SITE_URL)
    fail(403, "Open the room on Blockloom.");
  if (connect) {
    if (req.headers.get("Upgrade")?.toLowerCase() !== "websocket") fail(426, "Connect using WebSocket.");
    // Browser sockets cannot set X-Loom-CSRF. Validate the offered subprotocol
    // here and forward only the public protocol name to the room.
    const offered =
      req.headers
        .get("Sec-WebSocket-Protocol")
        ?.split(",")
        .map((s) => s.trim()) ?? [];
    if (!offered.includes("loom.v1") || !offered.includes("csrf." + csrf))
      fail(403, "Session changed. Reload before joining.");
  }
  const account = await digest("loom-room:" + user.id);
  const key = (create ? "create:" : "join:") + account;
  if (!(await env.ROOM_LIMIT.limit({ key })).success)
    fail(429, "Too many room requests. Try again in a minute.");
  // A room plays one public release or one starter, never both.
  const [[source, value] = [], ...rest] = url.searchParams;
  if (rest.length || !["share", "example"].includes(source)) missing();
  let game;
  if (source === "example") {
    if (!findExample(value)) missing();
    if (create) game = roomGame({ example: value }, starterProject(value));
  } else {
    if (!roomId.test(value)) missing();
    const release = await publishedGame(env.DB, value);
    if (!release) missing();
    // A submission ID always points to the same immutable project. Recheck
    // publication on every upgrade, but only load the source at creation.
    if (create) game = await releaseRoom(env, value, release.object_key);
  }
  const room = create ? uuid() : id;
  const stub = env.ROOMS.get(env.ROOMS.idFromName(room));
  if (create) {
    const res = await stub.fetch("https://room/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: account, game }),
    });
    if (res.status !== 201) fail(503, "Room creation failed. Try again.");
    return json({ room }, 201);
  }
  return stub.fetch("https://room/socket", {
    headers: {
      Upgrade: "websocket",
      "Sec-WebSocket-Protocol": "loom.v1",
      "X-Loom-User": account,
      "X-Loom-Game": source === "example" ? "example:" + value : value,
      "X-Loom-Name": encodeURIComponent(user.name),
    },
  });
}

async function snapshotBody(req) {
  if (req.headers.get("content-type") !== "application/octet-stream" || !req.body)
    fail(415, "Share from Blockloom. Reload the editor and try again.");
  const tooLarge = "Project too large to share. Remove unused assets and try again.";
  if (Number(req.headers.get("content-length")) > SNAPSHOT_MAX) fail(413, tooLarge);
  const chunks = [];
  let size = 0;
  for await (const chunk of req.body) {
    size += chunk.byteLength;
    if (size > SNAPSHOT_MAX) fail(413, tooLarge);
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(size);
  size = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, size);
    size += chunk.byteLength;
  }
  if (!isLoro(bytes)) fail(415, "Share from Blockloom. Reload the editor and try again.");
  return bytes;
}

// Co-editing rooms. Anyone signed in with the link can join, up to the room's guest limit.
async function editRequest(req, env, url, user, csrf, id, action) {
  const create = req.method === "POST" && id === undefined;
  const connect = req.method === "GET" && action === "socket" && roomId.test(id);
  if (!create && !connect) missing();
  if (url.origin !== env.SITE_URL || req.headers.get("origin") !== env.SITE_URL)
    fail(403, "Open the project in Blockloom.");
  if (connect) {
    if (req.headers.get("Upgrade")?.toLowerCase() !== "websocket") fail(426, "Connect using WebSocket.");
    const offered =
      req.headers
        .get("Sec-WebSocket-Protocol")
        ?.split(",")
        .map((s) => s.trim()) ?? [];
    if (!offered.includes("loom.edit.v1") || !offered.includes("csrf." + csrf))
      fail(403, "Session changed. Reload before joining.");
  }
  const account = await digest("loom-room:" + user.id);
  const key = (create ? "edit-create:" : "edit-join:") + account;
  if (!(await env.ROOM_LIMIT.limit({ key })).success)
    fail(429, "Too many room requests. Try again in a minute.");
  if (create) {
    const snapshot = await snapshotBody(req);
    const room = uuid();
    const res = await env.EDITS.get(env.EDITS.idFromName(room)).fetch("https://room/create", {
      method: "POST",
      headers: { "X-Loom-User": account },
      body: snapshot,
    });
    if (res.status !== 201) fail(503, "Sharing failed. Try again.");
    return json({ room }, 201);
  }
  return env.EDITS.get(env.EDITS.idFromName(id)).fetch("https://room/socket", {
    headers: {
      Upgrade: "websocket",
      "Sec-WebSocket-Protocol": "loom.edit.v1",
      "X-Loom-User": account,
      "X-Loom-Name": encodeURIComponent(user.name),
    },
  });
}

async function api(req, env, url) {
  const db = env.DB;
  const path = url.pathname.slice(5);
  const get = req.method === "GET";
  const player = /^engines\/(player-[a-f0-9]{64}\.pack)(\/frame)?$/.exec(path);
  if (get && path === "engines/current") {
    const current = await env.PROJECTS.get("engines/current.json");
    if (!current) fail(503, "Player unavailable. Try again later.");
    return json(await current.json());
  }
  if (get && player) return engine(env, player[1], player[2], missing);
  if (get && path === "examples") {
    const id = url.searchParams.get("id");
    const listings = id === null ? examples : [findExample(id)].filter(Boolean);
    return json(listings.map(starterListing));
  }
  if (get && (path === "starter" || path.startsWith("examples/"))) {
    if (path === "starter") {
      const project = starterProject();
      return json(url.searchParams.get("mode") === "3d" ? start3D(project) : project);
    }
    const example = starterProject(path.slice(9));
    if (!example) missing();
    return json(example);
  }
  if (get && path === "discover") {
    const kind = url.searchParams.get("kind") || "";
    const search = (url.searchParams.get("q") || "").trim().slice(0, 100);
    const rows = await db
      .prepare(
        `SELECT ${publicFields},s.draft_id AS gameId,s.object_key LIKE 'builds/%' AS hosted FROM submissions s WHERE state='approved'
      AND revision=(SELECT MAX(revision) FROM submissions WHERE draft_id=s.draft_id AND state='approved')
      AND (?='' OR kind=?) AND instr(lower(title || ' ' || author || ' ' || description),lower(?))>0
      ORDER BY reviewed_at DESC,id LIMIT 48`,
      )
      .bind(kind, kind, search)
      .all();
    return json(rows.results);
  }
  const [resource, id, action, extra] = path.split("/");
  if (extra !== undefined || (id !== undefined && path !== "builds/check" && !/^[a-f0-9-]{36}$/.test(id)))
    missing();
  if (get && (resource === "shared" || resource === "games") && id && (!action || resource === "shared")) {
    const row = await approved(db, id, resource === "games", publicFields + ",object_key,s.draft_id AS gameId");
    if (!row) missing();
    if (action) return gamePart(env, row, action, url.searchParams.get("revision"), missing, req);
    const { object_key, ...release } = row;
    if (!built(object_key)) delete release.gameId;
    return read(env, object_key, release);
  }
  const bearer = req.headers.has("authorization");
  const { user, csrf } = bearer ? { user: await desktopUser(req, env, url, fail) } : await identity(req, env);
  if (get && path === "session")
    return json({
      user: user && { name: user.name, admin: user.admin },
      saveProfile: user ? await digest("loom-local-saves:" + user.id) : "guest",
      csrf,
      community: env.COMMUNITY_URL,
      ...(user && env.LOOM_CONNECTED_AGENTS === "1" ? { connectedAgents: true } : {}),
    });
  if (!user) fail(401, "Sign in to your Blockworked account.");
  if (
    !get &&
    !bearer &&
    (req.headers.get("origin") !== env.SITE_URL ||
      url.origin !== env.SITE_URL ||
      req.headers.get("x-loom-csrf") !== csrf)
  ) {
    fail(403, "Session changed. Reload before saving.");
  }
  if (path === "builds/check" && req.method === "POST") {
    const { player } = await body(req, 1024);
    if (!/^player-[a-f0-9]{64}\.pack$/.test(player?.file) || typeof player.file !== "string") missing();
    await checkPlayer(env, player, fail);
    return json({ supported: true });
  }
  if (resource === "builds") {
    if (!id && req.method === "POST")
      return json(await startBuild(env, user, await body(req, 1024 * 1024), fail), 201);
    if (id && action && req.method === "PUT")
      return json(await uploadBuildPart(env, user, id, action, req, fail));
    missing();
  }
  if (resource === "uploads") {
    if (id && !action && get) return json(await uploadStatus(env, user, id, fail));
    if (id && !action && req.method === "DELETE") return json(await cancelUpload(env, user, id, fail));
    if (!id && req.method === "POST") return json({ upload: await beginUpload(env, user, fail) }, 201);
    if (id && action && req.method === "PUT") {
      await storePart(env, user, id, action, await body(req, partBytes + 32), fail);
      return json({ saved: true });
    }
    missing();
  }
  if (resource === "rooms") return roomRequest(req, env, url, user, csrf, id, action);
  if (resource === "edits") return editRequest(req, env, url, user, csrf, id, action);
  if (resource === "projects") {
    if (!id && get) {
      const rows = await db
        .prepare(
          `SELECT ${draftFields},object_key LIKE 'builds/%' AS hosted FROM drafts WHERE owner_id=? ORDER BY updated_at DESC`,
        )
        .bind(user.id)
        .all();
      const releases = await db
        .prepare(
          `SELECT s.id,s.draft_id,s.revision,s.state,s.submitted_at,s.review_note
        FROM submissions s JOIN drafts d ON d.id=s.draft_id WHERE d.owner_id=? ORDER BY s.revision DESC`,
        )
        .bind(user.id)
        .all();
      return json(
        rows.results.map((row) => ({
          ...row,
          releases: releases.results.filter((s) => s.draft_id === row.id),
        })),
      );
    }
    if (!id && req.method === "POST") return store(env, user, await body(req));
    if (id && !action && req.method === "PUT") return store(env, user, await body(req), id);
    if (!id) missing();
    const draft = await owned(db, id, user);
    if (!draft) missing();
    const { object_key, ...metadata } = draft;
    if (action === "cover" && built(object_key)) {
      if (get) return (await readArtwork(env, object_key)) ?? new Response(coverPng(draft.cover), {
        headers: { ...headers, "Content-Type": "image/png" },
      });
      if (req.method === "PUT" && !bearer) {
        const { revision, pixels } = await body(req, 1024 * 1024);
        if (revision !== draft.revision) conflict();
        await saveArtwork(env, object_key, pixels, fail);
        return json({ saved: true });
      }
      missing();
    }
    if (action && get) return gamePart(env, draft, action, url.searchParams.get("revision"), missing, req);
    if (!action && get) return read(env, object_key, metadata);
    if (req.method === "POST" && (action === "publish" || action === "submit")) {
      const data = await body(req);
      if (data.revision !== draft.revision) conflict();
      const game = draft.kind === "game";
      // A stale client's review request must never make a game public.
      if (game !== (action === "publish"))
        fail(409, "Reload My projects to confirm how to share this revision.");
      if (built(object_key)) {
        if (!game || data.shareBuild !== true)
          fail(422, "Confirm sharing this playable build and its assets.");
        const build = await stored(env, object_key);
        validateBuild(build, fail);
        await checkPlayer(env, build.player, fail);
      } else {
        if (data.shareSource !== true) fail(422, "Confirm sharing the entire project source.");
        validate(await read(env, object_key), true, draft.description, packed(object_key));
      }
      const now = Date.now();
      // The existing approved-state constraint requires an actor. Distinguish
      // automatic publication from a human review without changing old rows.
      const release = await db
        .prepare(
          `INSERT INTO submissions(id,author,submitted_at,state,reviewer_id,reviewed_at,
          draft_id,revision,object_key,title,kind,description,cover)
        SELECT ?,?,?,?,?,?,id,revision,object_key,title,kind,description,cover FROM drafts
        WHERE id=? AND owner_id=? AND revision=? AND object_key=? AND kind=?
          AND NOT EXISTS (SELECT 1 FROM submissions s WHERE s.draft_id=drafts.id
            AND s.state='pending' AND s.revision<>drafts.revision)
        ON CONFLICT(draft_id,revision) DO UPDATE SET state=excluded.state,
          reviewer_id=excluded.reviewer_id,reviewed_at=excluded.reviewed_at
        WHERE submissions.state='pending' AND submissions.kind='game' AND excluded.kind='game'
          AND submissions.object_key=excluded.object_key
        RETURNING id,state`,
        )
        .bind(
          uuid(),
          user.name,
          now,
          game ? "approved" : "pending",
          game ? "system:game-publish" : null,
          game ? now : null,
          id,
          user.id,
          draft.revision,
          object_key,
          draft.kind,
        )
        .first();
      const active =
        release ??
        (await db
          .prepare(
            `SELECT s.id,s.state FROM submissions s JOIN drafts d ON d.id=s.draft_id
          WHERE d.id=? AND d.owner_id=? AND d.revision=? AND d.object_key=?
            AND s.revision=d.revision AND s.object_key=d.object_key AND s.kind=d.kind
            AND (s.state='approved' OR (s.kind='app' AND s.state='pending'))`,
          )
          .bind(id, user.id, draft.revision, object_key)
          .first());
      if (!active) fail(409, "Check pending releases or save a new revision before sharing.");
      return json({ ...active, gameUrl: env.SITE_URL + "/?game=" + id }, release ? 201 : 200);
    }
    if (req.method === "DELETE" && !action) {
      const data = await body(req);
      if (data.revision !== draft.revision) conflict();
      const result = await db
        .prepare(
          `DELETE FROM drafts WHERE id=? AND owner_id=? AND revision=?
        AND NOT EXISTS(SELECT 1 FROM submissions WHERE draft_id=? AND state IN ('approved','pending'))`,
        )
        .bind(id, user.id, draft.revision, id)
        .run();
      if (!result.meta.changes) fail(409, "Withdraw active releases before deleting this project.");
      return json({ deleted: true });
    }
  }
  if (resource === "submissions" && id && action === "withdraw" && req.method === "POST") {
    if (!(await db.prepare(withdraw).bind(id, user.id).run()).meta.changes) missing();
    return json({ state: "withdrawn" });
  }
  if (resource === "submissions" && id && action === "remove" && req.method === "POST" && user.admin) {
    const note = reviewNote(await body(req));
    // Discover falls back to earlier public versions, so take down the whole game.
    const removed = await db
      .prepare(
        `UPDATE submissions SET state='rejected', reviewer_id=?, reviewed_at=?, review_note=?
        WHERE state='approved' AND kind='game' AND draft_id=(
          SELECT draft_id FROM submissions WHERE id=? AND state='approved' AND kind='game'
        )`,
      )
      .bind(user.id, Date.now(), note, id)
      .run();
    if (!removed.meta.changes) missing();
    return json({ removed: removed.meta.changes });
  }
  if (resource === "review" && user.admin) {
    if (get && !id)
      return json(
        (
          await db
            .prepare(
              `SELECT ${publicFields},submitted_at FROM submissions s
      WHERE state='pending' AND draft_id NOT IN (SELECT id FROM drafts WHERE owner_id=?) ORDER BY submitted_at LIMIT 48`,
            )
            .bind(user.id)
            .all()
        ).results,
      );
    if (!id || action) missing();
    const row = await db
      .prepare(
        `SELECT ${publicFields},object_key FROM submissions s
      WHERE id=? AND state='pending' AND draft_id NOT IN (SELECT id FROM drafts WHERE owner_id=?)`,
      )
      .bind(id, user.id)
      .first();
    if (!row) missing();
    if (get) return read(env, row.object_key, {});
    if (req.method === "POST") {
      const data = await body(req);
      const { state } = data;
      if (!["rejected", "approved"].includes(state)) fail(422, "Choose Approve or Reject.");
      // An approval carries no note; only a rejection explains itself.
      const note = state === "rejected" ? reviewNote(data) : null;
      if (state === "approved")
        validate(await read(env, row.object_key), true, row.description, packed(row.object_key));
      if (
        !(
          await db
            .prepare(
              "UPDATE submissions SET state=?,reviewer_id=?,reviewed_at=?,review_note=? WHERE id=? AND state='pending'",
            )
            .bind(state, user.id, Date.now(), note, id)
            .run()
        ).meta.changes
      )
        conflict();
      return json({ state });
    }
  }
  missing();
}

// Plain text for the owner. Empty means no reason given.
function reviewNote(data) {
  const note = data?.note ?? "";
  if (typeof note !== "string") fail(422, "The reason must be text.");
  const text = note.trim();
  if (text.length > 500) fail(422, "Keep the reason under 500 characters.");
  if (/[\u0000-\u0009\u000b-\u001f\u007f]/.test(text))
    fail(422, "The reason can't contain control characters.");
  return text || null;
}

// Preview requests never use account cookies, draft metadata or R2 source.
async function publicListing(env, source, id) {
  if (source === "example") {
    const example = findExample(id);
    if (example) return { ...starterListing(example), author: "Blockworked" };
  }
  if ((source === "share" || source === "game") && /^[a-f0-9-]{36}$/.test(id)) {
    const latest = source === "game";
    return approved(
      env.DB,
      id,
      latest,
      (latest ? "draft_id AS id" : "id") + ",title,kind,description,author,cover,object_key",
    );
  }
  return null;
}

const providerPaths = [
  "https://api.anthropic.com/v1/messages",
  "https://openrouter.ai/api/v1/auth/keys",
  "https://openrouter.ai/api/v1/key",
  "https://openrouter.ai/api/v1/chat/completions",
  "http://127.0.0.1:11434/api/tags",
  "http://127.0.0.1:11434/api/chat",
  "http://127.0.0.1:1234/v1/models",
  "http://127.0.0.1:1234/v1/chat/completions",
];

function providerDocument(req, env, url) {
  if (
    url.pathname !== "/studio" ||
    req.method !== "GET" ||
    url.origin !== env.SITE_URL ||
    req.headers.get("Sec-Fetch-Dest") !== "document"
  )
    return false;
  if (env.LOOM_BROWSER_AI === "1") return url.origin === "https://loom.canary.blockworked.com";
  return (
    env.LOOM_BROWSER_AI === "local" &&
    url.protocol === "http:" &&
    url.hostname === "127.0.0.1" &&
    url.port !== ""
  );
}

async function providerStudio(req, env) {
  // A cached strict page cannot supply the opt-in marker on a 304.
  const request = new Request(req);
  request.headers.delete("If-None-Match");
  request.headers.delete("If-Modified-Since");
  const asset = await env.ASSETS.fetch(request);
  const csp = asset.headers.get("Content-Security-Policy");
  if (
    asset.status !== 200 ||
    !/^text\/html(?:;|$)/i.test(asset.headers.get("Content-Type")) ||
    !csp?.includes("; connect-src 'self';")
  )
    return asset;
  const page = new HTMLRewriter()
    .on("title", {
      element(tag) {
        tag.before('<meta name="loom-browser-ai" content="1">', { html: true });
      },
    })
    .transform(asset);
  page.headers.set(
    "Content-Security-Policy",
    csp.replace("; connect-src 'self';", "; connect-src 'self' " + providerPaths.join(" ") + ";"),
  );
  page.headers.delete("ETag");
  page.headers.set("Cache-Control", "no-store");
  return page;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      if (req.headers.has("authorization") && url.pathname !== "/mcp" && !allowed(req, url))
        fail(401, "Use a browser session for this request.");
      if (url.pathname.startsWith("/auth/service/") && url.origin === env.SITE_URL && req.method === "GET") {
        return env.ACCOUNT.exchange(new Request(url, {headers:{Cookie:req.headers.get("Cookie") || ""}}));
      }
      const helpers = { identity, body, read, json, fail, missing, conflict, headers };
      if (enabled(env, url)) {
        const response = await desktopRoute(req, env, url, helpers);
        if (response) return response;
      } else {
        const response = await pausedRoute(req, env, url, helpers);
        if (response) return response;
        if (url.pathname === "/connections" || url.pathname === "/revoke") missing();
      }
      if (agentRoute(url.pathname)) {
        if (env.LOOM_CONNECTED_AGENTS !== "1" || url.origin !== env.SITE_URL) missing();
        return await agents(req, env, url, helpers);
      }
      if (url.pathname.startsWith("/api/")) return await api(req, env, url);
      if (url.pathname.startsWith("/preview/")) {
        const match = /^\/preview\/(share|game|example)\/([a-z0-9-]+)\.png$/.exec(url.pathname);
        if (!match || !["HEAD", "GET"].includes(req.method)) missing();
        const item = await publicListing(env, match[1], match[2]);
        if (!item) missing();
        if (req.method === "GET" && item.object_key && built(item.object_key)) {
          const image = await readArtwork(env, item.object_key);
          if (image) return image;
        }
        return new Response(req.method === "HEAD" ? null : coverPng(item.cover), {
          headers: {
            "Content-Type": "image/png",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
      if (url.pathname === "/") {
        url.pathname = "/community";
        const asset = await env.ASSETS.fetch(new Request(url, req));
        const source = ["share", "game", "draft", "example"].find((key) => url.searchParams.has(key));
        const gameHead = source === "game" && req.method === "HEAD";
        if (!asset.ok || (req.method !== "GET" && !gameHead)) return asset;
        const item = await publicListing(env, source, url.searchParams.get(source));
        if (gameHead) return new Response(null, { status: item ? 200 : 404, headers });
        const page = previewHtml(asset, env.SITE_URL, source, item);
        if (
          (source === "example" || source === "share" || source === "game") &&
          item?.kind === "game"
        ) {
          // Explicitly name the same-site socket for browsers that don't
          // match wss: against 'self'. The sandbox keeps connect-src 'none'.
          const csp = page.headers.get("Content-Security-Policy");
          const socket = env.SITE_URL.replace(/^http/, "ws") + "/api/rooms/";
          if (csp)
            page.headers.set(
              "Content-Security-Policy",
              csp.replace("connect-src 'self';", "connect-src 'self' " + socket + ";"),
            );
        }
        if (source === "game" && !item)
          return new Response(page.body, { status: 404, headers: page.headers });
        return page;
      }
      if (providerDocument(req, env, url)) return await providerStudio(req, env);
      const asset = await env.ASSETS.fetch(new Request(url, req));
      if (url.pathname === "/player-frame" || url.pathname === "/player-frame.html") {
        const frame = new Response(asset.body, asset);
        frame.headers.set(
          "Content-Security-Policy",
          "default-src 'none'; script-src 'self' blob: 'wasm-unsafe-eval'; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-scripts",
        );
        return frame;
      }
      return asset;
    } catch (error) {
      if (error instanceof Response) return error;
      return json({ error: "Service unavailable. Retry in a moment." }, 503);
    }
  },
  async scheduled(event, env) {
    if (env.LOOM_CONNECTED_AGENTS === "1") await cleanAgents(env.DB);
    if (env.LOOM_DESKTOP_PUBLISH === "1") await cleanDesktop(env.DB);
    const stale = await env.DB.prepare(
      `SELECT object_key FROM objects o WHERE created_at < ?
      AND NOT EXISTS(SELECT 1 FROM drafts WHERE object_key=o.object_key)
      AND NOT EXISTS(SELECT 1 FROM submissions WHERE object_key=o.object_key AND state IN ('approved','pending'))
      ORDER BY created_at LIMIT 100`,
    )
      .bind(Date.now() - 86400000)
      .all();
    for (const { object_key } of stale.results) {
      await discard(env, object_key);
    }
  },
};
