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
function limits(vertices, triangles) {
  requireModel(
    vertices <= maxVertices && triangles <= maxTriangles,
    "Simplify the model to at most 16,000 vertices and 24,000 triangles.",
  );
}

function parseOBJ(bytes) {
  const positions = [],
    indices = [],
    colors = [];
  for (let line of new TextDecoder().decode(bytes).split("\n")) {
    line = line.split("#", 1)[0].trim();
    if (!line) continue;
    requireModel(line.length <= 65536);
    const [kind, ...values] = line.split(/\s+/);
    if (kind === "v") {
      requireModel(values.length >= 3);
      positions.push(...values.slice(0, 3).map(Number));
      const color = values.length === 6 ? values.slice(3).map(Number) : [1, 1, 1];
      colors.push(...color.map(byte));
    } else if (kind === "f") {
      const face = values.map((value) => {
        const n = Number(value.split("/", 1)[0]);
        const i = n < 0 ? positions.length / 3 + n : n - 1;
        requireModel(Number.isInteger(i) && i >= 0 && i < positions.length / 3);
        return i;
      });
      for (let i = 1; i + 1 < face.length; i++) indices.push(face[0], face[i], face[i + 1]);
    }
    limits(positions.length / 3, indices.length / 3);
  }
  return encode(positions, indices, colors, null, null, 0, 0.75);
}

function byte(v) {
  requireModel(Number.isFinite(v));
  return Math.round(Math.max(0, Math.min(1, v)) * 255);
}

function encode(positions, indices, colors, normals, texture, metalness, roughness) {
  requireModel(positions.length >= 9 && indices.length >= 3 && indices.length % 3 === 0);
  requireModel(positions.every((n) => Number.isFinite(n) && Math.abs(n) <= 1e6));
  const bounds = new Box3().setFromArray(positions);
  const center = bounds.getCenter(new Vector3()).toArray();
  const scale = bounds
    .getSize(new Vector3())
    .toArray()
    .map((v) => Math.max(0.01, v));
  requireModel(
    scale.every((n) => n <= 1e5),
    "Scale the model down before importing.",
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

function inspectGLB(bytes) {
  const header = new DataView(bytes);
  const word = (i) => header.getUint32(i, true);
  requireModel(
    word(0) === 0x46546c67 && word(4) === 2 && word(8) === bytes.byteLength && word(16) === 0x4e4f534a,
  );
  const end = 20 + word(12);
  requireModel(
    end <= 2 * 1024 * 1024 && word(end + 4) === 0x004e4942 && end + 8 + word(end) === bytes.byteLength,
  );
  const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, word(12))), (key, value) => {
    requireModel(
      !["uri", "__proto__", "constructor", "prototype", "sparse", "extensions"].includes(key),
      "Export a single GLB without external files, compression, sparse accessors or extensions.",
    );
    return value;
  });
  requireModel(
    doc.asset?.version === "2.0" && doc.buffers?.length === 1 && doc.buffers[0].byteLength <= word(end),
  );
  requireModel(
    doc.nodes?.length <= 512 &&
      doc.meshes?.length <= 128 &&
      doc.scenes?.length <= 16 &&
      doc.accessors?.length <= 2048 &&
      (doc.animations?.length ?? 0) <= 8 &&
      (doc.images?.length ?? 0) <= 4,
  );
  const seen = new Set();
  function tree(i, depth) {
    requireModel(Number.isInteger(i) && doc.nodes[i] && !seen.has(i) && depth <= 64);
    seen.add(i);
    for (const child of doc.nodes[i].children ?? []) tree(child, depth + 1);
  }
  for (const scene of doc.scenes) {
    seen.clear();
    for (const root of scene.nodes) tree(root, 0);
  }
  let counts = 0;
  for (const accessor of doc.accessors) {
    requireModel(Number.isInteger(accessor.count) && accessor.count > 0 && accessor.bufferView !== undefined);
    counts += accessor.count;
  }
  requireModel(counts <= 600000 && doc.bufferViews?.length <= 2048);
  let total = 0;
  for (const view of doc.bufferViews) {
    const start = view.byteOffset ?? 0;
    requireModel(
      view.buffer === 0 &&
        Number.isInteger(start) &&
        start >= 0 &&
        Number.isInteger(view.byteLength) &&
        view.byteLength > 0 &&
        start + view.byteLength <= word(end),
    );
    total += view.byteLength;
  }
  requireModel(total <= 12 * 1024 * 1024);
  let vertices = 0,
    triangles = 0;
  for (const node of doc.nodes) {
    if (node.mesh === undefined) continue;
    const primitives = doc.meshes[node.mesh].primitives;
    requireModel(primitives.length <= 128);
    for (const primitive of primitives) {
      requireModel(
        (primitive.mode ?? 4) === 4 && (primitive.targets?.length ?? 0) <= 16,
        "Triangulate the mesh before importing.",
      );
      const count = doc.accessors[primitive.attributes.POSITION].count;
      vertices += count;
      triangles += (primitive.indices === undefined ? count : doc.accessors[primitive.indices].count) / 3;
      limits(vertices, triangles);
    }
  }
  for (const image of doc.images ?? []) {
    const { byteOffset = 0, byteLength } = doc.bufferViews[image.bufferView];
    checkImage(new DataView(bytes, end + 8 + byteOffset, byteLength), image.mimeType);
  }
  for (const animation of doc.animations ?? []) {
    requireModel(animation.channels?.length <= 1024 && animation.samplers?.length <= 1024);
    for (const { target } of animation.channels)
      requireModel(["rotation", "translation", "scale", "weights"].includes(target.path));
  }
}

function textureData(image, uv) {
  const factor = Math.min(1, 256 / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * factor)),
    height = Math.max(1, Math.round(image.height * factor));
  const ctx = new OffscreenCanvas(width, height).getContext("2d");
  ctx.drawImage(image, 0, 0, width, height);
  const pixels = pack(ctx.getImageData(0, 0, width, height).data);
  return {
    width,
    height,
    pixels,
    uv: pack(
      Int16Array.from(uv, (x) => {
        requireModel(Number.isFinite(x) && Math.abs(x) < 16);
        return Math.round(x * 2047);
      }),
    ),
  };
}

function sample({ scene, animations }, poseBudget, animationYaw) {
  const meshes = [],
    indices = [],
    colors = [],
    normals = [],
    uv = [];
  let count = 0,
    source = null,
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
    if (m.map) {
      requireModel(
        tex && (!source || source === m.map.image),
        "Use one embedded base color texture or a texture atlas.",
      );
      source = m.map.image;
    }
    const normalMatrix = new Matrix3().getNormalMatrix(obj.matrixWorld);
    const n = new Vector3();
    for (let i = 0; i < position.count; i++) {
      colors.push(
        byte(m.color.r * (color?.getX(i) ?? 1)),
        byte(m.color.g * (color?.getY(i) ?? 1)),
        byte(m.color.b * (color?.getZ(i) ?? 1)),
      );
      if (normal) normals.push(...n.fromBufferAttribute(normal, i).applyNormalMatrix(normalMatrix).toArray());
      if (m.map) uv.push(tex.getX(i), tex.getY(i));
    }
    count += position.count;
    metalness += (m.metalness ?? 0) * position.count;
    roughness += (m.roughness ?? 0.8) * position.count;
    meshes.push(obj);
  });
  requireModel(!source || uv.length === 2 * count, "Use one shared texture atlas for all mesh parts.");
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
    source ? textureData(source, uv) : null,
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
  requireModel(bytes.byteLength > 0 && bytes.byteLength <= 8 * 1024 * 1024);
  if (/\.obj$/i.test(name)) return parseOBJ(bytes);
  requireModel(/\.glb$/i.test(name));
  inspectGLB(bytes);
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
