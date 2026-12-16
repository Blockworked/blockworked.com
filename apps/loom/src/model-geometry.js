import {
  BufferGeometry,
  BufferAttribute,
  DataTexture,
  RepeatWrapping,
  SRGBColorSpace,
  LinearFilter,
  LinearMipmapLinearFilter,
} from "three/webgpu";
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
  if (model.texture) {
    const { width, height, pixels, uv } = model.texture;
    const tex = new DataTexture(unpack(pixels, Uint8Array), width, height);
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
    state.map = tex;
    geo.addEventListener("dispose", () => tex.dispose());
  }
  return geo;
}

export function animateModel(mesh, visual, timeMs, pose) {
  const geo = mesh.geometry,
    state = geo.userData;
  if (!state.ready) {
    state.ready = true;
    Object.assign(mesh.material, { vertexColors: true, map: state.map ?? null });
    mesh.material.needsUpdate = true;
  }
  if (!state.clips.length) return;
  if (!pose?.length) {
    const clip = state.clips.find((c) => c.name === visual.animation) ?? state.clips[0];
    if (state.current !== clip) {
      state.current = clip;
      state.started = timeMs;
    }
    pose = [[clip.name, ((timeMs - state.started) / 1000) % clip.duration, 1]];
  } else state.current = null;
  const positions = geo.attributes.position;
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
    const dst = positions.array;
    for (let i = 0; i < a.length; i++) {
      const value = a[i] + (b[i] - a[i]) * mix;
      dst[i] = share === 1 ? value : dst[i] + (value - dst[i]) * share;
    }
  }
  if (!total) return;
  positions.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
}
