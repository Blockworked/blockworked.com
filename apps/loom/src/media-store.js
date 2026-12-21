import { validateGeometryBuffer } from "../public/model-data.js";
import { mediaFields, reference, byteSize } from "../public/media.js";
import { maxParts, partBytes, projectBytes } from "../public/limits.js";
import { streamImage } from "../public/image-codec.js";
import { spriteCover } from "./sprite-cover.js";

const ttl = 2 * 3600000;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const packed = (key) => key.startsWith("packs/");
// A scene-only revision has its own immutable manifest alongside the
// original upload. Only revisions of that owner-checked draft can share it.
export const group = (key) => key.split("~", 1)[0];
const partKey = (key, i) => group(key) + "/" + i;

export async function digest(text) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return new Uint8Array(hash).toHex();
}

async function namespace(user, prefix) {
  return prefix + "/" + (await digest("loom-media:" + user.id)) + "/";
}

export async function beginUpload(env, user, fail, area = "packs") {
  const id = crypto.randomUUID();
  const prefix = await namespace(user, area);
  const now = Date.now();
  const result = await env.DB.prepare(
    `INSERT INTO objects (object_key,sha256,created_at)
    SELECT ?,'',? WHERE (SELECT count(*) FROM objects WHERE object_key>=? AND object_key<? AND sha256='' AND created_at>?) < 5`,
  )
    .bind(prefix + id, now, prefix, prefix + "g", now - ttl)
    .run();
  if (!result.meta.changes) fail(429, "Too many unfinished uploads. Try again later.");
  return id;
}

async function unfinished(env, user, id, fail, area = "packs") {
  if (typeof id !== "string" || !uuid.test(id)) fail(400, "Invalid upload.");
  const key = (await namespace(user, area)) + id;
  const row = await env.DB.prepare(
    "SELECT created_at FROM objects WHERE object_key=? AND sha256='' AND created_at>?",
  )
    .bind(key, Date.now() - ttl)
    .first();
  if (!row) fail(404, "Upload expired. Save again.");
  return { key, expiresAt: row.created_at + ttl };
}

export async function pending(env, user, id, fail, area = "packs") {
  return (await unfinished(env, user, id, fail, area)).key;
}

export async function uploadStatus(env, user, upload, fail) {
  const { key, expiresAt } = await unfinished(env, user, upload, fail);
  const prefix = key + "/";
  const { objects } = await env.PROJECTS.list({ prefix, include: ["customMetadata"] });
  const details = [];
  for (const part of objects) {
    const index = Number(part.key.slice(prefix.length));
    let sha256 = part.customMetadata?.sha256;
    if (!sha256) {
      // Older clients may have started an upload before metadata was stored.
      const object = await env.PROJECTS.get(part.key);
      if (!object) fail(404, "Upload unavailable. Save again.");
      sha256 = await digest(await object.text());
    }
    details.push({ index, size: part.size, sha256 });
  }
  details.sort((a, b) => a.index - b.index);
  return { upload, expiresAt, parts: details.map((part) => part.index), details };
}

export async function cancelUpload(env, user, id, fail) {
  const key = await pending(env, user, id, fail);
  // Race the seal in D1. Keep a cleanup record for late in-flight R2 writes.
  const cutoff = Date.now() - ttl;
  const result = await env.DB.prepare(
    "UPDATE objects SET created_at=? WHERE object_key=? AND sha256='' AND created_at>?",
  )
    .bind(cutoff, key, cutoff)
    .run();
  if (!result.meta.changes) fail(404, "Upload unavailable. Check your saved projects.");
  const { objects } = await env.PROJECTS.list({ prefix: key + "/" });
  await env.PROJECTS.delete([key, ...objects.map((part) => part.key)]);
  return { cancelled: true };
}

export async function sealUpload(env, key, checksum, now, fail) {
  const seal = await env.DB.prepare(
    "UPDATE objects SET sha256=?,created_at=? WHERE object_key=? AND sha256='' AND created_at>?",
  )
    .bind(checksum, now, key, Date.now() - ttl)
    .run();
  if (!seal.meta.changes) fail(409, "Upload expired. Save again.");
}

export async function storePart(env, user, id, index, body, fail) {
  if (!/^(0|[1-9][0-9]?)$/.test(index) || Number(index) >= maxParts) fail(400, "Invalid part number.");
  const key = await pending(env, user, id, fail);
  const chunks = body.chunks;
  if (
    !Array.isArray(chunks) ||
    !chunks.length ||
    chunks.length > 16384 ||
    chunks.some((c) => typeof c !== "string" || !/^[a-zA-Z0-9+.]{1,8192}={0,2}$/.test(c) || c.length > 8192)
  )
    fail(422, "Invalid media part.");
  const text = JSON.stringify(chunks);
  if (text.length > partBytes) fail(413, "Media part too large.");
  const result = await env.PROJECTS.put(partKey(key, index), text, {
    onlyIf: { etagDoesNotMatch: "*" },
    customMetadata: { sha256: await digest(text) },
  });
  if (!result) fail(409, "Media part already uploaded.");
}

// Validate every byte once before sealing the revision. The decoder only
// borrows the current part and one decoded block, even for a 4K photograph.
export async function checkParts(env, key, project, count, fail, expected) {
  if (!Number.isInteger(count) || count < 1 || count > maxParts) fail(422, "Invalid part count.");
  const fields = [...mediaFields(project)];
  let total = byteSize(project);
  for (const { item, key: field } of fields) {
    const ref = item[field];
    if (!reference(ref)) fail(422, "Expected a project media reference.");
    total += ref[2] + 3 * ref[1] + 1 - JSON.stringify(ref).length;
  }
  if (total > projectBytes) fail(413, "Project exceeds 128 MiB.");
  const opening = project.scenes.find((s) => s.id === project.default_scene);
  const samples = new Map();
  spriteCover({ ...project, actors: opening.actors }, samples);
  const meshes = project.plugin_resources?.find((r) => r.type_id === "Meshes")?.payload;
  // Keep just the opening poses used by the gallery. Every asset still
  // gets checked, including geometry not placed in the starting scene.
  const poses = new Set(),
    models = new Map();
  let textureBudget = 4 * 1024 * 1024;
  for (const actor of opening.actors) {
    const visual = actor.components.find((c) => c.component === "Look").visual;
    if (visual.shape !== "Model") continue;
    const id = visual.path;
    const mesh = meshes[id];
    const pose = Math.max(
      0,
      mesh.clips.findIndex((c) => c.name === visual.animation),
    );
    poses.add(id + "/" + pose + "/0");
    if (models.has(id)) continue;
    const bytes = mesh.texture?.pixels[2] ?? 0;
    const texture = mesh.texture && bytes <= textureBudget ? { ...mesh.texture } : null;
    if (texture) textureBudget -= bytes;
    models.set(id, { ...mesh, texture, clips: mesh.clips.map((c) => ({ ...c, frames: [] })) });
  }
  let part = [],
    pos = 0;
  const hashes = [];
  async function refill() {
    if (hashes.length >= count) fail(422, "Incomplete media upload.");
    const object = await env.PROJECTS.get(partKey(key, hashes.length));
    if (!object || object.size > partBytes) fail(422, "Missing media part.");
    const text = await object.text();
    const hash = await digest(text);
    if (object.customMetadata?.sha256 && object.customMetadata.sha256 !== hash)
      fail(422, "Damaged media part. Start a new upload.");
    if (expected && expected[hashes.length] !== hash) fail(503, "Project integrity check failed.");
    hashes.push(hash);
    part = JSON.parse(text);
    pos = 0;
  }
  for (const { item, key: field, path, kind, id, clip } of fields) {
    const [, n, chars] = item[field];
    let remaining = chars;
    if (kind === "pixels") {
      const points = samples.get(path);
      const offsets = points ? [...points.keys()].sort((a, b) => a - b) : [];
      let i = 0,
        start = 0,
        chunks = 0;
      const decoder = streamImage(n, item.width * item.height * 4);
      for (let step = decoder.next(); !step.done;) {
        if (step.value === null) {
          if (pos === part.length) await refill();
          const chunk = part[pos++];
          remaining -= chunk.length;
          chunks++;
          step = decoder.next(chunk);
        } else {
          const data = step.value;
          const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
          while (i < offsets.length && offsets[i] < start + data.length) {
            const offset = offsets[i++];
            points.set(offset, view.getUint32(offset - start));
          }
          start += data.length;
          step = decoder.next();
        }
      }
      if (chunks !== n) fail(422, "Invalid image chunks.");
    } else {
      const chunks = [];
      for (let i = 0; i < n; i++) {
        if (pos === part.length) await refill();
        const chunk = part[pos++];
        if (chunk.length !== Math.min(remaining, 4096) || !/^[0-9a-f]+$/.test(chunk))
          fail(422, "Invalid audio or animation data.");
        remaining -= chunk.length;
        chunks.push(chunk);
      }
      const model = models.get(id);
      if (kind === "geometry") {
        validateGeometryBuffer(meshes[id], field, chunks);
        if (model) {
          if (field === "pixels" || field === "uv" || field === "layer") {
            if (model.texture) model.texture[field] = chunks;
          } else model[field] = chunks;
        }
      } else if (kind === "frame" && poses.has(path)) model.clips[clip].frames[0] = chunks;
    }
    if (remaining !== 0) fail(422, "Media size mismatch.");
  }
  if (hashes.length !== count || pos !== part.length) fail(422, "Unexpected media data.");
  return { hashes, samples, models };
}

export function streamProject(env, key, metadata, manifest, headers) {
  let index = -1;
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      async pull(controller) {
        if (index === -1) {
          const prefix = JSON.stringify({ ...metadata, project: manifest.project });
          controller.enqueue(encoder.encode(prefix.slice(0, -1) + ',"media":['));
        } else if (index < manifest.hashes.length) {
          const object = await env.PROJECTS.get(partKey(key, index));
          if (!object || object.size > partBytes) throw Error("Missing project media");
          const text = await object.text();
          if ((await digest(text)) !== manifest.hashes[index]) throw Error("Corrupt project media");
          controller.enqueue(encoder.encode((index ? "," : "") + text));
        } else {
          controller.enqueue(encoder.encode("]}"));
          controller.close();
        }
        index++;
      },
    }),
    { headers: { ...headers, "Content-Type": "application/json" } },
  );
}

export async function discard(env, key) {
  if (key.startsWith("builds/")) {
    const { objects } = await env.PROJECTS.list({ prefix: key + "/" });
    if (objects.length) await env.PROJECTS.delete(objects.map((item) => item.key));
  }
  if (packed(key)) {
    const prefix = group(key);
    const other = await env.DB.prepare(
      "SELECT 1 FROM objects WHERE object_key>=? AND object_key<? AND object_key<>? LIMIT 1",
    )
      .bind(prefix, prefix + "~g", key)
      .first();
    if (!other) {
      const items = await env.PROJECTS.list({ prefix: prefix + "/" });
      if (items.objects.length) await env.PROJECTS.delete(items.objects.map((o) => o.key));
    }
  }
  await env.PROJECTS.delete(key);
  await env.DB.prepare("DELETE FROM objects WHERE object_key=?").bind(key).run();
}
