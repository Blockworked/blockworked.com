import { Color, DataTexture, FloatType, Matrix4, RGBAFormat, Vector3, Vector4 } from "three/webgpu";
import {
  cameraPosition,
  materialColor,
  materialEmissive,
  materialMetalness,
  materialRoughness,
  normalWorld,
  positionWorld,
  texture,
  uniform,
} from "three/tsl";
import { packGeometry, refitGeometry, rowWidth, maxTriangles } from "./ray-geometry.js";
import { traceLight } from "./ray-shader.js";

function table(data) {
  const image = new DataTexture(data, rowWidth, data.length / (rowWidth * 4), RGBAFormat, FloatType);
  image.needsUpdate = true;
  return image;
}

export function createTracing() {
  const transforms = table(new Float32Array(rowWidth * 4));
  const direction = uniform(new Vector3());
  const radiance = uniform(new Color());
  const sky = uniform(new Color());
  const params = uniform(new Vector4());
  const inverse = new Matrix4();
  let geometry,
    order = [],
    ranges,
    light;
  function rebuild(objects) {
    let length = 0;
    let remaining = maxTriangles;
    const trees = objects.map((mesh) => {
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
      return [start, offset / 4];
    });
    order = objects;
    geometry?.dispose();
    geometry = table(data);
    light = materialEmissive.add(
      traceLight(
        texture(geometry),
        texture(transforms),
        positionWorld,
        normalWorld,
        cameraPosition,
        materialColor.rgb,
        materialMetalness,
        materialRoughness,
        direction,
        radiance,
        sky,
        params,
      ),
    );
  }
  return {
    update(meshes, world, sun) {
      const objects = Array.from(meshes.values());
      if (!geometry || objects.length !== order.length || objects.some((m, i) => m !== order[i]))
        rebuild(objects);
      const data = transforms.image.data;
      let count = 0;
      for (let i = 0; i < objects.length; i++) {
        const mesh = objects[i],
          mat = mesh.material;
        if (mat.emissiveNode !== light) {
          mat.emissiveNode = light;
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
        mesh.material.needsUpdate = true;
        delete mesh.geometry.userData.rayTree;
        delete mesh.geometry.userData.rayFaces;
        delete mesh.geometry.userData.rayVersion;
      }
      geometry?.dispose();
      transforms.dispose();
    },
  };
}
