import {
  Color,
  DataTexture,
  FloatType,
  Matrix4,
  RGBAFormat,
  SRGBColorSpace,
  Vector3,
  Vector4,
} from "three/webgpu";
import {
  cameraPosition,
  diffuseColor,
  materialEmissive,
  materialMetalness,
  materialRoughness,
  mrt,
  normalWorld,
  positionView,
  positionWorld,
  texture,
  uniform,
  vec4,
} from "three/tsl";
import { packGeometry, refitGeometry, rowWidth, maxTriangles } from "./ray-geometry.js";
import { traceLight } from "./ray-shader.js";

function table(data) {
  const image = new DataTexture(data, rowWidth, data.length / (rowWidth * 4), RGBAFormat, FloatType);
  image.needsUpdate = true;
  return image;
}

// Store each imported image once, regardless of how many actors share it.
// Keep it separate from geometry so pose updates never upload the atlas.
function textureAtlas(objects, ranges) {
  const images = new Map();
  let pixels = 0;
  objects.forEach((mesh, index) => {
    const image = mesh.geometry.userData.map?.image;
    const range = ranges[index];
    if (!image || !range) return;
    const key = mesh.userData.modelPath;
    if (!images.has(key)) {
      images.set(key, { image, offset: pixels });
      pixels += image.width * image.height;
    }
    // Tile sheets can reach 1024 per axis. The packed size fits in 22 bits.
    range[2] = image.width + image.height * 2048;
    const { offset } = images.get(key);
    // A negative offset marks a nearest-sampled tile sheet with alpha cutouts.
    range[3] = mesh.geometry.userData.tileset ? -1 - offset : offset;
  });
  const height = Math.max(1, Math.ceil(pixels / rowWidth));
  const data = new Uint8Array(rowWidth * 4 * height);
  for (const { image, offset } of images.values()) data.set(image.data, offset * 4);
  const atlas = new DataTexture(data, rowWidth, height);
  atlas.colorSpace = SRGBColorSpace;
  atlas.needsUpdate = true;
  return atlas;
}

// The instance table reserves six texels for each of 128 actors, then
// one header and three texels for each of eight lights.
const lampOffset = 128 * 6 * 4;
const axis = new Vector3();
const power = new Color();
function packLights(data, lights) {
  let count = 0;
  for (const lamp of lights) {
    if (lamp.isAmbientLight) {
      power.copy(lamp.color).multiplyScalar(lamp.intensity / Math.PI).toArray(data, lampOffset + 1);
    }
    if ((!lamp.isPointLight && !lamp.isSpotLight) || count >= 8) continue;
    const k = lampOffset + 4 + count++ * 12;
    lamp.position.toArray(data, k);
    data[k + 3] = lamp.distance;
    power.copy(lamp.color).multiplyScalar(lamp.intensity / Math.PI).toArray(data, k + 4);
    const inner = lamp.isSpotLight ? Math.cos(lamp.angle * (1 - lamp.penumbra)) : 1;
    data[k + 7] = (lamp.castShadow ? -1 : 1) * Math.max(inner, 1e-5);
    if (lamp.isSpotLight) axis.subVectors(lamp.target.position, lamp.position).normalize().toArray(data, k + 8);
    data[k + 11] = lamp.isSpotLight ? Math.cos(lamp.angle) : -1;
  }
  data[lampOffset] = count;
}

export function createTracing(transmission) {
  const transforms = table(new Float32Array(rowWidth * 4));
  const direction = uniform(new Vector3());
  const radiance = uniform(new Color());
  const sky = uniform(new Color());
  const params = uniform(new Vector4());
  const inverse = new Matrix4();
  let geometry,
    atlas,
    order = [],
    ranges,
    light,
    filtered,
    auxiliary;
  function rebuild(objects) {
    let length = 0;
    let remaining = maxTriangles;
    const trees = objects.map((mesh, index) => {
      mesh.userData.rayTag = (index + 1) / 255;
      const geo = mesh.geometry;
      const count = (geo.index?.count ?? geo.attributes.position.count) / 3;
      if (count > remaining) return null;
      remaining -= count;
      const tree = (geo.userData.rayTree ??= packGeometry(geo));
      length += tree?.length ?? 0;
      return tree;
    });
    const row = rowWidth * 4;
    const data = new Float32Array(Math.max(1, Math.ceil(length / row)) * row);
    let offset = 0;
    ranges = trees.map((tree) => {
      if (!tree) return;
      const start = offset / 4;
      data.set(tree, offset);
      offset += tree.length;
      return [start, offset / 4, 0, 0];
    });
    order = objects;
    geometry?.dispose();
    geometry = table(data);
    atlas?.dispose();
    atlas = textureAtlas(objects, ranges);
    const paths = traceLight(
      texture(geometry),
      texture(transforms),
      texture(atlas),
      positionWorld,
      normalWorld,
      cameraPosition,
      diffuseColor.rgb,
      materialMetalness,
      materialRoughness,
      direction,
      radiance,
      sky,
      params,
    ).toVar();
    const mirror = paths.element(0);
    const indirect = paths.element(1);
    light = materialEmissive.add(mirror).add(indirect);
    filtered = materialEmissive.add(mirror);
    const tag = uniform(0).onObjectUpdate(({ object }) => object.userData.rayTag);
    auxiliary = mrt({
      indirect: vec4(indirect.mul(transmission), positionView.z.negate().min(60000)),
      guide: vec4(normalWorld.mul(0.5).add(0.5), tag),
    });
  }
  return {
    update(meshes, world, sun, lights, filter) {
      const objects = Array.from(meshes.values());
      if (!geometry || objects.length !== order.length || objects.some((m, i) => m !== order[i]))
        rebuild(objects);
      const data = transforms.image.data;
      const emission = filter ? filtered : light;
      let count = 0;
      for (let i = 0; i < objects.length; i++) {
        const mesh = objects[i],
          mat = mesh.material;
        if (mat.emissiveNode !== emission) {
          mat.emissiveNode = emission;
          mat.mrtNode = filter ? auxiliary : null;
          mat.needsUpdate = true;
        }
        if (!mesh.visible || !ranges[i] || Math.abs(mesh.matrixWorld.determinant()) < 1e-10) continue;
        if (refitGeometry(mesh.geometry)) {
          geometry.image.data.set(mesh.geometry.userData.rayTree, ranges[i][0] * 4);
          geometry.needsUpdate = true;
        }
        const n = count++ * 24;
        const inv = inverse.copy(mesh.matrixWorld).invert().transpose().elements;
        for (let k = 0; k < 12; k++) data[n + k] = inv[k];
        mat.color.toArray(data, n + 12);
        data[n + 15] = mat.metalness;
        mat.emissive.toArray(data, n + 16);
        for (let k = 16; k < 19; k++) data[n + k] *= mat.emissiveIntensity;
        data[n + 19] = mat.roughness;
        data.set(ranges[i], n + 20);
      }
      packLights(data, lights);
      transforms.needsUpdate = true;
      direction.value.copy(sun.position).sub(sun.target.position).normalize();
      radiance.value.copy(sun.color).multiplyScalar(sun.intensity / Math.PI);
      sky.value.set(world.sky.kind === "Gradient" ? world.sky.gradient.middle : world.background);
      const rt = world.lighting.ray_tracing;
      params.value.set(count, rt.bounces, rt.samples, rt.gi_distance);
    },
    dispose() {
      for (const mesh of order) {
        mesh.material.emissiveNode = null;
        mesh.material.mrtNode = null;
        mesh.material.needsUpdate = true;
        delete mesh.userData.rayTag;
        delete mesh.geometry.userData.rayTree;
        delete mesh.geometry.userData.rayFaces;
        delete mesh.geometry.userData.rayVersion;
      }
      geometry?.dispose();
      transforms.dispose();
      atlas?.dispose();
    },
  };
}
