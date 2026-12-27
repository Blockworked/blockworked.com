import { beginUpload, pending } from "./media-store.js";
import { maxPlayers } from "../public/multiplayer.js";

const object = (value) => value && typeof value === "object" && !Array.isArray(value);
const validText = (value) =>
  typeof value === "string" && value.length > 0 && value.length <= 256 && !/[\x00-\x1f]/.test(value);
const clean = (obj, keys) => object(obj) && Object.keys(obj).every((key) => keys.includes(key));

export function parts(build) {
  return [build.opening, ...Object.values(build.scenes).map((scene) => scene.part)];
}

// Accept a bounded description of data files. Only the release registry supplies executable glue.
export function validateBuild(build, fail) {
  const invalid = () => fail(422, "Invalid Web build. Rebuild with scene streaming enabled.");
  const files = new Set(),
    names = new Set();
  let bytes = 0,
    expanded = 0;
  function part(value, kind) {
    if (
      !clean(value, ["file", "bytes"]) ||
      typeof value.file !== "string" ||
      !value.file.startsWith(kind + "-") ||
      !/^(opening|scene|player)-[a-f0-9]{64}\.pack$/.test(value.file) ||
      names.has(value.file) ||
      !Number.isSafeInteger(value.bytes) ||
      value.bytes < 1
    )
      invalid();
    if (value.bytes > 96 * 1024 * 1024)
      fail(413, "An individual Web pack exceeds 96 MiB. Split the scene or reduce its assets.");
    names.add(value.file);
    if (kind !== "player") bytes += value.bytes;
  }
  if (
    !clean(build, ["version", "boot", "opening", "player", "scenes", "online"]) ||
    build.version !== 1 ||
    !validText(build.boot) ||
    !object(build.scenes) ||
    Object.keys(build.scenes).length > 128 ||
    Object.hasOwn(build.scenes, build.boot) ||
    (build.online !== undefined &&
      (!clean(build.online, ["players"]) ||
        !Number.isInteger(build.online.players) ||
        build.online.players < 2 ||
        build.online.players > maxPlayers))
  )
    invalid();
  part(build.player, "player");
  part(build.opening, "opening");
  for (const [id, scene] of Object.entries(build.scenes)) {
    if (
      !validText(id) ||
      !clean(scene, ["name", "part", "files"]) ||
      !validText(scene.name) ||
      !object(scene.files) ||
      !Object.keys(scene.files).length
    )
      invalid();
    part(scene.part, "scene");
    for (const [path, size] of Object.entries(scene.files)) {
      if (
        !path.startsWith("assets/") ||
        /[\\:\x00-\x1f]/.test(path) ||
        path.split("/").some((s) => !s || s === "." || s === "..") ||
        files.has(path) ||
        !Number.isSafeInteger(size) ||
        size < 0
      )
        invalid();
      files.add(path);
      expanded += size;
    }
  }
  if (bytes > 128 * 1024 * 1024 || expanded > 512 * 1024 * 1024 || files.size > 16384)
    fail(413, "Web build is too large. Remove unused assets or compress the media.");
}

export async function checkPlayer(env, player, fail) {
  const key = "engines/" + player.file;
  if ((await env.PROJECTS.head(key))?.size !== player.bytes || !(await env.PROJECTS.head(key + ".html")))
    fail(422, "Loom does not host this player. Use a supported Blockloom release and Web plugins.");
}

export async function startBuild(env, user, build, fail) {
  validateBuild(build, fail);
  await checkPlayer(env, build.player, fail);
  const upload = await beginUpload(env, user, fail, "builds");
  const key = await pending(env, user, upload, fail, "builds");
  await env.PROJECTS.put(key + "/manifest", JSON.stringify(build), { onlyIf: { etagDoesNotMatch: "*" } });
  return { upload };
}

async function staging(env, user, id, fail) {
  const key = await pending(env, user, id, fail, "builds");
  const file = await env.PROJECTS.get(key + "/manifest");
  if (!file) fail(404, "Upload expired. Start the upload again.");
  return { key, build: await file.json() };
}

export async function uploadBuildPart(env, user, id, file, req, fail) {
  const { key, build } = await staging(env, user, id, fail);
  const part = parts(build).find((p) => p.file === file);
  if (
    !part ||
    req.headers.get("content-type") !== "application/octet-stream" ||
    Number(req.headers.get("content-length")) !== part.bytes ||
    !req.body ||
    req.headers.has("content-encoding")
  )
    fail(422, "Unexpected pack. Check the exported files.");
  const sha256 = file.split("-")[1].slice(0, 64);
  // R2 verifies the compressed digest before making a write visible.
  try {
    await env.PROJECTS.put(key + "/" + file, req.body, { sha256, onlyIf: { etagDoesNotMatch: "*" } });
  } catch {
    fail(422, "Pack upload failed. Verify the file and retry.");
  }
  return { saved: true };
}

export async function completedBuild(env, user, id, build, fail) {
  const staged = await staging(env, user, id, fail);
  if (JSON.stringify(build) !== JSON.stringify(staged.build))
    fail(409, "The build changed. Start the upload again.");
  await checkPlayer(env, build.player, fail);
  const { objects } = await env.PROJECTS.list({ prefix: staged.key + "/" });
  const sizes = new Map(objects.map((o) => [o.key, o.size]));
  for (const part of parts(build)) {
    if (sizes.get(staged.key + "/" + part.file) !== part.bytes)
      fail(422, "Missing game pack. Finish uploading this revision.");
  }
  return staged.key;
}
