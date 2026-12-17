import {
  Vector3,
  Quaternion,
  BufferGeometry,
  BufferAttribute,
  DataArrayTexture,
  DataTexture,
  RepeatWrapping,
  SRGBColorSpace,
  LinearFilter,
  LinearMipmapLinearFilter,
} from "three/webgpu";
import { attribute, materialColor, texture, uv as surfaceUV } from "three/tsl";
import headWeights from "./human-head.json" with { type: "json" };
import { unpack, positionPrecision } from "../public/model-data.js";

const coordinates = (chunks) => Float32Array.from(unpack(chunks, Int16Array), (n) => n / positionPrecision);

export function modelGeometry(visual, resources) {
  const model = resources?.[0]?.payload?.[visual.path];
  if (!model) throw new Error("Missing model data. Re-import the OBJ or GLB file.");
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(coordinates(model.positions), 3));
  geo.setAttribute("color", new BufferAttribute(unpack(model.colors, Uint8Array), 3, true));
  geo.setIndex(new BufferAttribute(unpack(model.indices, Uint16Array), 1));
  if (model.normals)
    geo.setAttribute(
      "normal",
      new BufferAttribute(
        Float32Array.from(unpack(model.normals, Int8Array), (n) => n / 127),
        3,
      ),
    );
  else geo.computeVertexNormals();
  const state = geo.userData;
  state.metalness = model.metalness / 255;
  state.roughness = model.roughness / 255;
  state.clips = model.clips;
  if (model.skeleton) {
    state.skin = unpack(model.skeleton.weights, Uint8Array);
    state.bind = geo.attributes.position.array.slice();
  }
  if (model.texture) {
    const { width, height, pixels, uv, layer } = model.texture;
    const data = unpack(pixels, Uint8Array);
    // Several base color textures arrive as same-size layers with each vertex's layer.
    const layers = layer ? data.length / (width * height * 4) : 1;
    const tex = layer ? new DataArrayTexture(data, width, height, layers) : new DataTexture(data, width, height);
    tex.colorSpace = SRGBColorSpace;
    tex.generateMipmaps = true;
    tex.wrapS = tex.wrapT = RepeatWrapping;
    tex.magFilter = LinearFilter;
    tex.minFilter = LinearMipmapLinearFilter;
    tex.needsUpdate = true;
    geo.setAttribute(
      "uv",
      new BufferAttribute(
        Float32Array.from(unpack(uv, Int16Array), (n) => n / 2047),
        2,
      ),
    );
    if (layer) {
      geo.setAttribute("layer", new BufferAttribute(Float32Array.from(unpack(layer, Uint8Array)), 1));
      state.layers = tex;
    } else state.map = tex;
    geo.addEventListener("dispose", () => tex.dispose());
  }
  return geo;
}

export function animateModel(mesh, visual, timeMs, pose, target, actor) {
  const geo = mesh.geometry,
    state = geo.userData;
  if (!state.ready) {
    state.ready = true;
    Object.assign(mesh.material, { vertexColors: true, map: state.map ?? null });
    if (state.layers) {
      // Each part samples its own layer; a shader effect's color is textured the same way.
      const sampled = texture(state.layers, surfaceUV()).depth(attribute("layer").round()).rgb;
      mesh.material.colorNode = (mesh.material.colorNode ?? materialColor.rgb).mul(sampled);
    }
    mesh.material.needsUpdate = true;
  }
  const doll = actor?.doll;
  if (!state.clips.length && !state.skin) return;
  if (doll && state.skin && doll.transforms.length) {
    const dst = geo.attributes.position.array;
    sample(state, visual, timeMs, doll.pose, dst);
    const fallen = (state.fallen ??= new Float32Array(dst.length));
    deform(
      dst,
      fallen,
      state.skin,
      doll.transforms,
      visual.scale,
      actor.components.find((c) => c.component === "Place").placement,
    );
    if (doll.blend < 1) {
      sample(state, visual, timeMs, pose, dst);
      for (let k = 0; k < dst.length; k++) dst[k] += (fallen[k] - dst[k]) * doll.blend;
    } else dst.set(fallen);
  } else sample(state, visual, timeMs, pose, geo.attributes.position.array);
  const positions = geo.attributes.position;
  if (target && visual.path === "mesh-2f931d7c703e485885e1116dcc333ce0" && positions.count === 4651)
    aimHead(positions, visual.scale, actor, target);
  positions.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
}

function deform(src, dst, skin, transforms, scale, p) {
  const extent = new Vector3(...scale).multiplyScalar(p.scale);
  if (p.stretch) extent.multiply(new Vector3(...p.stretch));
  const links = transforms.map((t) => [new Vector3().fromArray(t), new Quaternion().fromArray(t, 3)]);
  const v = new Vector3(),
    part = new Vector3(),
    sum = new Vector3();
  for (let i = 0, j = 0; i < src.length; i += 3, j += 8) {
    v.fromArray(src, i).multiply(extent);
    sum.set(0, 0, 0);
    let total = 0;
    for (let k = j; k < j + 8; k += 2) {
      const w = skin[k + 1],
        link = links[skin[k]];
      if (!w || !link) continue;
      part.copy(v).applyQuaternion(link[1]).add(link[0]);
      sum.addScaledVector(part, w);
      total += w;
    }
    (total ? sum.divideScalar(total) : v).divide(extent).toArray(dst, i);
  }
}

function sample(state, visual, timeMs, pose, dst) {
  if (!state.clips.length) {
    dst.set(state.bind);
    return;
  }
  if (!pose?.length) {
    const clip = state.clips.find((c) => c.name === visual.animation) ?? state.clips[0];
    if (state.current !== clip) {
      state.current = clip;
      state.started = timeMs;
    }
    pose = [[clip.name, ((timeMs - state.started) / 1000) % clip.duration, 1]];
  } else state.current = null;

  // Skinning is baked by the importer. Interpolate each sample in the shared
  // bind space, then rebuild normals once for the entire blended pose.
  const frames = (state.decoded ??= new Map());
  let total = 0;
  for (const [name, seconds, weight] of pose) {
    const clip = state.clips.find((c) => c.name === name);
    if (!clip || !(weight > 0)) continue;
    const samples = clip.frames;
    const sample = (index) => {
      const key = samples[index];
      if (!frames.has(key)) {
        if (frames.size >= 8) frames.delete(frames.keys().next().value);
        frames.set(key, coordinates(key));
      }
      return frames.get(key);
    };
    const t = Math.min(1, Math.max(0, seconds / clip.duration)) * (samples.length - 1);
    const index = Math.min(Math.floor(t), samples.length - 2);
    const a = sample(index),
      b = sample(index + 1),
      mix = t - index;
    total += weight;
    const share = weight / total;

    for (let i = 0; i < a.length; i++) {
      const value = a[i] + (b[i] - a[i]) * mix;
      dst[i] = share === 1 ? value : dst[i] + (value - dst[i]) * share;
    }
  }
  if (!total && state.bind) dst.set(state.bind);
}

// Apply the original skin weights after blending the baked clips. Work in
// model metres because each axis uses a different quantization scale.
function aimHead(vertices, scale, actor, target) {
  const placement = (a) => a.components.find((c) => c.component === "Place").placement;
  const p = placement(actor);
  const [x, y, z] = placement(target).position.map((n, i) => n - p.position[i]);
  const limit =
    ((actor.components.find((c) => c.component === "Animation")?.animation?.ik?.look_limit ?? 0) * Math.PI) /
    180;
  if (!limit) return;
  const angle = Math.atan2(-x, -z) - (p.rotation[1] * Math.PI) / 180;
  const yaw = Math.atan2(Math.sin(angle), Math.cos(angle));
  const pitch = Math.atan2(y - 0.35 * scale[1] * p.scale, Math.hypot(x, z));
  const factor = Math.min(1, limit / Math.max(1e-6, Math.hypot(yaw, pitch)));
  let cx = 0,
    cy = Infinity,
    cz = 0,
    total = 0;
  for (let j = 0; j < headWeights.length; j += 2) {
    const i = headWeights[j],
      w = headWeights[j + 1];
    cx += w * vertices.getX(i);
    cz += w * vertices.getZ(i);
    total += w;
    cy = Math.min(cy, vertices.getY(i));
  }
  cx /= total;
  cz /= total;
  const c = Math.cos(yaw * factor),
    s = Math.sin(yaw * factor);
  const a = Math.cos(pitch * factor),
    b = Math.sin(pitch * factor);
  for (let j = 0; j < headWeights.length; j += 2) {
    const i = headWeights[j],
      w = headWeights[j + 1] / 255;
    const u = (vertices.getX(i) - cx) * scale[0],
      v = (vertices.getY(i) - cy) * scale[1],
      l = (vertices.getZ(i) - cz) * scale[2];
    const r = b * v + a * l;
    vertices.setXYZ(
      i,
      cx + (u + w * (c * u + s * r - u)) / scale[0],
      cy + (v + w * (a * v - b * l - v)) / scale[1],
      cz + (l + w * (c * r - s * u - l)) / scale[2],
    );
  }
}
