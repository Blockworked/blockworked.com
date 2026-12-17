// Draws the particles the VM simulates: one quad per live particle, built on the CPU each frame.
// The VM sends position, size, linear rgba (intensity already in rgb), turn in degrees and,
// for velocity-facing emitters, the velocity. The sprite is the soft round dot native draws.
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  NormalBlending,
  Vector3,
} from "three/webgpu";
import { attribute, float, length, smoothstep, uv } from "three/tsl";

const right = new Vector3(),
  up = new Vector3(),
  axis = new Vector3(),
  side = new Vector3(),
  eye = new Vector3(),
  a = new Vector3(),
  b = new Vector3();
const corners = [
  [-1, -1, 0, 0],
  [1, -1, 1, 0],
  [1, 1, 1, 1],
  [-1, 1, 0, 1],
];

function material(blend) {
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const tint = attribute("tint", "vec4");
  const r = length(uv().mul(2).sub(1));
  m.colorNode = tint.xyz;
  m.opacityNode = tint.w.mul(float(1).sub(smoothstep(0.4, 1, r)));
  m.blending = blend === "Alpha" ? NormalBlending : AdditiveBlending;
  m.fog = false;
  return m;
}

function grow(mesh, count) {
  const g = mesh.geometry;
  if (g.userData.capacity >= count) return;
  const capacity = Math.max(64, 2 ** Math.ceil(Math.log2(count)));
  const next = new BufferGeometry();
  next.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(capacity * 12), 3),
  );
  next.setAttribute(
    "uv",
    new BufferAttribute(new Float32Array(capacity * 8), 2),
  );
  next.setAttribute(
    "tint",
    new BufferAttribute(new Float32Array(capacity * 16), 4),
  );
  const index = new Uint32Array(capacity * 6);
  for (let i = 0; i < capacity; i++)
    index.set(
      [0, 1, 2, 0, 2, 3].map((k) => k + i * 4),
      i * 6,
    );
  next.setIndex(new BufferAttribute(index, 1));
  next.userData.capacity = capacity;
  g.dispose();
  mesh.geometry = next;
}

// Fills one emitter's quads; returns how many particles it drew.
export function fillParticles(mesh, draw, camera) {
  const { data, stride, facing, stretch } = draw;
  const count = Math.floor(data.length / stride);
  if (!count) {
    mesh.geometry.setDrawRange(0, 0);
    return 0;
  }
  grow(mesh, count);
  const g = mesh.geometry;
  const pos = g.attributes.position.array,
    uvs = g.attributes.uv.array,
    tint = g.attributes.tint.array;
  right.setFromMatrixColumn(camera.matrixWorld, 0);
  up.setFromMatrixColumn(camera.matrixWorld, 1);
  camera.getWorldPosition(eye);
  for (let i = 0; i < count; i++) {
    const o = i * stride;
    const half = data[o + 3] / 2;
    const turn = (data[o + 8] * Math.PI) / 180;
    const c = Math.cos(turn),
      s = Math.sin(turn);
    if (facing === "Velocity" && stride >= 12) {
      axis.set(data[o + 9], data[o + 10], data[o + 11]);
      const speed = axis.length();
      if (speed > 1e-6) axis.divideScalar(speed);
      else axis.copy(up);
      side
        .set(data[o], data[o + 1], data[o + 2])
        .sub(eye)
        .cross(axis)
        .normalize();
      if (!side.lengthSq()) side.copy(right);
      a.copy(side).multiplyScalar(half);
      b.copy(axis).multiplyScalar(half + (speed * stretch) / 2);
    } else if (facing === "Flat") {
      a.set(c * half, 0, -s * half);
      b.set(s * half, 0, c * half);
    } else {
      a.copy(right)
        .multiplyScalar(c * half)
        .addScaledVector(up, s * half);
      b.copy(up)
        .multiplyScalar(c * half)
        .addScaledVector(right, -s * half);
    }
    for (let k = 0; k < 4; k++) {
      const [x, y, u, v] = corners[k];
      const p = (i * 4 + k) * 3;
      pos[p] = data[o] + a.x * x + b.x * y;
      pos[p + 1] = data[o + 1] + a.y * x + b.y * y;
      pos[p + 2] = data[o + 2] + a.z * x + b.z * y;
      uvs[(i * 4 + k) * 2] = u;
      uvs[(i * 4 + k) * 2 + 1] = v;
      for (let j = 0; j < 4; j++) tint[(i * 4 + k) * 4 + j] = data[o + 4 + j];
    }
  }
  for (const name of ["position", "uv", "tint"])
    g.attributes[name].needsUpdate = true;
  g.setDrawRange(0, count * 6);
  g.computeBoundingSphere();
  return count;
}

// One mesh per emitting actor, kept between frames and dropped when its actor stops drawing.
export function particles(scene) {
  const meshes = new Map();
  function drop(id) {
    const mesh = meshes.get(id);
    scene.remove(mesh);
    mesh.geometry.dispose();
    mesh.material.dispose();
    meshes.delete(id);
  }
  return {
    sync(actors, camera) {
      let live = false;
      const used = new Set();
      for (const actor of actors) {
        const draw = actor.particles;
        if (!draw) continue;
        used.add(actor.id);
        let mesh = meshes.get(actor.id);
        if (mesh && mesh.userData.blend !== draw.blend)
          (drop(actor.id), (mesh = null));
        if (!mesh) {
          const geometry = new BufferGeometry();
          geometry.userData.capacity = 0;
          mesh = new Mesh(geometry, material(draw.blend));
          mesh.userData.blend = draw.blend;
          mesh.frustumCulled = false;
          mesh.renderOrder = 1;
          meshes.set(actor.id, mesh);
          scene.add(mesh);
        }
        const count = fillParticles(mesh, draw, camera);
        mesh.visible = count > 0;
        live ||= count > 0;
      }
      for (const id of [...meshes.keys()]) if (!used.has(id)) drop(id);
      return live;
    },
    dispose() {
      for (const id of [...meshes.keys()]) drop(id);
    },
  };
}
