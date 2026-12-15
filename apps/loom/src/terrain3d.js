// The mesh and Rapier share Blockloom's Height16 grid, with rows along +Z.
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Frustum,
  Matrix4,
  Mesh,
  MeshStandardNodeMaterial,
  Plane,
  Vector3,
} from "three/webgpu";

import {
  attribute,
  cameraPosition,
  distance,
  modelWorldMatrix,
  positionLocal,
  sin,
  smoothstep,
  time,
  uniform,
  vec4,
} from "three/tsl";

const side = 129,
  count = side * side,
  last = side - 1;
const saturate = (n) => Math.max(0, Math.min(1, n));
const sample = (x, z) => Math.max(0, Math.min(last, x)) + side * Math.max(0, Math.min(last, z));

function grid(source, stride) {
  const data = new Uint8Array(count * stride);
  if (!source) return data;
  if (source.length !== 6 + data.length * 2 || !source.startsWith("grid1:"))
    throw new Error("Invalid terrain grid");
  for (let k = 0; k < data.length; k++) data[k] = parseInt(source.slice(6 + k * 2, 8 + k * 2), 16);
  return data;
}

function band(value, [lo, hi], softness) {
  return saturate(0.5 + Math.min(value - lo, hi - value) / softness);
}

// Later rules cover earlier layers. A full paint stroke overrides every rule.
function blend(weight, layers, paint, i, slope, y, curvature) {
  weight.fill(0);
  weight[0] = 1;
  for (let k = 1; k < layers.length; k++) {
    const rule = layers[k].rules;
    if (!rule.enabled) continue;
    let a = band(slope, rule.slope, 1 + rule.softness * 15) * band(y, rule.height, 0.01 + rule.softness * 10);
    if (rule.curvature)
      a *= 1 - Math.abs(rule.curvature) * (1 - saturate(0.5 - curvature * Math.sign(rule.curvature) * 4));
    for (let j = 0; j < k; j++) weight[j] *= 1 - a;
    weight[k] = a;
  }
  const total = paint[i] + paint[i + 1] + paint[i + 2] + paint[i + 3];
  if (!total) return;
  const coverage = Math.min(1, total / 255);
  for (let k = 0; k < 4; k++) weight[k] = weight[k] * (1 - coverage) + (paint[i + k] * coverage) / total;
}

export function terrainGeometry(t) {
  if (t.resolution !== side) throw new Error("Use the web terrain resolution.");
  const heights = new DataView(grid(t.heights, 2).buffer);
  const holes = grid(t.holes, 1),
    paint = grid(t.splat, 4);
  const [width, depth] = t.size,
    dx = width / last,
    dz = depth / last;
  const height = new Float32Array(count);
  for (let i = 0; i < count; i++) height[i] = (heights.getUint16(i * 2, true) * t.height) / 65535;
  const position = new Float32Array(3 * count);
  const uv = new Float32Array(2 * count);
  const normal = new Float32Array(3 * count);
  const color = new Float32Array(3 * count);
  const grass = new Float32Array(count);
  const indices = new Uint16Array(last * last * 6);
  let offset = 0;
  const colors = t.layers.map((l) => new Color(l.color).toArray());
  const spacing = Math.min(dx, dz);
  const reach = Math.min(8, Math.max(1, Math.round(2 / spacing)));
  const weights = [1, 0, 0, 0];
  for (let z = 0; z < side; z++)
    for (let x = 0; x < side; x++) {
      const i = sample(x, z),
        v = i * 3;
      const y = height[i];
      uv[2 * i] = x / last;
      uv[2 * i + 1] = z / last;
      position[v] = x * dx - width / 2;
      position[v + 1] = y;
      position[v + 2] = z * dz - depth / 2;
      const nx = (height[sample(x - 1, z)] - height[sample(x + 1, z)]) / (2 * dx);
      const nz = (height[sample(x, z - 1)] - height[sample(x, z + 1)]) / (2 * dz);
      const ny = 1 / Math.hypot(nx, 1, nz);
      normal[v] = nx * ny;
      normal[v + 1] = ny;
      normal[v + 2] = nz * ny;
      const slope = (Math.acos(ny) * 180) / Math.PI;
      const around =
        (height[sample(x - reach, z)] +
          height[sample(x + reach, z)] +
          height[sample(x, z - reach)] +
          height[sample(x, z + reach)]) *
        0.25;
      const curve = Math.max(-1, Math.min(1, (2 * (around - y)) / (reach * spacing)));
      blend(weights, t.layers, paint, i * 4, slope, y, curve);
      for (let k = 0; k < colors.length; k++) {
        const w = weights[k] * (1 - 0.22 * Math.max(curve, 0));
        for (let j = 0; j < 3; j++) color[v + j] += colors[k][j] * w;
      }
      if (x === last || z === last || holes[i] > 127) continue;
      indices[offset++] = i;
      indices[offset++] = i + side;
      indices[offset++] = i + 1;
      indices[offset++] = i + 1;
      indices[offset++] = i + side;
      indices[offset++] = i + side + 1;
      if (t.grass.length && slope <= t.grass[0].max_slope) grass[i] = weights[0];
    }
  const mesh = new BufferGeometry();
  mesh.setAttribute("uv", new BufferAttribute(uv, 2));
  mesh.setAttribute("position", new BufferAttribute(position, 3));
  mesh.setAttribute("normal", new BufferAttribute(normal, 3));
  mesh.setAttribute("color", new BufferAttribute(color, 3));
  mesh.setIndex(new BufferAttribute(indices.subarray(0, offset), 1));
  mesh.userData.grass = grass;
  mesh.userData.size = t.size;
  return mesh;
}

// Deterministic blades, bounded even if a project stretches a terrain across a continent.
export function updateGrass(mesh, t) {
  const layer = t.grass[0];
  if (!layer) return;
  const [width, depth] = t.size;
  const surface = mesh.geometry.attributes.position;
  const normal = mesh.geometry.attributes.normal;
  const base = new Color(layer.base_color),
    tip = new Color(layer.tip_color);
  let seed = layer.seed;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const budget = Math.min(10000, Math.round(width * depth * layer.density));
  const positions = new Float32Array(budget * 9);
  const normals = new Float32Array(budget * 9);
  const colors = new Float32Array(budget * 9);
  const roots = new Float32Array(budget * 12);
  let vertices = 0;
  for (let n = 0; n < budget; n++) {
    const u = random() * last,
      v = random() * last,
      x = Math.floor(u),
      z = Math.floor(v);
    const i = sample(x, z);
    const chance = random(),
      h = layer.height[0] + random() * (layer.height[1] - layer.height[0]);
    const az = random() * Math.PI * 2,
      shade = 1 + layer.variation * (random() * 2 - 1);
    const rank = random(),
      radius = layer.width * (0.35 + 0.3 * random()),
      lean = 0.3 * h * random();
    if (chance >= mesh.geometry.userData.grass[i]) continue;
    const a = u - x,
      b = v - z;
    const y =
      a + b <= 1
        ? surface.getY(i) * (1 - a - b) + surface.getY(i + 1) * a + surface.getY(i + side) * b
        : surface.getY(i + 1 + side) * (a + b - 1) +
          surface.getY(i + side) * (1 - a) +
          surface.getY(i + 1) * (1 - b);
    const px = width * (u / last - 0.5),
      pz = depth * (v / last - 0.5);
    const co = Math.cos(az),
      si = Math.sin(az);
    for (let k = 0; k < 3; k++) {
      const offset = vertices * 3,
        root = vertices * 4;
      roots[root] = px;
      roots[root + 1] = y;
      roots[root + 2] = pz;
      roots[root + 3] = rank;
      // Match the ground's lighting instead of shading by the random blade heading.
      normals[offset] = normal.getX(i);
      normals[offset + 1] = normal.getY(i);
      normals[offset + 2] = normal.getZ(i);
      const top = k === 2;
      const half = k === 0 ? -radius : radius;
      positions[offset] = px + (top ? -si * lean : co * half);
      positions[offset + 1] = y + (top ? h : -0.01);
      positions[offset + 2] = pz + (top ? co * lean : si * half);
      const color = top ? tip : base;
      colors[offset] = color.r * shade;
      colors[offset + 1] = color.g * shade;
      colors[offset + 2] = color.b * shade;
      vertices++;
    }
  }
  if (!vertices) return;
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(positions.subarray(0, vertices * 3), 3));
  g.setAttribute("normal", new BufferAttribute(normals.subarray(0, vertices * 3), 3));
  g.setAttribute("color", new BufferAttribute(colors.subarray(0, vertices * 3), 3));
  g.setAttribute("grassRoot", new BufferAttribute(roots.subarray(0, vertices * 4), 4));
  const material = new MeshStandardNodeMaterial({ side: DoubleSide, vertexColors: true, roughness: 1 });
  // Like grass.wesl, all vertices share one root and thinning rank. Shrink over
  // overlapping distance bands so whole blades disappear without an alpha pass.
  const seedRoot = attribute("grassRoot", "vec4");
  const root = seedRoot.xyz,
    rank = seedRoot.w;
  const world = modelWorldMatrix.mul(vec4(root, 1)).xyz;
  const fade = smoothstep(layer.fade_start, layer.cull_distance, distance(cameraPosition, world));
  const from = rank.mul(0.7);
  const alive = smoothstep(from, from.add(0.3), fade).oneMinus();
  const wind = uniform(new Vector3());
  const gust = sin(root.dot(wind).mul(2.1).sub(time.mul(1.6))).mul(0.38);
  const flutter = sin(time.mul(rank.mul(3).add(4)).add(root.x.mul(1.3)).add(root.z.mul(0.7))).mul(0.12);
  const delta = positionLocal.sub(root);
  const bend = wind.mul(delta.y.max(0)).mul(gust.add(flutter).add(1));
  material.positionNode = root.add(delta.add(bend).mul(alive));
  const blades = new Mesh(g, material);
  blades.receiveShadow = true;
  mesh.add(blades);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  g.boundingSphere.radius += layer.height[1] * 1.8;
  mesh.userData.grass = {
    blades,
    wind,
    layer,
    bounds: new Box3(),
    frustum: new Frustum(),
    matrix: new Matrix4(),
  };
}

// Called after the camera and actor transforms are current. Only visible,
// moving blades should keep the editor's animation loop alive.
export function syncGrass(mesh, camera, weather) {
  const { blades, wind, layer, bounds, frustum, matrix } = mesh.userData.grass;
  bounds.copy(blades.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
  blades.visible = mesh.visible && bounds.distanceToPoint(camera.position) < layer.cull_distance;
  if (!blades.visible) return false;
  const speed = (weather?.speed ?? 0) * layer.wind;
  if (!speed || layer.stiffness === 1) {
    wind.value.set(0, 0, 0);
    return false;
  }
  const angle = (weather.direction * Math.PI) / 180;
  wind.value
    .set(Math.sin(angle), 0, -Math.cos(angle))
    .transformDirection(matrix.copy(mesh.matrixWorld).invert())
    .multiplyScalar(Math.min(1.2, speed * 0.06) * (1 - layer.stiffness));
  return frustum
    .setFromProjectionMatrix(
      matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      camera.coordinateSystem,
    )
    .intersectsObject(blades);
}

export function terrainPoint(caster, mesh) {
  if (!mesh?.visible || !mesh.geometry.userData.size) return;
  const hit = caster.intersectObject(mesh, false)[0];
  // An erased cell must stay targetable so a later brush can close it.
  const ray = caster.ray.clone().applyMatrix4(new Matrix4().copy(mesh.matrixWorld).invert());
  const point = hit
    ? mesh.worldToLocal(hit.point)
    : ray.intersectPlane(new Plane(new Vector3(0, 1, 0), 0), new Vector3());
  const [w, d] = mesh.geometry.userData.size;
  if (!point || Math.abs(point.x) > w / 2 || Math.abs(point.z) > d / 2) return;
  const { x, z } = point;
  return {
    x,
    z,
    ring(radius) {
      const pos = mesh.geometry.attributes.position;
      const result = [];
      for (let i = 0; i < 64; i++) {
        const a = (i * Math.PI) / 32;
        const u = x + radius * Math.cos(a),
          v = z + radius * Math.sin(a);
        const cell = sample(Math.round((u / w + 0.5) * last), Math.round((v / d + 0.5) * last));
        const p = new Vector3(u, pos.getY(cell), v).applyMatrix4(mesh.matrixWorld).project(caster.camera);
        if (!Number.isFinite(p.x + p.y) || p.z >= 1) return "";
        result.push((p.x + 1) * 50 + "," + (1 - p.y) * 50);
      }
      return result.join(" ");
    },
  };
}
