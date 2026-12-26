// Only selected local files enter the loader. Saved projects contain a bounded
// triangle stream and sampled poses, so viewers never parse the original GLB.
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  AnimationMixer,
  Box3,
  TextureLoader,
  LoadingManager,
  Matrix3,
  Vector3,
  LoopOnce,
} from "three/webgpu";
import { maxTriangles, maxVertices, pack, positionPrecision } from "../public/model-data.js";

function requireModel(ok, message = "Choose a valid OBJ or uncompressed, self-contained GLB file.") {
  if (!ok) throw new Error(message);
}
const count = (n) => Math.round(n).toLocaleString("en-US");
function limits(vertices, triangles) {
  requireModel(
    vertices <= maxVertices,
    `Simplify the model to at most 16,000 vertices (it has ${count(vertices)} after splitting at UV seams and hard edges).`,
  );
  requireModel(triangles <= maxTriangles, `Simplify the model to at most 24,000 triangles (it has ${count(triangles)}).`);
}

function parseOBJ(bytes) {
  const positions = [],
    indices = [],
    colors = [];
  const lines = new TextDecoder().decode(bytes).split("\n");
  for (const [number, text] of lines.entries()) {
    const at = (what) => `Fix line ${count(number + 1)} of the OBJ: ${what}.`;
    const line = text.split("#", 1)[0].trim();
    if (!line) continue;
    requireModel(line.length <= 65536, at("keep it under 64 KiB"));
    const [kind, ...values] = line.split(/\s+/);
    if (kind === "v") {
      requireModel(
        values.length >= 3 && values.every((v) => Number.isFinite(Number(v))),
        at("give each vertex three finite coordinates"),
      );
      positions.push(...values.slice(0, 3).map(Number));
      const color = values.length === 6 ? values.slice(3).map(Number) : [1, 1, 1];
      colors.push(...color.map(byte));
    } else if (kind === "f") {
      const face = values.map((value) => {
        const n = Number(value.split("/", 1)[0]);
        const i = n < 0 ? positions.length / 3 + n : n - 1;
        requireModel(Number.isInteger(i) && i >= 0 && i < positions.length / 3, at("point each face at a vertex listed above it"));
        return i;
      });
      requireModel(face.length >= 3, at("give each face at least three vertices"));
      for (let i = 1; i + 1 < face.length; i++) indices.push(face[0], face[i], face[i + 1]);
    }
    if (positions.length / 3 > maxVertices)
      limits(lines.filter((l) => /^\s*v\s/.test(l)).length, indices.length / 3);
    limits(positions.length / 3, indices.length / 3);
  }
  return encode(positions, indices, colors, null, null, 0, 0.75);
}

function byte(v) {
  requireModel(Number.isFinite(v));
  return Math.round(Math.max(0, Math.min(1, v)) * 255);
}

export function encode(positions, indices, colors, normals, texture, metalness, roughness) {
  requireModel(positions.length >= 9 && indices.length >= 3, "Give the model at least one triangle.");
  requireModel(indices.length % 3 === 0, "Use whole triangles for every face.");
  requireModel(positions.every(Number.isFinite), "Remove broken vertex positions (not a number or infinite).");
  requireModel(
    positions.every((n) => Math.abs(n) <= 1e6),
    "Move the model within 1,000,000 units of its origin.",
  );
  const bounds = new Box3().setFromArray(positions);
  const center = bounds.getCenter(new Vector3()).toArray();
  const scale = bounds
    .getSize(new Vector3())
    .toArray()
    .map((v) => Math.max(0.01, v));
  requireModel(
    scale.every((n) => n <= 1e5),
    "Scale the model below 100,000 units across.",
  );
  const frame = (points) =>
    pack(
      Int16Array.from(points, (v, i) => {
        const n = Math.round(((v - center[i % 3]) / scale[i % 3]) * positionPrecision);
        requireModel(
          Number.isFinite(n) && Math.abs(n) <= 32767,
          "Reduce the animation travel relative to the mesh bounds.",
        );
        return n;
      }),
    );
  return {
    scale,
    center,
    frame,
    model: {
      positions: frame(positions),
      indices: pack(Uint16Array.from(indices)),
      colors: pack(Uint8Array.from(colors)),
      normals: normals ? pack(Int8Array.from(normals, (n) => Math.round(n * 127))) : null,
      metalness: byte(metalness),
      roughness: byte(roughness),
      texture,
      clips: [],
    },
  };
}

// Validate image dimensions before invoking the browser decoder.
function checkImage(view, mime) {
  const u16 = (i) => view.getUint16(i);
  const size = (x, y) =>
    requireModel(
      x > 0 && y > 0 && x <= 4096 && y <= 4096,
      "Resize embedded textures to 4096 pixels or smaller.",
    );
  if (mime === "image/png" && view.getUint32(0) === 0x89504e47 && view.getUint32(12) === 0x49484452) {
    return size(view.getUint32(16), view.getUint32(20));
  }
  if (mime === "image/jpeg" && u16(0) === 0xffd8) {
    for (let i = 2; i + 9 < view.byteLength && view.getUint8(i) === 255; i += 2 + u16(i + 2)) {
      if ([192, 193, 194].includes(view.getUint8(i + 1))) return size(u16(i + 5), u16(i + 7));
    }
  }
  throw new Error("Embed a PNG or JPEG base color texture.");
}

// Required extensions that only change shading. The importer keeps base color,
// metalness and roughness, so these drop out like they do in desktop export.
const shadingOnly = (name) => name.startsWith("KHR_materials_") || name === "KHR_lights_punctual";
function rejectExtension(name, required) {
  if (shadingOnly(name) || (!required && name === "KHR_texture_transform")) return;
  const reasons = {
    KHR_draco_mesh_compression: "Export the model without Draco mesh compression.",
    EXT_meshopt_compression: "Export the model without meshopt compression.",
    KHR_mesh_quantization: "Export the model without mesh quantization (for gltfpack, add -noq).",
    KHR_texture_transform: "Bake texture offsets, scales and rotations into the model's UVs.",
  };
  if (Object.hasOwn(reasons, name)) throw new Error(reasons[name]);
  if (["KHR_texture_basisu", "EXT_texture_webp", "EXT_texture_avif"].includes(name))
    throw new Error(`Embed base color textures as PNG or JPEG instead of ${name}.`);
  throw new Error(`Export the model without the${required ? " required" : ""} glTF extension ${name}.`);
}

// Checks the GLB before three.js sees it, so a rejected file names its reason.
// Returns the bytes to load: spec-gloss materials become base color materials.
export function inspectGLB(bytes) {
  const header = new DataView(bytes);
  const word = (i) => (i + 4 <= bytes.byteLength ? header.getUint32(i, true) : -1);
  if (word(0) !== 0x46546c67) {
    const text = new TextDecoder().decode(new Uint8Array(bytes, 0, Math.min(64, bytes.byteLength))).trimStart();
    throw new Error(
      text.startsWith("{")
        ? "Export the model as a binary GLB with its buffers and textures inside, not a .gltf."
        : "Export the model as a binary glTF 2.0 file (GLB).",
    );
  }
  requireModel(word(4) === 2, "Export the model as glTF 2.0.");
  requireModel(
    word(8) === bytes.byteLength && word(16) === 0x4e4f534a,
    "Re-export the model: its GLB file is cut short or damaged.",
  );
  const end = 20 + word(12);
  requireModel(end <= 2 * 1024 * 1024, "Keep the model's glTF JSON under 2 MiB.");
  requireModel(
    word(end + 4) === 0x004e4942 && end + 8 + word(end) === bytes.byteLength,
    "Embed the model's buffer in the GLB.",
  );
  const reasons = {
    uri: "Embed each buffer and texture in the GLB instead of separate files.",
    sparse: "Export the model without sparse accessors.",
  };
  let doc;
  try {
    doc = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, word(12))), (key, value) => {
      if (Object.hasOwn(reasons, key)) throw new Error(reasons[key]);
      if (key === "extensions" && value && typeof value === "object")
        for (const name of Object.keys(value)) rejectExtension(name, false);
      requireModel(
        !["__proto__", "constructor", "prototype"].includes(key),
        "Re-export the model: its glTF JSON uses a reserved key.",
      );
      return value;
    });
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Error("Re-export the model: its glTF JSON is invalid.");
  }
  requireModel(doc?.asset?.version === "2.0", "Export the model as glTF 2.0.");
  requireModel(
    doc.buffers?.length === 1 && doc.buffers[0].byteLength <= word(end),
    "Pack the model into one buffer inside the GLB.",
  );
  for (const name of doc.extensionsRequired ?? []) rejectExtension(String(name), true);
  for (const [list, limit, what] of [
    [doc.nodes, 512, "nodes"],
    [doc.meshes, 128, "meshes"],
    [doc.scenes, 16, "scenes"],
    [doc.accessors, 2048, "accessors"],
    [doc.bufferViews, 2048, "buffer views"],
    [doc.animations, 8, "animations"],
    [doc.images, 16, "images"],
  ]) {
    requireModel((list?.length ?? 0) <= limit, `Use up to ${count(limit)} ${what} per model (it has ${count(list?.length ?? 0)}).`);
  }
  requireModel(doc.nodes?.length && doc.scenes?.length, "Give the model a scene.");
  const seen = new Set();
  function tree(i, depth) {
    requireModel(Number.isInteger(i) && doc.nodes[i], "Re-export the model: a scene names a missing node.");
    requireModel(!seen.has(i), "Use each node only once in the scene tree.");
    requireModel(depth <= 64, "Keep the model's node tree at most 64 levels deep.");
    seen.add(i);
    for (const child of doc.nodes[i].children ?? []) tree(child, depth + 1);
  }
  for (const scene of doc.scenes) {
    seen.clear();
    for (const root of scene.nodes ?? []) tree(root, 0);
  }
  let counts = 0;
  for (const accessor of doc.accessors ?? []) {
    requireModel(accessor.bufferView !== undefined, "Re-export the model: an accessor has no buffer data.");
    requireModel(
      Number.isInteger(accessor.count) && accessor.count > 0,
      "Re-export the model: remove its empty accessors.",
    );
    counts += accessor.count;
  }
  requireModel(counts <= 600000, "Use fewer than 600,000 vertex and keyframe values per model.");
  let total = 0;
  for (const view of doc.bufferViews ?? []) {
    const start = view.byteOffset ?? 0;
    requireModel(
      view.buffer === 0 &&
        Number.isInteger(start) &&
        start >= 0 &&
        Number.isInteger(view.byteLength) &&
        view.byteLength > 0 &&
        start + view.byteLength <= word(end),
      "Re-export the model: a buffer view runs past the end of its data.",
    );
    total += view.byteLength;
  }
  requireModel(total <= 12 * 1024 * 1024, "Keep the model's buffer data under 12 MiB.");
  let vertices = 0,
    triangles = 0;
  for (const node of doc.nodes) {
    if (node.mesh === undefined) continue;
    const primitives = doc.meshes?.[node.mesh]?.primitives ?? [];
    requireModel(primitives.length <= 128, "Use up to 128 parts per mesh.");
    for (const primitive of primitives) {
      requireModel(
        (primitive.mode ?? 4) === 4 && (primitive.targets?.length ?? 0) <= 16,
        "Triangulate the mesh before importing.",
      );
      const positions = doc.accessors?.[primitive.attributes?.POSITION];
      requireModel(positions, "Give every mesh part vertex positions.");
      vertices += positions.count;
      triangles += (primitive.indices === undefined ? positions.count : doc.accessors[primitive.indices]?.count ?? 0) / 3;
    }
  }
  limits(vertices, triangles);
  for (const image of doc.images ?? []) {
    const view = doc.bufferViews?.[image.bufferView];
    requireModel(view, "Embed each base color texture in the GLB.");
    checkImage(new DataView(bytes, end + 8 + (view.byteOffset ?? 0), view.byteLength), image.mimeType);
  }
  for (const animation of doc.animations ?? []) {
    requireModel(
      (animation.channels?.length ?? 0) <= 1024 && (animation.samplers?.length ?? 0) <= 1024,
      "Use up to 1,024 channels per animation.",
    );
    for (const { target } of animation.channels ?? [])
      requireModel(
        ["rotation", "translation", "scale", "weights"].includes(target?.path),
        "Use only rotation, translation, scale and morph weight animation channels.",
      );
  }
  let changed = false;
  for (const material of doc.materials ?? []) {
    const gloss = material.extensions?.KHR_materials_pbrSpecularGlossiness;
    if (!gloss) continue;
    delete material.extensions.KHR_materials_pbrSpecularGlossiness;
    material.pbrMetallicRoughness = {
      metallicFactor: 0,
      roughnessFactor: Math.max(0, Math.min(1, 1 - (gloss.glossinessFactor ?? 1))),
      ...(gloss.diffuseFactor && { baseColorFactor: gloss.diffuseFactor }),
      ...(gloss.diffuseTexture && { baseColorTexture: gloss.diffuseTexture }),
    };
    changed = true;
  }
  if (doc.extensionsRequired?.length) {
    delete doc.extensionsRequired;
    changed = true;
  }
  if (!changed) return bytes;
  let json = new TextEncoder().encode(JSON.stringify(doc));
  const padded = new Uint8Array(Math.ceil(json.length / 4) * 4).fill(0x20);
  padded.set(json);
  json = padded;
  const rest = new Uint8Array(bytes, end);
  const out = new Uint8Array(20 + json.length + rest.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, out.length, true);
  view.setUint32(12, json.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(json, 20);
  out.set(rest, 20 + json.length);
  return out.buffer;
}

// One base color texture, or up to 8 resized to a shared size and stacked as layers with
// each vertex's layer. A null image is a white layer for untextured parts.
function textureData(images, uv, layer) {
  let width = 1,
    height = 1;
  for (const image of images) {
    if (!image) continue;
    const factor = Math.min(1, 256 / Math.max(image.width, image.height));
    width = Math.max(width, Math.round(image.width * factor));
    height = Math.max(height, Math.round(image.height * factor));
  }
  // All layers together stay within one 256 x 256 texture.
  const fit = Math.sqrt(65536 / (images.length * width * height));
  if (fit < 1) {
    width = Math.max(1, Math.floor(width * fit));
    height = Math.max(1, Math.floor(height * fit));
  }
  const ctx = new OffscreenCanvas(width, height).getContext("2d");
  const rgba = new Uint8Array(images.length * width * height * 4);
  images.forEach((image, i) => {
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#fff";
    if (image) ctx.drawImage(image, 0, 0, width, height);
    else ctx.fillRect(0, 0, width, height);
    rgba.set(ctx.getImageData(0, 0, width, height).data, i * width * height * 4);
  });
  const texture = {
    width,
    height,
    pixels: pack(rgba),
    uv: pack(
      Int16Array.from(uv, (x) => {
        requireModel(Number.isFinite(x) && Math.abs(x) < 16, "Keep texture coordinates within -16 to 16.");
        return Math.round(x * 2047);
      }),
    ),
  };
  if (images.length > 1) texture.layer = pack(Uint8Array.from(layer));
  return texture;
}

function sample({ scene, animations }, poseBudget, animationYaw) {
  const meshes = [],
    indices = [],
    colors = [],
    normals = [],
    uv = [],
    layer = [],
    sources = [];
  let count = 0,
    metalness = 0,
    roughness = 0;
  scene.updateMatrixWorld(true);
  scene.traverseVisible((obj) => {
    if (!obj.isMesh) return;
    const { geometry: g, material: m } = obj;
    const { position, normal, color, uv: tex } = g.attributes;
    requireModel(position.itemSize === 3 && !Array.isArray(m));
    const length = g.index?.count ?? position.count;
    limits(count + position.count, (indices.length + length) / 3);
    const mirrored = obj.matrixWorld.determinant() < 0;
    for (let i = 0; i < length; i++) {
      const j = mirrored ? i + [0, 1, -1][i % 3] : i;
      const index = g.index ? g.index.getX(j) : j;
      requireModel(Number.isInteger(index) && index >= 0 && index < position.count);
      indices.push(count + index);
    }
    const image = m.map?.image ?? null;
    requireModel(!image || tex, "Give each textured part texture coordinates.");
    if (!sources.includes(image)) sources.push(image);
    requireModel(sources.filter(Boolean).length <= 8, "Use up to 8 base color textures per model.");
    const slot = sources.indexOf(image);
    const normalMatrix = new Matrix3().getNormalMatrix(obj.matrixWorld);
    const n = new Vector3();
    for (let i = 0; i < position.count; i++) {
      colors.push(
        byte(m.color.r * (color?.getX(i) ?? 1)),
        byte(m.color.g * (color?.getY(i) ?? 1)),
        byte(m.color.b * (color?.getZ(i) ?? 1)),
      );
      if (normal) normals.push(...n.fromBufferAttribute(normal, i).applyNormalMatrix(normalMatrix).toArray());
      if (image) uv.push(tex.getX(i), tex.getY(i));
      else uv.push(0, 0);
      layer.push(slot);
    }
    count += position.count;
    metalness += (m.metalness ?? 0) * position.count;
    roughness += (m.roughness ?? 0.8) * position.count;
    meshes.push(obj);
  });
  // Untextured parts keep a white layer, first, only beside textured ones.
  const textured = sources.some(Boolean);
  const blank = sources.indexOf(null);
  if (textured && blank > 0) {
    sources.splice(blank, 1);
    sources.unshift(null);
    for (let i = 0; i < layer.length; i++)
      layer[i] = layer[i] === blank ? 0 : layer[i] < blank ? layer[i] + 1 : layer[i];
  }
  const v = new Vector3();
  function pose() {
    scene.updateMatrixWorld(true);
    const out = new Float32Array(count * 3);
    let i = 0;
    for (const obj of meshes) {
      for (let j = 0; j < obj.geometry.attributes.position.count; j++, i += 3) {
        obj.getVertexPosition(j, v).applyMatrix4(obj.matrixWorld).toArray(out, i);
      }
    }
    return out;
  }
  const result = encode(
    pose(),
    indices,
    colors,
    normals.length === count * 3 ? normals : null,
    textured ? textureData(sources, uv, layer) : null,
    metalness / count,
    roughness / count,
  );
  // Preserve the skin in the same normalized coordinate system as baked vertices.
  // Multiple primitives may share the same skeleton.
  const bones = meshes[0]?.skeleton?.bones;
  let sampleBones;
  if (
    bones?.length &&
    bones.length <= 96 &&
    meshes.every(
      (m) => m.skeleton?.bones.length === bones.length && bones.every((b, i) => m.skeleton.bones[i] === b),
    )
  ) {
    const names = bones.map((b, i) => b.name || "Bone" + i);
    if (new Set(names).size === names.length && names.every((n) => /^[a-zA-Z0-9 _.:-]{1,64}$/.test(n))) {
      const weights = [];
      for (const mesh of meshes) {
        const { skinIndex, skinWeight, position } = mesh.geometry.attributes;
        for (let i = 0; i < position.count; i++)
          for (let k = 0; k < 4; k++) {
            const j = skinIndex.getComponent(i, k);
            requireModel(Number.isInteger(j) && j >= 0 && j < bones.length);
            weights.push(j, byte(skinWeight.getComponent(i, k)));
          }
      }
      sampleBones = () =>
        bones.map((b) =>
          v
            .setFromMatrixPosition(b.matrixWorld)
            .toArray()
            .map((x, k) => Math.round(((x - result.center[k]) / result.scale[k]) * 100000) / 100000),
        );
      result.model.skeleton = {
        names,
        parents: bones.map((b) => {
          let p = b.parent;
          while (p && !bones.includes(p)) p = p.parent;
          return bones.indexOf(p);
        }),
        bind: sampleBones(),
        weights: pack(Uint8Array.from(weights)),
        poses: [],
      };
    }
  }
  scene.rotation.y += animationYaw;
  const mixer = new AnimationMixer(scene);
  const names = new Set();
  const budget = Math.floor(
    Math.min(poseBudget / count, sampleBones ? 10000 / bones.length : Infinity) / animations.length,
  );
  for (const clip of animations) {
    if (!(clip.duration > 0)) continue;
    requireModel(
      budget >= 2 && clip.duration <= 3600,
      "Reduce the number of clips or vertices in this animated GLB.",
    );
    const name =
      clip.name
        .replace(/[^a-zA-Z0-9 _.-]/g, "")
        .trim()
        .slice(0, 42) || "Animation";
    let label = name;
    for (let suffix = 2; names.has(label); suffix++) label = name + " " + suffix;
    names.add(label);
    const action = mixer.clipAction(clip).setLoop(LoopOnce, 1);
    action.clampWhenFinished = true;
    action.play();
    const samples = Math.min(budget, 120, Math.ceil(clip.duration * 15) + 1);
    const frames = [],
      joints = [];
    for (let i = 0; i < samples; i++) {
      mixer.setTime((clip.duration * i) / (samples - 1));
      frames.push(result.frame(pose()));
      if (sampleBones) joints.push(sampleBones());
    }
    if (sampleBones) result.model.skeleton.poses.push(joints);
    result.model.clips.push({ name: label, duration: clip.duration, frames });
    action.stop();
  }
  if (sampleBones && bones.length >= 2 && !result.model.clips.length) {
    const { positions, skeleton } = result.model;
    result.model.clips.push({ name: "Bind", duration: 1, frames: [positions, positions] });
    skeleton.poses.push([skeleton.bind, skeleton.bind]);
  }
  mixer.uncacheRoot(scene);
  return result;
}

export async function importGeometry(name, bytes, { poseBudget = 80000, yaw = 0, animationYaw = 0 } = {}) {
  requireModel(bytes.byteLength > 0, "Choose a model file that is not empty.");
  requireModel(
    bytes.byteLength <= 8 * 1024 * 1024,
    `Keep the model file under 8 MiB (it is ${(bytes.byteLength / 1024 / 1024).toFixed(1)} MiB).`,
  );
  if (/\.obj$/i.test(name)) return parseOBJ(bytes);
  requireModel(/\.glb$/i.test(name), "Use a GLB or OBJ file.");
  bytes = inspectGLB(bytes);
  const manager = new LoadingManager();
  manager.setURLModifier((url) => {
    requireModel(url.startsWith("blob:"), "External model resources are disabled. Use a single GLB.");
    return url;
  });
  const loader = new GLTFLoader(manager);
  // ImageBitmapLoader fetches blob URLs, which the site CSP blocks. Route
  // local images through the image decoder already allowed by img-src.
  loader.register((parser) => {
    parser.textureLoader = new TextureLoader(manager);
    return { name: "BlockloomImages" };
  });
  const gltf = await loader.parseAsync(bytes, "");
  try {
    gltf.scene.rotation.y += yaw;
    return sample(gltf, poseBudget, animationYaw);
  } finally {
    gltf.scene.traverse((obj) => {
      obj.material?.map?.image?.close?.();
      obj.geometry?.dispose();
      obj.material?.dispose();
      obj.skeleton?.dispose();
    });
  }
}
