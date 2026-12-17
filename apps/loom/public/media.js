import { partBytes, projectBytes, documentBytes } from "./limits.js";

// Payload order is independent of the JSON key order used by Rust or a client.
export function* mediaFields(project) {
  const records = project.plugin_resources ?? [];
  for (const type of ["Library", "Meshes"]) {
    const entries = records.find((r) => r.type_id === type)?.payload ?? {};
    for (const id of Object.keys(entries).sort()) {
      const item = entries[id];
      if (type === "Meshes") {
        for (const key of ["positions", "indices", "colors", "normals"])
          if (item[key]) yield { item, key, path: id + "/" + key, kind: "geometry", id };
        if (item.texture)
          for (const key of ["pixels", "uv", "layer"])
            if (item.texture[key]) yield { item: item.texture, key, path: id + "/" + key, kind: "geometry", id };
        for (const [i, clip] of (item.clips ?? []).entries()) {
          if (!Array.isArray(clip.frames) || clip.frames.length > 120)
            throw Error("Invalid animation frames.");
          for (let j = 0; j < clip.frames.length; j++)
            yield { item: clip.frames, key: j, path: id + "/" + i + "/" + j, kind: "frame", id, clip: i };
        }
      } else if (id.startsWith("audio-")) yield { item, key: "audio", path: id, kind: "audio" };
      else if (id.startsWith("asset-")) yield { item, key: "data", path: id, kind: "asset" };
      else if (id.startsWith("image-") && ["rgba1", "media1"].includes(item.pixels?.[0]))
        yield { item, key: "pixels", path: id, kind: "pixels" };
    }
  }
}

// The files a game packs for its plugins and scripts, as bytes. The player
// takes them beside the project, which carries only references to them.
export function assetFiles(project) {
  const library = project.plugin_resources?.find((r) => r.type_id === "Library")?.payload ?? {};
  const files = [];
  for (const [id, item] of Object.entries(library)) {
    if (!id.startsWith("asset-") || !Array.isArray(item.data) || reference(item.data)) continue;
    const hex = item.data.join("");
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
    files.push([id, bytes]);
  }
  return files;
}

export function reference(value) {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value[0] === "media1" &&
    Number.isSafeInteger(value[1]) &&
    value[1] > 0 &&
    value[1] <= 12000 &&
    Number.isSafeInteger(value[2]) &&
    value[2] > 0 &&
    value[2] <= value[1] * 8192
  );
}

function copyManifest(project) {
  if (!project.plugin_resources) return { ...project };
  return {
    ...project,
    plugin_resources: project.plugin_resources.map((record) => {
      if (!["Library", "Meshes"].includes(record.type_id)) return record;
      const payload = Object.fromEntries(
        Object.entries(record.payload).map(([id, entry]) => {
          const copy = { ...entry };
          if (entry.texture) copy.texture = { ...entry.texture };
          if (record.type_id === "Meshes" && entry.clips)
            copy.clips = entry.clips.map((clip) => ({ ...clip, frames: clip.frames.slice() }));
          return [id, copy];
        }),
      );
      return { ...record, payload };
    }),
  };
}

export function separate(project) {
  const manifest = copyManifest(project);
  const media = new Map();
  let extra = 0;
  for (const { item, key, path } of mediaFields(manifest)) {
    const chunks = item[key];
    if (
      !Array.isArray(chunks) ||
      chunks[0] === "media1" ||
      !chunks.length ||
      chunks.some((chunk) => typeof chunk !== "string" || !chunk.length || chunk.length > 8192)
    )
      throw Error("Invalid project media. Reimport the original asset.");
    const chars = chunks.reduce((n, c) => n + c.length, 0);
    const ref = ["media1", chunks.length, chars];
    extra += chars + chunks.length * 3 + 1 - JSON.stringify(ref).length;
    item[key] = ref;
    media.set(path, chunks);
  }
  return { manifest, media, extra };
}

export function restore(project, media) {
  for (const { item, key, path } of mediaFields(project)) {
    if (!reference(item[key])) continue;
    const chunks = media.get(path);
    if (!chunks || chunks.length !== item[key][1]) throw Error("Missing project media. Reopen the project.");
    item[key] = chunks;
  }
  return project;
}

export function byteSize(value) {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

export function measure(project) {
  const pack = separate(project);
  const size = byteSize(pack.manifest);
  return { ...pack, size, bytes: size + pack.extra };
}
export function withinBudget(pack) {
  if (pack.bytes > projectBytes) throw Error("Project exceeds 128 MiB. Remove unused assets first.");
  if (pack.size > documentBytes)
    throw Error("Scene and script data exceeds 8 MiB without media. Simplify the project.");
}

export function* parts(media) {
  let part = [],
    size = 2;
  for (const chunks of media.values())
    for (const chunk of chunks) {
      if (size + chunk.length + 3 > partBytes) {
        yield part;
        part = [];
        size = 2;
      }
      part.push(chunk);
      size += chunk.length + 3;
    }
  if (part.length) yield part;
}

export function joinMedia(project, parts) {
  const chunks = parts.flat();
  let at = 0;
  for (const { item, key } of mediaFields(project)) {
    if (!reference(item[key])) continue;
    const count = item[key][1];
    item[key] = chunks.slice(at, at + count);
    at += count;
  }
  if (at !== chunks.length) throw Error("Incomplete project download. Try again.");
  return project;
}

// The immutable encoded buffers can be shared between input gestures.
export function copyProject(project) {
  const { manifest, media } = separate(project);
  return restore(structuredClone(manifest), media);
}
