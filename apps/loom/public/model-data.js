import { validateDrawing, validateModelSource } from "./art-source.js";
import { reference } from "./media.js";
import { pluginRecord } from "./plugin-data.js";
import { imageArea, imageEdge, totalArea } from "./limits.js";
import { packImage, validateImage, decodeImage } from "./image-codec.js";
import { validateClouds, pruneClouds } from "./cloud-data.js";
import { validateMaterialAsset, validateMaterialLinks } from "./materials.js";
import { prefabScenes } from "./prefab.js";
import { validateAudio } from "./audio.js";
import { validateRig } from "./rig.js";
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

export function imagePixels(rgba, width, height) {
  return width * height <= 4096 ? pack(rgba) : packImage(rgba, width, height);
}

export function unpack(chunks, Type) {
  if (chunks[0] === "rgba1") return new Type(decodeImage(chunks).buffer);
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

// Layers stacked in a model texture's pixels: one per base color texture.
function textureLayers(tex) {
  const bytes = reference(tex.pixels) ? tex.pixels[2] / 2 : length(tex.pixels);
  return bytes / (tex.width * tex.height * 4);
}

export function validateGeometryBuffer(model, key, chunks) {
  if (key === "layer") {
    const layers = textureLayers(model.texture);
    requireValue(unpack(chunks, Uint8Array).every((i) => i < layers));
  } else if (key === "indices") {
    const vertices = (reference(model.positions) ? model.positions[2] / 2 : length(model.positions)) / 6;
    requireValue(unpack(chunks, Uint16Array).every((i) => i < vertices));
  } else if (key === "positions" && model.voxel) {
    const step = positionPrecision / model.voxel.side;
    requireValue(
      unpack(chunks, Int16Array).every((n) => Math.abs(n) <= positionPrecision / 2 && n % step === 0),
    );
  }
}

function validateMesh(model, detached) {
  const sizeOf = (chunks) => {
    if (!detached) return length(chunks);
    requireValue(reference(chunks) && chunks[2] % 2 === 0 && chunks[1] === Math.ceil(chunks[2] / 4096));
    return chunks[2] / 2;
  };
  checkKeys(model, [
    "positions",
    "indices",
    "colors",
    "normals",
    "metalness",
    "roughness",
    "texture",
    "clips",
    ...(model?.skeleton !== undefined ? ["skeleton"] : []),
    ...(model?.voxel !== undefined ? ["voxel"] : []),
  ]);
  const vertices = sizeOf(model.positions) / 6;
  const count = sizeOf(model.indices) / 2;
  requireValue(Number.isInteger(vertices) && vertices >= 3 && vertices <= maxVertices);
  requireValue(count % 3 === 0 && count <= 3 * maxTriangles);
  if (!detached) validateGeometryBuffer(model, "indices", model.indices);
  requireValue(sizeOf(model.colors) === vertices * 3);
  if (model.normals !== null) requireValue(sizeOf(model.normals) === vertices * 3);
  for (const factor of [model.metalness, model.roughness])
    requireValue(Number.isInteger(factor) && factor >= 0 && factor <= 255);
  if (model.texture !== null) {
    const tex = model.texture;
    const layered = tex?.layer !== undefined;
    checkKeys(tex, ["width", "height", "pixels", "uv", ...(layered ? ["layer"] : [])]);
    for (const size of [tex.width, tex.height])
      requireValue(Number.isInteger(size) && size >= 1 && size <= 256);
    // Up to 8 textures (and a white layer for untextured parts) share one 256 x 256 budget.
    const layers = sizeOf(tex.pixels) / (tex.width * tex.height * 4);
    requireValue(
      Number.isInteger(layers) &&
        (layered ? layers >= 2 && layers <= 9 && layers * tex.width * tex.height <= 65536 : layers === 1) &&
        sizeOf(tex.uv) === vertices * 4,
    );
    if (layered) {
      requireValue(sizeOf(tex.layer) === vertices);
      if (!detached) validateGeometryBuffer(model, "layer", tex.layer);
    }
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
    for (const frame of clip.frames) requireValue(sizeOf(frame) === 6 * vertices);
  }
  if (Object.hasOwn(model, "skeleton")) {
    const skin = model.skeleton;
    checkKeys(skin, ["names", "parents", "bind", "weights", "poses"]);
    const { names, parents, bind, weights, poses } = skin;
    requireValue(
      !model.voxel &&
        Array.isArray(names) &&
        names.length > 0 &&
        names.length <= 96 &&
        new Set(names).size === names.length &&
        names.every((n) => typeof n === "string" && /^[a-zA-Z0-9 _.:-]{1,64}$/.test(n)),
    );
    requireValue(
      Array.isArray(parents) &&
        parents.length === names.length &&
        parents.every((i) => Number.isInteger(i) && i >= -1 && i < names.length),
    );
    for (let i = 0; i < names.length; i++) {
      let j = i;
      for (let k = 0; k < names.length && j !== -1; k++) j = parents[j];
      requireValue(j === -1);
    }
    requireValue(length(weights) === vertices * 8);
    const data = unpack(weights, Uint8Array);
    for (let i = 0; i < data.length; i += 8) {
      let sum = 0;
      for (let j = i; j < i + 8; j += 2) {
        requireValue(data[j] < names.length);
        sum += data[j + 1];
      }
      requireValue(sum >= 253 && sum <= 257);
    }
    const frame = (points) =>
      Array.isArray(points) &&
      points.length === names.length &&
      points.every(
        (p) => Array.isArray(p) && p.length === 3 && p.every((x) => Number.isFinite(x) && Math.abs(x) <= 32),
      );
    requireValue(
      frame(bind) &&
        Array.isArray(poses) &&
        poses.length === model.clips.length &&
        poses.every(
          (seq, i) => Array.isArray(seq) && seq.length === model.clips[i].frames.length && seq.every(frame),
        ) &&
        poses.reduce((n, seq) => n + seq.length * names.length, 0) <= 10000,
    );
  }
  if (Object.hasOwn(model, "voxel")) {
    validateVoxel(model.voxel);
    requireValue(model.texture === null && !model.clips.length && model.normals !== null);
    requireValue(vertices % 4 === 0 && count === (vertices / 4) * 6);
    if (!detached) validateGeometryBuffer(model, "positions", model.positions);
  }
  return { names, triangles: count / 3, vertices, cells: (model.voxel?.side ?? 0) ** 3 };
}

const references = (scene) =>
  scene.actors
    .map((a) => a.components.find((c) => c.component === "Look")?.visual)
    .filter((v) => v?.shape === "Model");

export function validateModels(project, detached = false) {
  const assets = new Map();
  if (Object.hasOwn(project, "plugin_resources")) {
    const all = project.plugin_resources;
    requireValue(Array.isArray(all) && all.length > 0);
    // Loom's own records come first; the linked plugins' records follow.
    const own = all.findIndex((r) => r?.plugin !== meshRecord.plugin);
    const records = own < 0 ? all : all.slice(0, own);
    const plugins = own < 0 ? [] : all.slice(own);
    requireValue(records.length <= 4 && plugins.length <= 4);
    const keys = plugins.map((r) => r?.plugin + "/" + r?.type_id);
    requireValue(new Set(keys).size === keys.length);
    for (const record of plugins) pluginRecord(record, library(project));
    const types = records.map((r) => r?.type_id);
    requireValue(
      new Set(types).size === types.length &&
        types.every(
          (t, i) =>
            (i === 0 && t === meshRecord.type_id) ||
            t === graphRecord.type_id ||
            t === libraryRecord.type_id ||
            t === "CloudCoverage",
        ),
    );
  }
  validateLibrary(project, detached);
  validateMaterialLinks(project);
  validateClouds(project);
  validateGraphs(project);
  const record = project.plugin_resources?.[0];
  if (record?.type_id === meshRecord.type_id) {
    checkKeys(record, [...Object.keys(meshRecord), "payload"]);
    requireValue(Object.keys(meshRecord).every((k) => record[k] === meshRecord[k]));
    requireValue(record.payload && Object.getPrototypeOf(record.payload) === Object.prototype);
    for (const [id, model] of Object.entries(record.payload)) {
      requireValue(/^mesh-[a-f0-9]{32}$/.test(id));
      assets.set(id, validateMesh(model, detached));
    }
    requireValue(assets.size > 0 && assets.size <= 64);
  }
  for (const scene of [...project.scenes, ...prefabScenes(project)]) {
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
  pruneClouds(project);
  const models = project.plugin_resources?.[0];
  if (models?.plugin === meshRecord.plugin && models.type_id === meshRecord.type_id) {
    const used = new Set(
      [...project.scenes, ...prefabScenes(project)].flatMap(references).map((v) => v.path),
    );
    for (const key of Object.keys(models.payload))
      if (!used.has(key) && !library(project)[key]) delete models.payload[key];
    if (!Object.keys(models.payload).length) project.plugin_resources.shift();
  }
  if (!project.plugin_resources?.length) delete project.plugin_resources;
}

// Tray entries carry decoded pixels, colors or references to project meshes.
// An imported mesh stays in the tray even while no actor uses it.
export const libraryRecord = { ...meshRecord, type_id: "Library" };
export function library(project, create = false) {
  const records = project.plugin_resources;
  let record = records?.find((r) => r.type_id === libraryRecord.type_id);
  if (!record && create) {
    record = { ...libraryRecord, payload: {} };
    const all = (project.plugin_resources ??= []);
    const external = all.findIndex((entry) => entry.plugin !== meshRecord.plugin);
    all.splice(external < 0 ? all.length : external, 0, record);
  }
  return record?.payload ?? {};
}

export function validateLibrary(project, detached = false) {
  const entries = library(project);
  const record = project.plugin_resources?.find((r) => r.type_id === libraryRecord.type_id);
  if (record) {
    checkKeys(record, [...Object.keys(libraryRecord), "payload"]);
    requireValue(Object.keys(libraryRecord).every((k) => record[k] === libraryRecord[k]));
    requireValue(record.payload && Object.getPrototypeOf(record.payload) === Object.prototype);
    requireValue(Object.keys(entries).length > 0 && Object.keys(entries).length <= 128);
  }
  let pixels = 0,
    folders = 0,
    files = 0;
  const names = new Set(),
    soundNames = new Set();
  const mesh = project.plugin_resources?.[0];
  for (const [id, item] of Object.entries(entries)) {
    requireValue(
      typeof item?.name === "string" &&
        item.name.trim() &&
        item.name.length <= 64 &&
        !/[\x00-\x1f\\/]/.test(item.name),
    );
    const base = ["name"];
    if (Object.hasOwn(item, "folder")) {
      base.push("folder");
      let parent = item.folder;
      for (let depth = 0; ; depth++) {
        requireValue(
          depth < 64 &&
            typeof parent === "string" &&
            /^folder-[a-f0-9]{32}$/.test(parent) &&
            Object.hasOwn(entries, parent),
        );
        if (!Object.hasOwn(entries[parent], "folder")) break;
        parent = entries[parent].folder;
      }
    }
    if (/^folder-[a-f0-9]{32}$/.test(id)) {
      checkKeys(item, base);
      const key = (item.folder ?? "") + "/" + item.name.toLowerCase();
      requireValue(
        ++folders <= 64 && !names.has(key) && !item.name.startsWith(".") && item.name.trim() === item.name,
      );
      names.add(key);
    } else if (/^mesh-[a-f0-9]{32}$/.test(id)) {
      if (Object.hasOwn(item, "builder")) {
        validateModelSource(item.builder);
        base.push("builder");
      }
      checkKeys(item, [...base, "scale"]);
      requireValue(mesh.type_id === meshRecord.type_id && Object.hasOwn(mesh.payload, id));
      requireValue(
        Array.isArray(item.scale) &&
          item.scale.length === 3 &&
          item.scale.every((x) => Number.isFinite(x) && x > 0 && x <= 1e5),
      );
    } else if (/^surface-[a-f0-9]{32}$/.test(id)) {
      checkKeys(item, [...base, "material", "color"]);
      validateMaterialAsset(item);
      const normal = item.material.material.normal_texture;
      if (normal) requireValue(!!entries[normal]?.pixels);
    } else if (/^environment-[a-f0-9]{32}$/.test(id)) {
      checkKeys(item, [...base, "environment"]);
      requireValue(item.environment && Object.getPrototypeOf(item.environment) === Object.prototype);
    } else if (/^prefab-[a-f0-9]{32}$/.test(id)) {
      checkKeys(item, [...base, "mode", "prefab"]);
      requireValue(["TwoD", "ThreeD"].includes(item.mode));
      requireValue(Array.isArray(item.prefab?.components));
    } else if (/^asset-[a-f0-9]{32}$/.test(id)) {
      // A file a plugin record reads, or a script's WebAssembly build, as hex
      // chunks like a sound's samples.
      checkKeys(item, [...base, "data"]);
      requireValue(++files <= 32);
      if (detached && reference(item.data)) continue;
      requireValue(
        Array.isArray(item.data) &&
          item.data.length > 0 &&
          item.data.length <= 8192 &&
          item.data.every(
            (c, i, all) =>
              typeof c === "string" &&
              /^[0-9a-f]+$/.test(c) &&
              (i === all.length - 1 ? c.length <= 4096 && c.length % 2 === 0 : c.length === 4096),
          ),
      );
    } else if (/^audio-[a-f0-9]{32}$/.test(id)) {
      checkKeys(item, [...base, "audio"]);
      validateAudio(item, soundNames, detached);
    } else if (/^rig-[a-f0-9]{32}$/.test(id)) {
      checkKeys(item, [...base, "rig", "images", "clips", "skins", "setup"]);
      validateRig(item, entries);
    } else if (/^palette-[a-f0-9]{32}$/.test(id)) {
      checkKeys(item, [...base, "colors"]);
      requireValue(
        Array.isArray(item.colors) &&
          item.colors.length > 0 &&
          item.colors.length <= 256 &&
          item.colors.every((c) => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c)),
      );
    } else {
      requireValue(/^image-[a-f0-9]{32}$/.test(id));
      if (Object.hasOwn(item, "drawing")) {
        validateDrawing(item);
        base.push("drawing");
      }
      checkKeys(item, [...base, "width", "height", "pixels"]);
      const area = item.width * item.height;
      pixels += area;
      if (
        ![item.width, item.height].every((n) => Number.isInteger(n) && n >= 1 && n <= imageEdge) ||
        area > imageArea ||
        pixels > totalArea
      )
        throw Error(
          "Image dimensions exceed the project budget. Remove unused images or choose smaller files.",
        );
      if (detached && reference(item.pixels)) continue;
      if (item.pixels?.[0] === "rgba1") validateImage(item.pixels, item.width, item.height);
      else requireValue(length(item.pixels) === area * 4);
    }
  }
  requireValue(Object.keys(entries).length - folders <= 64);
  // Game systems are packed the same way.
  for (const system of project.systems ?? [])
    requireValue(/^asset-[a-f0-9]{32}$/.test(system.path) && !!entries[system.path]);
  for (const scene of [...project.scenes, ...prefabScenes(project)])
    for (const actor of scene.actors) {
      // A script is its WebAssembly build, packed as a file like a plugin's.
      for (const script of actor.components.filter((c) => c?.component === "Script"))
        requireValue(/^asset-[a-f0-9]{32}$/.test(script.path) && !!entries[script.path]);
      const visual = actor.components.find((c) => c.component === "Look")?.visual;
      const animation = actor.components.find((c) => c.component === "Animation");
      const material = actor.components.find((c) => c.component === "Material");
      if (material) requireValue(scene.world.mode === "ThreeD");
      const normal = material?.material.normal_texture;
      if (normal) requireValue(!!entries[normal]?.pixels);
      if (visual?.shape === "Tilemap") {
        const map = visual.tilemap;
        const item = entries[map.tileset];
        requireValue(
          !animation &&
            item?.pixels &&
            item.width % map.sheet_columns === 0 &&
            item.height % map.sheet_rows === 0,
        );
        continue;
      }
      if (visual?.shape === "Model" && animation) {
        const clips = mesh?.payload?.[visual.path]?.clips;
        const rag = animation.animation.ragdoll;
        if (rag) {
          const skin = mesh.payload[visual.path].skeleton;
          requireValue(
            skin
              ? rag.bones.every((n) => skin.names.includes(n))
              : visual.path === "mesh-2f931d7c703e485885e1116dcc333ce0",
          );
        }
        requireValue(!animation.animation.rig && Array.isArray(clips));
        for (const clip of animation.animation.clips) {
          const take = clips.find((c) => c.name === (clip.rig_animation || clip.name));
          requireValue(!clip.sheet && take && Math.abs(clip.seconds - take.duration) < 0.0001);
        }
        continue;
      }
      if (visual?.shape !== "Image") {
        requireValue(!animation);
        continue;
      }
      const item = entries[visual.path];
      requireValue(scene.world.mode === "TwoD" && item?.pixels);
      const spec = animation?.animation;
      if (spec?.rig) {
        const rig = entries[spec.rig];
        requireValue(
          rig?.rig &&
            Object.values(rig.images).every(Boolean) &&
            (!spec.skin || rig.skins.includes(spec.skin)),
        );
        for (const c of spec.clips) {
          const take = rig.clips.find((clip) => clip.name === c.rig_animation);
          requireValue(
            (take || (!rig.clips.length && c.rig_animation === "Setup")) &&
              c.sheet.count === 1 &&
              c.durations.length === 1 &&
              Math.abs(c.durations[0] - (take?.seconds ?? 1)) < 0.0001,
          );
        }
      }
      for (const { sheet } of spec?.clips ?? [])
        requireValue(
          sheet.image === visual.path && item.width % sheet.columns === 0 && item.height % sheet.rows === 0,
        );
    }
}
