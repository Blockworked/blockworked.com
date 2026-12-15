import { graphRecord, pruneGraphs, validateGraphs } from "./shader-graph.js";

// Meshes survive the native project codec as one data-only record. Each path
// names a project entry, never a URL, filesystem path or original filename.
export const meshRecord = { plugin: "com.blockworked.loom", type_id: "Meshes", schema_version: 1 };
export const maxVertices = 16000,
  maxTriangles = 24000;
export const positionPrecision = 2048;
const chunkLength = 4096;

const hex = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));
export function pack(array) {
  const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
  const chunks = [];
  for (let i = 0; i < bytes.length; i += chunkLength / 2) {
    chunks.push(Array.from(bytes.subarray(i, i + chunkLength / 2), (v) => hex[v]).join(""));
  }
  return chunks;
}

export function unpack(chunks, Type) {
  const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length / 2, 0));
  let offset = 0;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i += 2) bytes[offset++] = parseInt(chunk.slice(i, i + 2), 16);
  }
  return new Type(bytes.buffer);
}

function requireValue(valid) {
  if (!valid) throw new Error("Unsupported 3D model. Import a smaller self-contained OBJ or GLB file.");
}
function checkKeys(value, keys) {
  requireValue(value && Object.getPrototypeOf(value) === Object.prototype);
  requireValue(Object.keys(value).length === keys.length && keys.every((k) => Object.hasOwn(value, k)));
}
function length(chunks) {
  requireValue(Array.isArray(chunks) && chunks.length > 0 && chunks.length <= 256);
  let n = 0;
  for (const c of chunks) {
    requireValue(
      typeof c === "string" && c.length <= chunkLength && c.length % 2 === 0 && /^[a-f0-9]+$/.test(c),
    );
    n += c.length / 2;
  }
  return n;
}

// The renderer uses baked geometry. Static colliders use the linked plugin's grid.
export function validateVoxel(recipe) {
  checkKeys(recipe, ["side", "seed", "preset", "edits"]);
  const { side, seed, preset, edits } = recipe;
  requireValue([8, 16, 32].includes(side) && ["island", "flat", "caves"].includes(preset));
  requireValue(Number.isInteger(seed) && seed >= -2147483648 && seed <= 2147483647);
  requireValue(Array.isArray(edits) && edits.length <= 512);
  const seen = new Set();
  for (const edit of edits) {
    requireValue(Array.isArray(edit) && edit.length === 4 && edit.every(Number.isInteger));
    const cell = edit.slice(0, 3);
    requireValue(cell.every((v) => v >= 0 && v < side) && edit[3] >= 0 && edit[3] <= 7);
    requireValue(!seen.has(cell.join()));
    seen.add(cell.join());
  }
}

function validateMesh(model) {
  checkKeys(model, [
    "positions",
    "indices",
    "colors",
    "normals",
    "metalness",
    "roughness",
    "texture",
    "clips",
    ...(model?.voxel !== undefined ? ["voxel"] : []),
  ]);
  const vertices = length(model.positions) / 6;
  const count = length(model.indices) / 2;
  requireValue(Number.isInteger(vertices) && vertices >= 3 && vertices <= maxVertices);
  requireValue(count % 3 === 0 && count <= 3 * maxTriangles);
  requireValue(unpack(model.indices, Uint16Array).every((i) => i < vertices));
  requireValue(length(model.colors) === vertices * 3);
  if (model.normals !== null) requireValue(length(model.normals) === vertices * 3);
  for (const factor of [model.metalness, model.roughness])
    requireValue(Number.isInteger(factor) && factor >= 0 && factor <= 255);
  if (model.texture !== null) {
    const tex = model.texture;
    checkKeys(tex, ["width", "height", "pixels", "uv"]);
    for (const size of [tex.width, tex.height])
      requireValue(Number.isInteger(size) && size >= 1 && size <= 256);
    requireValue(length(tex.pixels) === tex.width * tex.height * 4 && length(tex.uv) === vertices * 4);
  }
  requireValue(Array.isArray(model.clips) && model.clips.length <= 8);
  const names = new Set();
  for (const clip of model.clips) {
    checkKeys(clip, ["name", "duration", "frames"]);
    requireValue(
      typeof clip.name === "string" && /^[A-Za-z0-9 _.-]{1,48}$/.test(clip.name) && !names.has(clip.name),
    );
    names.add(clip.name);
    requireValue(Number.isFinite(clip.duration) && clip.duration > 0 && clip.duration <= 3600);
    requireValue(Array.isArray(clip.frames) && clip.frames.length >= 2 && clip.frames.length <= 120);
    for (const frame of clip.frames) requireValue(length(frame) === 6 * vertices);
  }
  if (Object.hasOwn(model, "voxel")) {
    validateVoxel(model.voxel);
    requireValue(model.texture === null && !model.clips.length && model.normals !== null);
    requireValue(vertices % 4 === 0 && count === (vertices / 4) * 6);
    const step = positionPrecision / model.voxel.side;
    requireValue(
      unpack(model.positions, Int16Array).every(
        (n) => Math.abs(n) <= positionPrecision / 2 && n % step === 0,
      ),
    );
  }
  return { names, triangles: count / 3, vertices, cells: (model.voxel?.side ?? 0) ** 3 };
}

const references = (scene) =>
  scene.actors
    .map((a) => a.components.find((c) => c.component === "Look")?.visual)
    .filter((v) => v?.shape === "Model");

export function validateModels(project) {
  const assets = new Map();
  if (Object.hasOwn(project, "plugin_resources")) {
    const records = project.plugin_resources;
    requireValue(Array.isArray(records) && (records.length === 1 || records.length === 2));
    requireValue(
      records[0]?.type_id === meshRecord.type_id ||
        (records.length === 1 && records[0]?.type_id === graphRecord.type_id),
    );
    if (records.length === 2) requireValue(records[1]?.type_id === graphRecord.type_id);
  }
  validateGraphs(project);
  const record = project.plugin_resources?.[0];
  if (record?.type_id === meshRecord.type_id) {
    checkKeys(record, [...Object.keys(meshRecord), "payload"]);
    requireValue(Object.keys(meshRecord).every((k) => record[k] === meshRecord[k]));
    requireValue(record.payload && Object.getPrototypeOf(record.payload) === Object.prototype);
    for (const [id, model] of Object.entries(record.payload)) {
      requireValue(/^mesh-[a-f0-9]{32}$/.test(id));
      assets.set(id, validateMesh(model));
    }
    requireValue(assets.size > 0 && assets.size <= 64);
  }
  for (const scene of project.scenes) {
    let cells = 0,
      triangles = 0,
      vertices = 0;
    for (const visual of references(scene)) {
      checkKeys(visual, ["shape", "path", "scale", "tint", "animation"]);
      const asset = assets.get(visual.path);
      requireValue(
        scene.world.mode === "ThreeD" &&
          asset &&
          typeof visual.tint === "string" &&
          /^#[a-f0-9]{6}$/i.test(visual.tint),
      );
      requireValue(
        Array.isArray(visual.scale) &&
          visual.scale.length === 3 &&
          visual.scale.every((n) => Number.isFinite(n) && n > 0 && n <= 1e5),
      );
      requireValue(visual.animation === "" || asset.names.has(visual.animation));
      cells += asset.cells;
      triangles += asset.triangles;
      vertices += asset.vertices;
    }
    if (cells > 65536) throw new Error("Too many voxels: reduce the grid size or split the scene.");
    requireValue(triangles <= 120000 && vertices <= 100000);
  }
}

export function pruneModels(project) {
  pruneGraphs(project);
  const models = project.plugin_resources?.[0];
  if (models?.plugin === meshRecord.plugin && models.type_id === meshRecord.type_id) {
    const used = new Set(project.scenes.flatMap(references).map((v) => v.path));
    for (const key of Object.keys(models.payload)) if (!used.has(key)) delete models.payload[key];
    if (!Object.keys(models.payload).length) project.plugin_resources.shift();
  }
  if (!project.plugin_resources?.length) delete project.plugin_resources;
}
